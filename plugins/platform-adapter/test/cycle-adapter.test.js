import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  apply,
  applyOutboxAck,
  createChatCycleWiring,
  isSyntheticGuiInput,
  recoverInterruptedCycles,
} from '../index.js';
import { createCycleStore } from '../lib/cycle-store.js';
import { createCycleCoordinator } from '../lib/cycle-coordinator.js';
import { createInboundDedupe, inboundKey, normalizeInbound } from '../lib/inbound-envelope.js';
import { createSessionScheduler } from '../lib/session-scheduler.js';
import { setOutboxFile, enqueue, take, ack, OutboxStorageError } from '../lib/outbox.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeoutMs = 3000, stepMs = 5 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await delay(stepMs);
  }
  throw new Error('waitFor timeout');
}

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanupDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch { /* temp dir */ }
}

function wechatEnvelope({ text = 'hi', msgId = '', chatId = 'u1', chatType = 'private', senderId = 's1', senderName = 'A' } = {}) {
  return normalizeInbound({
    chat_id: chatId,
    chat_type: chatType,
    sender_id: senderId,
    sender_name: senderName,
    msg_id: msgId,
    text,
    timestamp: Date.now(),
  }, 'wechat');
}

/**
 * Wiring-level harness (fake broker / fake outbox via the real outbox module).
 * The real adapter publish path is covered by the HTTP tests below.
 */
function wiringHarness({ settleMs = 0, maxCollectMs = 0, retryBaseMs = 1000, retryMaxMs = 2000 } = {}) {
  const dir = tmpDir('whale-cycle-adapter-');
  setOutboxFile(path.join(dir, 'outbox.json'));
  const store = createCycleStore({ file: path.join(dir, 'cycles.json') });
  const coordinator = createCycleCoordinator({ store, settleMs, maxCollectMs });
  const dedupe = createInboundDedupe({ file: path.join(dir, 'seen.json') });
  const scheduler = createSessionScheduler();
  const broker = {
    prompts: [],
    reply: '好的',
    handler: null,
    async prompt(text, images) {
      this.prompts.push({ text, images });
      if (typeof this.handler === 'function') return this.handler(text, this.prompts.length);
      return { text: this.reply, traceId: 't' + this.prompts.length, turn: this.prompts.length, seq: this.prompts.length };
    },
  };
  const published = [];
  const wiring = createChatCycleWiring({
    coordinator,
    dedupe,
    scheduler,
    retryBaseMs,
    retryMaxMs,
  });

  function context(extra = {}) {
    return {
      sessionId: 'sid',
      buildPrompt: (status) => {
        const snapshot = Array.isArray(status.snapshot) ? status.snapshot : [];
        const earlier = snapshot.slice(0, -1).map((env) => env.text).join('\n');
        const latest = snapshot.length ? snapshot[snapshot.length - 1].text : '';
        return { text: earlier ? earlier + '\n' + latest : latest, images: [] };
      },
      run: ({ prompt }) => broker.prompt(prompt.text, prompt.images),
      publish: ({ cycle, bubbles }) => {
        for (let index = 0; index < bubbles.length; index += 1) {
          const anchor = cycle.snapshot.find((env) => String(env.messageId) === String(cycle.anchorMessageId))
            || cycle.snapshot[cycle.snapshot.length - 1]
            || {};
          enqueue({
            chatId: cycle.chatId,
            chatType: cycle.chatType,
            text: bubbles[index],
            cycleId: cycle.cycleId,
            cycleVersion: cycle.version,
            chatKey: cycle.key,
            bubbleIndex: index,
            meta: { quoteText: index === 0 ? String(anchor.text || '') : '' },
          });
        }
        published.push({ cycleId: cycle.cycleId, version: cycle.version, bubbles: [...bubbles] });
      },
      ...extra,
    };
  }

  function ingest(envelope, extra = {}) {
    return wiring.ingest(envelope, context(extra));
  }

  function dispose() {
    wiring.stop();
    cleanupDir(dir);
  }

  return { dir, store, coordinator, dedupe, scheduler, broker, wiring, published, ingest, context, dispose };
}

