import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { apply, createGroupJudgeAdmission } from '../index.js';
import { createCycleStore } from '../lib/cycle-store.js';
import { createCycleCoordinator, cycleKey } from '../lib/cycle-coordinator.js';
import { createInboundDedupe, normalizeInbound } from '../lib/inbound-envelope.js';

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

/**
 * Group admission harness: real dedupe + judge queue + barrier + coordinator.
 * The coordinator is updated here exactly like the adapter does: judge=false
 * never enters the inbox, judge=true calls coordinator.ingest.
 */
function groupHarness() {
  const dir = tmpDir('whale-cycle-group-');
  const store = createCycleStore({ file: path.join(dir, 'cycles.json') });
  const coordinator = createCycleCoordinator({ store, settleMs: 0, maxCollectMs: 0 });
  const dedupe = createInboundDedupe({ file: path.join(dir, 'inbound-seen.json') });
  const admission = createGroupJudgeAdmission({ dedupe });
  const decisions = new Map();
  let judgeCalls = 0;

  async function judge(envelope) {
    judgeCalls += 1;
    const decision = decisions.get(envelope.messageId) || { reply: true };
    if (decision.delay) await delay(decision.delay);
    if (decision.throw) throw new Error(decision.message || 'judge failed');
    return {
      reply: Boolean(decision.reply),
      reason: decision.reply ? 'judge_reply' : 'judge_skip',
    };
  }

  async function ingestGroup({
    text,
    judge: reply = true,
    delay: delayMs = 0,
    msgId = '',
    throwError = false,
    message = '',
  } = {}) {
    const id = msgId || 'g-' + text;
    const envelope = normalizeInbound({
      chat_id: 'g',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: 'U',
      msg_id: id,
      text,
      timestamp: Date.now(),
    }, 'wechat');
    decisions.set(id, { reply, delay: delayMs, throw: throwError, message });

    let result;
    try {
      result = await admission.admit(envelope, () => judge(envelope));
    } catch (error) {
      dedupe.release(envelope);
      const status = coordinator.status(cycleKey(envelope));
      return { key: cycleKey(envelope), error: String(error.message), version: status.version };
    }

    if (result.duplicate) {
      return { ...result, version: coordinator.status(result.key).version };
    }
    const ingested = result.admitted
      ? coordinator.ingest(envelope)
      : coordinator.ingest(envelope, { admitted: false });
    return { ...result, ...ingested };
  }

  return {
    dir,
    coordinator,
    dedupe,
    admission,
    ingestGroup,
    judgeCalls: () => judgeCalls,
    texts: () => coordinator.status('wechat:g').snapshot.map((item) => item.text),
    dispose: () => cleanupDir(dir),
  };
}

test('judge=false does not change version or create a cycle', async () => {
  const h = groupHarness();
  try {
    const result = await h.ingestGroup({ text: '闲聊', judge: false });
    assert.equal(result.version, 0);
    assert.equal(result.admitted, false);
    assert.equal(h.coordinator.status('wechat:g').exists, false);
    assert.equal(h.judgeCalls(), 1, 'judge still runs once for the non-admitted message');
  } finally {
    h.dispose();
  }
});

test('judge=true admits and can expire an older cycle', async () => {
  const h = groupHarness();
  try {
    const first = await h.ingestGroup({ text: '鲸鲸在吗', judge: true });
    assert.equal(first.version, 1);
    const cycle = h.coordinator.start('wechat:g');
    assert.ok(cycle);

    const second = await h.ingestGroup({ text: '还在吗', judge: true });
    assert.equal(second.version, 2);

    const done = h.coordinator.complete('wechat:g', cycle.cycleId, { bubbles: ['旧回复'] });
    assert.equal(done.action, 'discard', 'a newer admitted message must invalidate the old cycle');
    assert.deepEqual(h.texts(), ['鲸鲸在吗', '还在吗']);
  } finally {
    h.dispose();
  }
});

test('G2 true while G1 judge is slow is not dropped and keeps seq order', async () => {
  const h = groupHarness();
  try {
    const first = h.ingestGroup({ text: 'G1', msgId: 'g1', judge: true, delay: 30 });
    const second = h.ingestGroup({ text: 'G2', msgId: 'g2', judge: true, delay: 0 });
    const [r1, r2] = await Promise.all([first, second]);

    assert.equal(r1.version, 1);
    assert.equal(r2.version, 2);
    assert.equal(h.coordinator.status('wechat:g').version, 2);
    assert.deepEqual(h.texts(), ['G1', 'G2'], 'both admitted messages must survive in arrival order');
    assert.equal(h.judgeCalls(), 2);
  } finally {
    h.dispose();
  }
});