test('rapid A/B before start produces one merged prompt and one cycle', async () => {
  const h = wiringHarness({ settleMs: 20 });
  try {
    h.ingest(wechatEnvelope({ text: 'A', msgId: 'm1' }));
    h.ingest(wechatEnvelope({ text: 'B', msgId: 'm2' }));

    await waitFor(() => h.published.length === 1);
    assert.equal(h.broker.prompts.length, 1, 'two rapid messages must share one prompt');
    assert.match(h.broker.prompts[0].text, /A[\s\S]*B/);
    assert.equal(h.coordinator.status('wechat:u1').version, 2);
    assert.equal(h.published.length, 1);

    const items = take(10, 'wechat');
    assert.equal(items.length, 1);
    assert.equal(items[0].text, '好的');
    assert.equal(items[0].chatKey, 'wechat:u1');
    assert.ok(items[0].cycleId);
    assert.equal(items[0].bubbleIndex, 0);
  } finally {
    h.dispose();
  }
});

test('output generated before a newer message is discarded and never reaches outbox', async () => {
  const h = wiringHarness({ settleMs: 5 });
  try {
    let releaseFirst = null;
    h.broker.handler = async (text, attempt) => {
      if (attempt === 1) {
        await new Promise((resolve) => { releaseFirst = resolve; });
        return { text: 'old', traceId: 't1', turn: 1, seq: 1 };
      }
      return { text: 'new', traceId: 't2', turn: 2, seq: 2 };
    };

    h.ingest(wechatEnvelope({ text: 'A', msgId: 'm1' }));
    await waitFor(() => typeof releaseFirst === 'function');
    // New admitted message arrives while the first generation is still running.
    h.ingest(wechatEnvelope({ text: 'C', msgId: 'm3' }));
    releaseFirst();

    await waitFor(() => h.published.length === 1);
    assert.equal(h.broker.prompts.length, 2);
    assert.match(h.broker.prompts[1].text, /A[\s\S]*C/);
    assert.ok(h.published.every((item) => !item.bubbles.includes('old')), 'stale output must not publish');

    const items = take(10, 'wechat');
    assert.equal(items.length, 1);
    assert.equal(items[0].text, 'new');
  } finally {
    h.dispose();
  }
});

test('duplicate inbound and adapter restart do not bump version or duplicate replies', async () => {
  const h = wiringHarness({ settleMs: 10 });
  try {
    const envelope = wechatEnvelope({ text: 'A', msgId: 'm1' });
    const first = h.ingest(envelope);
    const duplicate = h.ingest(envelope);
    assert.equal(first.duplicate, false);
    assert.equal(duplicate.duplicate, true);

    await waitFor(() => h.published.length === 1);
    assert.equal(h.broker.prompts.length, 1);
    assert.equal(h.coordinator.status('wechat:u1').version, 1);

    // Restart: same store on disk, same dedupe file.
    const restarted = createCycleCoordinator({
      store: createCycleStore({ file: path.join(h.dir, 'cycles.json') }),
      settleMs: 10,
    });
    assert.equal(restarted.status('wechat:u1').version, 1);
    const dedupeAfterRestart = createInboundDedupe({ file: path.join(h.dir, 'seen.json') });
    assert.equal(dedupeAfterRestart.accept(wechatEnvelope({ text: 'A', msgId: 'm1' })), false);
  } finally {
    h.dispose();
  }
});

test('transient pre-publish failure releases the dedupe key so a bridge retry is processed', async () => {
  const h = wiringHarness({ settleMs: 0, retryBaseMs: 30000, retryMaxMs: 30000 });
  try {
    h.broker.handler = async () => { throw new Error('broker offline'); };
    const envelope = wechatEnvelope({ text: 'A', msgId: 'm1' });
    h.ingest(envelope);

    await waitFor(() => h.broker.prompts.length === 1);
    await waitFor(() => h.coordinator.status('wechat:u1').status === 'collecting');
    assert.equal(h.dedupe.size, 0, 'failed message must be released from dedupe');

    // Stop the wiring's own backoff timer; simulate the bridge retry on a fresh wiring.
    h.wiring.stop();
    const scheduler = createSessionScheduler();
    const retryWiring = createChatCycleWiring({
      coordinator: h.coordinator,
      dedupe: h.dedupe,
      scheduler,
      retryBaseMs: 10,
    });
    h.broker.handler = null;
    const retried = retryWiring.ingest(envelope, h.context());
    assert.equal(retried.duplicate, false);

    await waitFor(() => h.published.length === 1);
    assert.equal(h.broker.prompts.length, 2);
    retryWiring.stop();
  } finally {
    h.dispose();
  }
});

test('a rejected outbox batch retries the cycle without leaving it pending ACK', async () => {
  const h = wiringHarness({ settleMs: 0, retryBaseMs: 25 });
  try {
    const context = h.context();
    let attempts = 0;
    h.ingest(wechatEnvelope({ msgId: 'disk-error' }), {
      publish: (args) => {
        attempts += 1;
        if (attempts === 1) {
          throw new OutboxStorageError('write', 'outbox.json', new Error('test failure'));
        }
        return context.publish(args);
      },
    });
    await waitFor(() => h.published.length === 1);
    assert.equal(attempts, 2);
    assert.equal(take(10, 'wechat').length, 1);
    assert.equal(h.coordinator.status('wechat:u1').status, 'publishing');
  } finally {
    h.dispose();
  }
});

test('a message admitted while publishing is scheduled after publish (no lost timer)', async () => {
  const h = wiringHarness({ settleMs: 0 });
  try {
    const baseContext = h.context();
    let releasePublish = null;
    let publishCalls = 0;
    const context = {
      ...baseContext,
      publish: async (args) => {
        publishCalls += 1;
        await baseContext.publish(args);
        if (publishCalls === 1) {
          await new Promise((resolve) => { releasePublish = resolve; });
        }
      },
    };

    h.ingest(wechatEnvelope({ text: 'A', msgId: 'm1' }), context);
    await waitFor(() => h.published.length === 1);
    await waitFor(() => typeof releasePublish === 'function');
    // Admitted while the first publish transaction is still open: ingest's arm()
    // is suppressed by inFlight, so fire() must re-arm after publish.
    h.ingest(wechatEnvelope({ text: 'C', msgId: 'm3' }), context);
    await delay(10);
    releasePublish();

    await waitFor(() => h.published.length === 2);
    assert.equal(h.broker.prompts.length, 2);
    assert.match(h.broker.prompts[1].text, /A[\s\S]*C/);
    assert.equal(h.coordinator.status('wechat:u1').status, 'publishing');
  } finally {
    h.dispose();
  }
});

test('startup recovery requeues generating cycles and cancels unsent publishing bubbles', () => {
  const dir = tmpDir('whale-cycle-recover-');
  setOutboxFile(path.join(dir, 'outbox.json'));
  try {
    const store = createCycleStore({ file: path.join(dir, 'cycles.json') });
    const coordinator = createCycleCoordinator({ store });

    store.save({
      key: 'wechat:u1',
      platform: 'wechat',
      chatId: 'u1',
      chatType: 'private',
      version: 2,
      cycleId: 'c_generating',
      status: 'generating',
      snapshot: [
        { platform: 'wechat', chatId: 'u1', chatType: 'private', messageId: 'm1', text: 'A' },
        { platform: 'wechat', chatId: 'u1', chatType: 'private', messageId: 'm2', text: 'B' },
      ],
      anchorMessageId: 'm2',
      bubbles: [],
      deliveredBubbleIds: [],
      startedVersion: 2,
    });
    store.save({
      key: 'wechat:u2',
      platform: 'wechat',
      chatId: 'u2',
      chatType: 'private',
      version: 3,
      cycleId: 'c_publishing',
      status: 'publishing',
      snapshot: [{ platform: 'wechat', chatId: 'u2', chatType: 'private', messageId: 'm3', text: 'C' }],
      anchorMessageId: 'm3',
      bubbles: [{ id: 'sent-1', bubbleIndex: 0 }, { id: 'unsent-1', bubbleIndex: 1 }],
      deliveredBubbleIds: ['sent-1'],
    });
    enqueue({ chatId: 'u2', chatType: 'private', text: 'unsent', cycleId: 'c_publishing', chatKey: 'wechat:u2', bubbleIndex: 1 });

    const recovered = recoverInterruptedCycles({ coordinator, store });
    assert.equal(recovered.length, 2);

    const generating = coordinator.status('wechat:u1');
    assert.equal(generating.status, 'collecting');
    assert.equal(generating.snapshot.length, 2, 'unanswered messages must be kept for the next round');

    const publishing = coordinator.status('wechat:u2');
    assert.equal(publishing.status, 'idle');
    assert.equal(publishing.snapshot.length, 0);
    assert.equal(take(10, 'wechat').length, 0, 'unsent bubble must be canceled');
  } finally {
    cleanupDir(dir);
  }
});