test('duplicate group message is dropped before judge and never bumps version', async () => {
  const h = groupHarness();
  try {
    const first = await h.ingestGroup({ text: 'A', msgId: 'm1', judge: true, delay: 10 });
    assert.equal(first.version, 1);
    const callsAfterFirst = h.judgeCalls();

    const duplicate = await h.ingestGroup({ text: 'A', msgId: 'm1', judge: true });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.version, 1);
    assert.equal(h.judgeCalls(), callsAfterFirst, 'a duplicate must not pay judge cost');
  } finally {
    h.dispose();
  }
});

test('judge=false releases its seq so the next true judge can admit', async () => {
  const h = groupHarness();
  try {
    const first = h.ingestGroup({ text: '闲聊', msgId: 'f1', judge: false, delay: 20 });
    const second = h.ingestGroup({ text: '鲸鲸在吗', msgId: 'f2', judge: true, delay: 0 });
    const [r1, r2] = await Promise.all([first, second]);

    assert.equal(r1.version, 0, 'judge=false must not admit or bump version');
    assert.equal(r2.version, 1, 'the next true judge must not be blocked by the released seq');
  } finally {
    h.dispose();
  }
});

test('a throwing judge releases its seq instead of deadlocking the group', async () => {
  const h = groupHarness();
  try {
    const failed = await h.ingestGroup({ text: 'G1', msgId: 'e1', judge: true, throwError: true });
    assert.match(failed.error, /judge failed/);
    assert.equal(failed.version, 0);

    const admitted = await h.ingestGroup({ text: '鲸鲸在吗', msgId: 'e2', judge: true });
    assert.equal(admitted.version, 1, 'a failed judge must not strand the group barrier');
  } finally {
    h.dispose();
  }
});

test('admission allocates a numeric seq and marks pending before awaiting judge', async () => {
  const events = [];
  const envelope = normalizeInbound({
    chat_id: 'g',
    chat_type: 'group',
    sender_id: 'u1',
    sender_name: 'U',
    msg_id: 'platform-message-id',
    text: '鲸鲸在吗',
  }, 'wechat');
  const dedupe = { accept: () => true };
  const queue = {
    nextSeq(key) {
      events.push('seq:' + key);
      return 1;
    },
    async run(key, fn) {
      events.push('run:' + key);
      return fn();
    },
  };
  const barrier = {
    markPending(key, seq) { events.push('pending:' + seq); },
    resolve(key, seq, admitted) {
      events.push('resolve:' + seq + ':' + admitted);
      return { canStart: admitted, blockedBy: null };
    },
  };
  const admission = createGroupJudgeAdmission({ dedupe, queue, barrier });

  const result = await admission.admit(envelope, async () => {
    events.push('judge');
    return { reply: true, reason: 'judge_reply' };
  });

  assert.equal(result.admitted, true);
  assert.equal(result.seq, 1, 'seq is a numeric counter, never the platform messageId');
  assert.deepEqual(events, [
    'seq:wechat:g',
    'pending:1',
    'run:wechat:g',
    'judge',
    'resolve:1:true',
  ]);
});

// ---------------------------------------------------------------------------
// HTTP integration: real apply() + group webhook.
// at_me messages are admitted by judgeGroupReply without an LLM; non-addressed
// messages fall back to judge_unavailable=false in a config-less test adapter.
// ---------------------------------------------------------------------------

function listen(server) {
  return new Promise((resolve) => server.once('listening', () => resolve(server.address().port)));
}

function createFakeBroker() {
  const broker = {
    prompts: [],
    async prompt(text, images) {
      broker.prompts.push({ text, images });
      return { text: '收到', traceId: 't' + broker.prompts.length, turn: broker.prompts.length, seq: broker.prompts.length };
    },
    async call(method) {
      if (method === 'session/create') return { sessionId: 'sid-isolated-group' };
      if (method === 'session/list') return { items: [] };
      if (method === 'session/page') return { records: [] };
      return {};
    },
  };
  return broker;
}