test('outbox ack only closes the exact current cycle; stale acks are ignored', () => {
  const dir = tmpDir('whale-cycle-ack-');
  setOutboxFile(path.join(dir, 'outbox.json'));
  try {
    const store = createCycleStore({ file: path.join(dir, 'cycles.json') });
    const coordinator = createCycleCoordinator({ store });
    coordinator.ingest(wechatEnvelope({ text: 'A', msgId: 'm1' }));
    const cycle = coordinator.start('wechat:u1');
    const done = coordinator.complete('wechat:u1', cycle.cycleId, { bubbles: ['b1', 'b2'] });
    assert.equal(done.action, 'publish');

    const stale = applyOutboxAck({
      coordinator,
      acked: [{ id: 'b1', cycleId: 'c_old', chatKey: 'wechat:u1' }],
    });
    assert.deepEqual(stale.ackedCycles, []);
    assert.equal(coordinator.status('wechat:u1').deliveredCount, 0, 'stale ack must not mark the new cycle delivered');

    const current = applyOutboxAck({
      coordinator,
      acked: [
        { id: 'b1', cycleId: cycle.cycleId, chatKey: 'wechat:u1' },
        { id: 'b2', cycleId: cycle.cycleId, chatKey: 'wechat:u1' },
      ],
    });
    assert.deepEqual(current.ackedCycles, [cycle.cycleId]);
    assert.equal(coordinator.status('wechat:u1').status, 'idle');

    // A failed old-cycle bubble is re-canceled before it can send stale content.
    enqueue({ chatId: 'u1', chatType: 'private', text: 'stale', cycleId: 'c_old', chatKey: 'wechat:u1', bubbleIndex: 0 });
    const failed = applyOutboxAck({
      coordinator,
      ok: false,
      failed: [{ id: 'x', cycleId: 'c_old', chatKey: 'wechat:u1', bubbleIndex: 0 }],
    });
    assert.equal(failed.canceled, 1);
    assert.equal(take(10, 'wechat').length, 0);

    // Dead (max retries) ack for the *current* cycle must release publishing.
    coordinator.ingest(wechatEnvelope({ text: '喂', msgId: 'm9', chatId: 'u9' }));
    const deadCycle = coordinator.start('wechat:u9');
    coordinator.complete('wechat:u9', deadCycle.cycleId, { bubbles: ['x1', 'x2'] });
    const firstDead = applyOutboxAck({
      coordinator,
      ok: false,
      failed: [{ id: 'x1', cycleId: deadCycle.cycleId, chatKey: 'wechat:u9', attempts: 3, dead: true }],
    });
    assert.equal(firstDead.deadAcked, 1);
    assert.equal(coordinator.status('wechat:u9').status, 'publishing', 'one bubble still pending');
    assert.equal(coordinator.status('wechat:u9').deliveredCount, 0);
    assert.equal(coordinator.status('wechat:u9').remainingBubbles, 1);
    applyOutboxAck({
      coordinator,
      ok: false,
      failed: [{ id: 'x2', cycleId: deadCycle.cycleId, chatKey: 'wechat:u9', attempts: 3, dead: true }],
    });
    assert.equal(coordinator.status('wechat:u9').status, 'idle');
    assert.equal(coordinator.status('wechat:u9').deliveredCount, 0);
    assert.deepEqual(store.load('wechat:u9').undeliveredBubbleIds, ['x1', 'x2']);

    // outbox.ack marks the third failure as dead and removes it from the queue.
    const deadId = enqueue({ chatId: 'u9', chatType: 'private', cycleId: 'c_dead', chatKey: 'wechat:u9', text: 'dead' });
    take(10, 'wechat'); ack([deadId], false);
    take(10, 'wechat'); ack([deadId], false);
    take(10, 'wechat');
    const third = ack([deadId], false);
    assert.equal(third.failed[0].dead, true);
    assert.equal(take(10, 'wechat').length, 0);
  } finally {
    cleanupDir(dir);
  }
});

test('synthetic deliver:false GUI input is detected and never becomes wechat:gui', () => {
  assert.equal(isSyntheticGuiInput({ chat_id: 'gui', chat_type: 'private', text: 'x' }, { deliver: false }), true);
  assert.equal(isSyntheticGuiInput({ chat_id: 'gui', chat_type: 'private', text: 'x' }, { deliver: true }), true);
  assert.equal(isSyntheticGuiInput({ chat_id: 'wxid_a', msg_id: 'm1', text: 'x' }, { deliver: false }), true);
  assert.equal(isSyntheticGuiInput({ chat_id: 'wxid_a', msg_id: 'm1', text: 'x' }, { deliver: true }), false);
});

// ---------------------------------------------------------------------------
// HTTP integration: real apply() + real outbox, fake GUI broker.
// ---------------------------------------------------------------------------

function listen(server) {
  return new Promise((resolve) => server.once('listening', () => resolve(server.address().port)));
}

function createFakeBroker() {
  const prompts = [];
  const broker = {
    prompts,
    callbacks: [],
    async prompt(text, images) {
      const entry = { text, images };
      prompts.push(entry);
      for (const callback of broker.callbacks.slice()) {
        const pending = callback(entry, prompts.length);
        if (pending && typeof pending.then === 'function') await pending;
      }
      return { text: '收到', traceId: 't' + prompts.length, turn: prompts.length, seq: prompts.length };
    },
    async call(method) {
      if (method === 'session/list') return { items: [] };
      if (method === 'session/page') return { records: [] };
      return {};
    },
  };
  return broker;
}

async function setupAdapter({ broker, cycle = {} } = {}) {
  const dir = tmpDir('whale-cycle-http-');
  const configFile = path.join(dir, 'config.json');
  fs.writeFileSync(configFile, JSON.stringify({
    persona: { master: { wxids: ['wxid_master'] } },
    gateway: { wechat: { inboundToken: 't' } },
    wechat: { listen: { enabled: false, groups: [], privates: [] }, groupSettings: {} },
  }));
  fs.writeFileSync(path.join(dir, 'bot-online.json'), JSON.stringify({
    wechat: true, qq: true, at: Date.now(),
    atByPlatform: { wechat: Date.now(), qq: Date.now() },
  }));

  const cleanups = [];
  const ctx = {
    agents: {},
    systemPrompt: { section: () => {} },
    effect: (fn) => { cleanups.push(fn); },
  };
  const server = apply(ctx, {
    host: '127.0.0.1',
    port: 0,
    token: 't',
    whaleConfigPath: configFile,
    modeFile: path.join(dir, 'mode.json'),
    sessionsFile: path.join(dir, 'sessions.json'),
    logFile: path.join(dir, 'adapter.log'),
    personaFile: path.join(dir, 'persona.md'),
    dataDir: dir,
    runtimeFile: path.join(dir, 'runtime.json'),
    sessionKindsFile: path.join(dir, 'session-kinds.json'),
    seenFile: path.join(dir, 'inbound-seen.json'),
    groupHistoryFile: path.join(dir, 'group-history.jsonl'),
    groupStateFile: path.join(dir, 'group-state.json'),
    outboxFile: path.join(dir, 'outbox.json'),
    chatSessionsFile: path.join(dir, 'chat-sessions.json'),
    taskSessionsFile: path.join(dir, 'task-sessions.json'),
    memoryUrl: 'http://127.0.0.1:1',
    // NOTE: wechatBatchMs is intentionally NOT set here. The adapter default must be 0
    // (cycle settle owns burst merging), otherwise A/B get collapsed by the legacy batcher.
    cycle: {
      file: path.join(dir, 'cycles.json'),
      dedupeFile: path.join(dir, 'cycle-inbound-seen.json'),
      settleMs: 100,
      maxCollectMs: 500,
      retryBaseMs: 20,
      ...cycle,
    },
    guiBroker: {
      enabled: true,
      guiInput: true,
      token: 't',
      url: 'http://127.0.0.1:1',
      sessionId: 'sid',
      routes: ['master'],
      createBroker: () => broker,
    },
  });
  const port = await listen(server);
  return {
    dir,
    server,
    base: 'http://127.0.0.1:' + port,
    dispose: () => {
      for (const fn of cleanups.reverse()) {
        try { fn(); } catch { /* ignore */ }
      }
      // fetch() keeps keep-alive sockets open; without this node:test never exits.
      try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch { /* ignore */ }
      try { server.close(); } catch { /* ignore */ }
      cleanupDir(dir);
    },
  };
}