function startMemoryStub() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* non-json */ }
      requests.push({ url: req.url, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  return { server, requests };
}

async function setupGroupAdapter({
  broker = createFakeBroker(),
  cycle = {},
  guiBroker = {},
  memoryUrl = 'http://127.0.0.1:1',
} = {}) {
  const dir = tmpDir('whale-cycle-group-http-');
  const configFile = path.join(dir, 'config.json');
  fs.writeFileSync(configFile, JSON.stringify({
    persona: { master: { wxids: ['wxid_master'] } },
    gateway: { wechat: { inboundToken: 't' } },
    wechat: { listen: { enabled: false, groups: [], privates: [] }, groupSettings: {} },
  }));
  fs.writeFileSync(path.join(dir, 'bot-online.json'), JSON.stringify({
    wechat: true,
    qq: true,
    at: Date.now(),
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
    root: dir,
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
    memoryUrl,
    cycle: {
      file: path.join(dir, 'cycles.json'),
      dedupeFile: path.join(dir, 'cycle-inbound-seen.json'),
      settleMs: 0,
      maxCollectMs: 0,
      retryBaseMs: 60000,
      ...cycle,
    },
    guiBroker: {
      enabled: true,
      guiInput: true,
      token: 't',
      url: 'http://127.0.0.1:1',
      sessionId: 'sid',
      routes: ['groups'],
      createBroker: () => broker,
      ...guiBroker,
    },
  });
  const port = await listen(server);
  return {
    dir,
    broker,
    base: 'http://127.0.0.1:' + port,
    dispose: () => {
      for (const fn of cleanups.reverse()) {
        try { fn(); } catch { /* ignore */ }
      }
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

test('concurrent group admissions keep judge order when the first session create is slow', { timeout: 10000 }, async () => {
  const broker = createFakeBroker();
  const originalCall = broker.call.bind(broker);
  let createCalls = 0;
  let releaseFirstCreate = null;
  broker.call = async (method, params) => {
    if (method === 'session/create') {
      createCalls += 1;
      if (createCalls === 1) {
        await new Promise((resolve) => { releaseFirstCreate = resolve; });
        return { sessionId: 'sid-group-first' };
      }
      return { sessionId: 'sid-group-' + createCalls };
    }
    return originalCall(method, params);
  };

  const setup = await setupGroupAdapter({ broker, cycle: { settleMs: 50, maxCollectMs: 1000 } });
  try {
    const first = hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-first',
      text: 'G1',
      at_me: true,
      timestamp: Date.now(),
    });
    await waitFor(() => createCalls === 1);

    const second = hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-second',
      text: 'G2',
      at_me: true,
      timestamp: Date.now(),
    });
    // G2 must be queued behind G1's admission→session→ingest task, so it must
    // not start its own session/create while G1 is still awaiting its first one.
    await waitFor(() => {
      try {
        const seen = JSON.parse(fs.readFileSync(path.join(setup.dir, 'cycle-inbound-seen.json'), 'utf8'));
        return Boolean(seen.items && seen.items['wechat:g@chatroom:g-second']);
      } catch {
        return false;
      }
    });
    await delay(30);
    assert.equal(createCalls, 1, 'G2 must not commit before G1; it has to wait in the same per-key judge queue');
    assert.equal(typeof releaseFirstCreate, 'function');

    releaseFirstCreate();
    const [r1, r2] = await Promise.all([first, second]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.version, 1, 'G1 must be the first admitted version');
    assert.equal(r2.data.version, 2, 'G2 must be admitted after G1, not before it');

    const cycle = readCycles(setup.dir)['wechat:g@chatroom'];
    assert.equal(cycle.version, 2);
    assert.deepEqual(cycle.snapshot.map((item) => item.text), ['G1', 'G2']);

    await waitFor(() => broker.prompts.length >= 1);
    await delay(80);
    assert.equal(broker.prompts.length, 1, 'both admissions must merge into one G1,G2 cycle');
    assert.match(broker.prompts[0].text, /G1[\s\S]*G2/);
  } finally {
    setup.dispose();
  }
});

test('group webhook failure releases group dedupe so a bridge retry is processed', { timeout: 10000 }, async () => {
  const broker = createFakeBroker();
  const originalCall = broker.call.bind(broker);
  broker.call = async (method, params) => {
    if (method === 'session/create') return { sessionId: 'sid-fail-group' };
    return originalCall(method, params);
  };
  let brokerCreates = 0;
  const setup = await setupGroupAdapter({
    broker,
    guiBroker: {
      createBroker: () => {
        brokerCreates += 1;
        if (brokerCreates === 2) throw new Error('broker offline');
        return broker;
      },
    },
  });
  try {
    const payload = {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-fail',
      text: '鲸鲸在吗',
      at_me: true,
      timestamp: Date.now(),
    };
    const first = await hook(setup.base, payload);
    assert.equal(first.status, 503);

    const seen = JSON.parse(fs.readFileSync(path.join(setup.dir, 'cycle-inbound-seen.json'), 'utf8'));
    assert.equal(
      Object.prototype.hasOwnProperty.call(seen.items || {}, 'wechat:g@chatroom:g-fail'),
      false,
      'a failed group message must be released from cycle dedupe so a retry can re-judge it',
    );

    const retry = await hook(setup.base, payload);
    assert.equal(retry.status, 200);
    assert.equal(retry.data.queued, true);
    assert.equal(retry.data.version, 1, 'the retry must be admitted once, not treated as a duplicate');
  } finally {
    setup.dispose();
  }
});

test('judge=false still records group history and memory skip', { timeout: 8000 }, async () => {
  const broker = createFakeBroker();
  const memory = startMemoryStub();
  await new Promise((resolve) => memory.server.listen(0, '127.0.0.1', resolve));
  const memoryUrl = 'http://127.0.0.1:' + memory.server.address().port;
  const setup = await setupGroupAdapter({ broker, memoryUrl });
  try {
    const skipped = await hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-observe',
      text: '群聊闲聊一句',
      timestamp: Date.now(),
    });
    assert.equal(skipped.status, 200);
    assert.equal(skipped.data.ignored, true);

    const history = fs.readFileSync(path.join(setup.dir, 'group-history.jsonl'), 'utf8');
    assert.match(history, /群聊闲聊一句/, 'judge=false must still update group history for the next judge');

    await waitFor(() => memory.requests.length === 1);
    assert.equal(memory.requests[0].url, '/observe');
    assert.equal(memory.requests[0].body.scope, 'wechat:g:g@chatroom');
    assert.match(String(memory.requests[0].body.user), /群聊闲聊一句/);
    assert.match(String(memory.requests[0].body.episodeId), /wechat:group:g@chatroom:g-observe/);
    assert.equal(memory.requests[0].body.assistant, '');

    const second = await hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-observe-2',
      text: '第二条也要进 episode',
      timestamp: Date.now(),
    });
    assert.equal(second.status, 200);
    assert.equal(second.data.ignored, true);
    await waitFor(() => memory.requests.length === 2);
    const ids = memory.requests.map((x) => x.body.episodeId);
    assert.equal(new Set(ids).size, 2, '每条群消息必须有独立 episodeId');
    assert.match(String(memory.requests[1].body.user), /第二条也要进 episode/);
    assert.equal(readCycles(setup.dir)['wechat:g@chatroom'], undefined);
  } finally {
    setup.dispose();
    await new Promise((resolve) => {
      memory.server.close(resolve);
      memory.server.closeAllConnections?.();
    });
  }
});