async function hook(base, body) {
  const response = await fetch(base + '/webhook/wechat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

function readCycles(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'cycles.json'), 'utf8')).cycles || {};
  } catch {
    return {};
  }
}

test('adapter webhook: rapid A/B produces one prompt, one bubble, no automatic quote', async () => {
  const broker = createFakeBroker();
  const setup = await setupAdapter({ broker });
  try {
    const [a, b] = await Promise.all([
      hook(setup.base, {
        chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
        sender_name: '主人', msg_id: 'm-a', text: 'A', timestamp: Date.now(),
      }),
      hook(setup.base, {
        chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
        sender_name: '主人', msg_id: 'm-b', text: 'B', timestamp: Date.now(),
      }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(a.data.queued, true, 'chat messages must be queued immediately so the bridge can deliver B');
    assert.equal(b.status, 200);
    await waitFor(() => broker.prompts.length === 1);
    await delay(40); // no second prompt may appear
    assert.equal(broker.prompts.length, 1, 'settle window must merge A and B into one prompt');
    assert.match(broker.prompts[0].text, /A[\s\S]*B/);

    let items = [];
    await waitFor(() => {
      const raw = JSON.parse(fs.readFileSync(path.join(setup.dir, 'outbox.json'), 'utf8'));
      items = raw.items || [];
      return items.length === 1;
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].chatKey, 'wechat:wxid_master');
    assert.ok(items[0].cycleId);
    assert.equal(items[0].meta.quoteText, '', 'no automatic quote without an explicit directive');
    assert.equal(items[0].cycleVersion, 2);

    const cycles = readCycles(setup.dir);
    assert.equal(cycles['wechat:wxid_master'].version, 2);
    assert.equal(cycles['wechat:wxid_master'].status, 'publishing');
    const headers={'x-bot-token':'t','content-type':'application/json'};
    const traceURL=setup.base+'/api/diagnostics';
    assert.equal((await fetch(traceURL)).status,401);
    const readTrace=async()=> (await fetch(traceURL,{headers})).json();
    const before=await readTrace();
    assert.deepEqual(before.rows.map(row=>row.events.at(-1).code),['outbox','outbox']);
    assert.ok(!JSON.stringify(before).includes('wxid_master'));
    await fetch(setup.base+'/api/bridge/outbox/ack',{method:'POST',headers,body:JSON.stringify({ids:[items[0].id],ok:true})});
    assert.deepEqual((await readTrace()).rows.map(row=>row.events.at(-1).code),['ack','ack']);
  } finally {
    setup.dispose();
  }
});

test('adapter default (no wechatBatchMs) does not use the legacy 900ms batcher', async () => {
  const broker = createFakeBroker();
  const setup = await setupAdapter({ broker });
  try {
    await Promise.all([
      hook(setup.base, {
        chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
        sender_name: '主人', msg_id: 'd-a', text: '默认A', timestamp: Date.now(),
      }),
      hook(setup.base, {
        chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
        sender_name: '主人', msg_id: 'd-b', text: '默认B', timestamp: Date.now(),
      }),
    ]);
    await waitFor(() => broker.prompts.length === 1);

    const cycles = readCycles(setup.dir);
    const cycle = cycles['wechat:wxid_master'];
    assert.ok(cycle);
    assert.equal(cycle.version, 2, 'both messages must be admitted individually');
    assert.deepEqual(cycle.snapshot.map((item) => item.text), ['默认A', '默认B']);
    assert.deepEqual(cycle.snapshot.map((item) => item.messageId), ['d-a', 'd-b']);
    assert.ok(
      cycle.snapshot.every((item) => !String(item.messageId).startsWith('batch:')),
      'legacy batcher would have produced a single batch: message',
    );
    assert.doesNotMatch(broker.prompts[0].text, /连续发送/);
    assert.match(broker.prompts[0].text, /默认A[\s\S]*默认B/);
  } finally {
    setup.dispose();
  }
});

test('cycle prompt merges images from earlier snapshot messages with the latest image', async () => {
  const broker = createFakeBroker();
  const setup = await setupAdapter({ broker });
  try {
    const imageA = Buffer.from('image-A-bytes').toString('base64');
    const imageB = Buffer.from('image-B-bytes').toString('base64');
    await Promise.all([
      hook(setup.base, {
        chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
        sender_name: '主人', msg_id: 'img-a', text: '图片A的说明',
        image: imageA, mime: 'image/png', timestamp: Date.now(),
      }),
      hook(setup.base, {
        chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
        sender_name: '主人', msg_id: 'img-b', text: '文字B',
        image: imageB, mime: 'image/png', timestamp: Date.now(),
      }),
    ]);
    await waitFor(() => broker.prompts.length === 1);
    const prompt = broker.prompts[0];
    assert.match(prompt.text, /图片A的说明/);
    assert.match(prompt.text, /文字B/);
    assert.equal(prompt.images.length, 2, 'earlier snapshot image must not be dropped');
    assert.deepEqual(
      prompt.images.map((img) => Buffer.from(img.data, 'base64').toString()),
      ['image-A-bytes', 'image-B-bytes'],
      'images stay in snapshot order',
    );
    assert.match(prompt.text, /【图片对应（按附图顺序）】/);
    assert.match(prompt.text, /图1：/);
    assert.match(prompt.text, /图2：/);
  } finally {
    setup.dispose();
  }
});

test('adapter retry after transient broker failure is not blocked by legacy seen dedupe', async () => {
  const broker = createFakeBroker();
  const basePrompt = broker.prompt.bind(broker);
  let throwNext = true;
  let promptAttempts = 0;
  broker.prompt = async (text, images) => {
    promptAttempts += 1;
    if (throwNext) {
      throwNext = false;
      throw new Error('broker offline');
    }
    return basePrompt(text, images);
  };
  const setup = await setupAdapter({ broker });
  try {
    const payload = {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      msg_id: 'retry-m1', text: '重试消息', timestamp: Date.now(),
    };
    const first = await hook(setup.base, payload);
    assert.equal(first.status, 200);
    assert.equal(first.data.queued, true);

    let retried = null;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && !retried) {
      await delay(40);
      const next = await hook(setup.base, payload);
      if (next.status === 200 && next.data.queued === true && next.data.duplicate !== true) {
        retried = next;
        break;
      }
      assert.equal(next.data?.duplicate, true, 'only duplicates allowed before failure is released: ' + JSON.stringify(next));
    }
    assert.ok(retried, 'bridge retry must be accepted after a transient broker failure');
    assert.equal(retried.data.version, 2);
    await waitFor(() => promptAttempts === 2);
    assert.equal(broker.prompts.length, 1, 'the retry generation ran once');
  } finally {
    setup.dispose();
  }
});

test('adapter webhook: synthetic GUI input bypasses the chat coordinator and waits for the active chat prompt', async () => {
  const broker = createFakeBroker();
  const setup = await setupAdapter({ broker });
  try {
    let releaseChat = null;
    broker.callbacks.push((entry, attempt) => {
      if (attempt === 1) {
        return new Promise((resolve) => { releaseChat = resolve; });
      }
      return undefined;
    });

    const chat = await hook(setup.base, {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      msg_id: 'm-chat', text: '真实聊天', timestamp: Date.now(),
    });
    assert.equal(chat.status, 200);
    await waitFor(() => typeof releaseChat === 'function');

    const guiRequest = fetch(setup.base + '/api/gui/input', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
      body: JSON.stringify({ text: '系统主动消息', sessionId: 'sid' }),
    });
    await delay(50);
    assert.equal(broker.prompts.length, 1, 'system prompt must wait for the running chat prompt');

    releaseChat();
    const guiResponse = await guiRequest;
    assert.equal(guiResponse.status, 200);
    const guiData = await guiResponse.json();
    assert.equal(guiData.ok, true);
    assert.equal(broker.prompts.length, 2);
    assert.match(broker.prompts[1].text, /系统主动消息/);

    const cycles = readCycles(setup.dir);
    assert.equal(cycles['wechat:gui'], undefined, 'synthetic GUI input must not create wechat:gui cycle');
    assert.ok(cycles['wechat:wxid_master']);
  } finally {
    setup.dispose();
  }
});