test('adapter group webhook: judge=false is ignored, judge=true admits and dedupes', { timeout: 8000 }, async () => {
  const broker = createFakeBroker();
  const setup = await setupGroupAdapter({ broker });
  try {
    const skipped = await hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-skip',
      text: '今天天气不错',
      timestamp: Date.now(),
    });
    assert.equal(skipped.status, 200);
    assert.equal(skipped.data.ignored, true);
    assert.equal(readCycles(setup.dir)['wechat:g@chatroom'], undefined, 'judge=false must not create a cycle');

    const admitted = await hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-wake',
      text: '鲸鲸在吗',
      at_me: true,
      timestamp: Date.now(),
    });
    assert.equal(admitted.status, 200);
    assert.equal(admitted.data.queued, true);
    assert.equal(admitted.data.version, 1);

    await waitFor(() => broker.prompts.length === 1);
    assert.match(broker.prompts[0].text, /今天天气不错[\s\S]*鲸鲸在吗/);
    assert.equal(readCycles(setup.dir)['wechat:g@chatroom'].version, 1);

    const duplicate = await hook(setup.base, {
      chat_id: 'g@chatroom',
      chat_type: 'group',
      sender_id: 'u1',
      sender_name: '群友',
      msg_id: 'g-wake',
      text: '鲸鲸在吗',
      at_me: true,
      timestamp: Date.now(),
    });
    assert.equal(duplicate.data.duplicate, true);
    await delay(50);
    assert.equal(broker.prompts.length, 1, 'a duplicate must not start another generation');
    assert.equal(readCycles(setup.dir)['wechat:g@chatroom'].version, 1);
  } finally {
    setup.dispose();
  }
});

test('group webhook: other targets stay background and open questions bypass an unavailable judge', async () => {
  const broker = createFakeBroker();
  const setup = await setupGroupAdapter({ broker });
  try {
    const base = { chat_id: 'g@chatroom', chat_type: 'group', sender_id: 'u1', sender_name: '群友', timestamp: Date.now() };
    const other = await hook(setup.base, { ...base, msg_id: 'other', at_others: true, text: '鲸鲸在吗' });
    assert.equal(other.data.reason, 'at_other');
    const open = await hook(setup.base, { ...base, msg_id: 'open', text: '有人知道怎么用吗' });
    assert.equal(open.data.queued, true);
    await waitFor(() => broker.prompts.length === 1);
    assert.match(broker.prompts[0].text, /鲸鲸在吗[\s\S]*有人知道怎么用吗/);
    assert.doesNotMatch(broker.prompts[0].text, /本轮群聊对象/);
  } finally { setup.dispose(); }
});
