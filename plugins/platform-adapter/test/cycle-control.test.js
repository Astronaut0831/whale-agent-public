/**
 * Task 9: watcher 归属 cycle、control marker、GUI 外部输入。
 *
 * 先跑这些测试（实现前）应当失败：session-watch 还没有这些导出，
 * wiring 也还没有 discard/partial 的 control 注入。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  apply,
  applyOutboxAck,
  createChatCycleWiring,
} from '../index.js';
import {
  buildCycleControl,
  canAcceptFollowup,
  findExternalSessionInput,
  followupBelongsToCycle,
  isCycleControlText,
  isExternalSessionInput,
  parseCycleControl,
} from '../lib/session-watch.js';
import { createCycleStore } from '../lib/cycle-store.js';
import { createCycleCoordinator } from '../lib/cycle-coordinator.js';
import { createInboundDedupe, normalizeInbound } from '../lib/inbound-envelope.js';
import { createSessionScheduler } from '../lib/session-scheduler.js';
import { setOutboxFile, enqueue, take, ack } from '../lib/outbox.js';
import { cleanRecallQuery } from '../../whale-system-context/index.js';
import { cleanUserText } from '../../../src/clean-user-text.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeoutMs = 4000, stepMs = 10 } = {}) {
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

function envelope({ text = 'hi', msgId = '', chatId = 'u1' } = {}) {
  return normalizeInbound({
    chat_id: chatId,
    chat_type: 'private',
    sender_id: 's1',
    sender_name: 'A',
    msg_id: msgId,
    text,
    timestamp: Date.now(),
  }, 'wechat');
}

// ---------------------------------------------------------------------------
// 1. watcher 归属 cycle
// ---------------------------------------------------------------------------

test('stale watcher output is suppressed', () => {
  assert.equal(canAcceptFollowup(2, 1), false);
  assert.equal(canAcceptFollowup(2, 2), true);
  assert.equal(canAcceptFollowup(3, 2), false);
  // 没有 cycle（version=0）或参数缺失时不得转发。
  assert.equal(canAcceptFollowup(0, 0), false);
  assert.equal(canAcceptFollowup(undefined, 2), false);
  assert.equal(canAcceptFollowup(2, undefined), false);
});

test('follow-up belongs to the current cycle only', () => {
  const status = { exists: true, cycleId: 'c1', version: 2 };
  assert.equal(followupBelongsToCycle(status, { cycleId: 'c1', cycleVersion: 2 }), true);
  assert.equal(followupBelongsToCycle(status, { cycleId: 'c1', cycleVersion: 1 }), false, 'version moved on');
  assert.equal(followupBelongsToCycle(status, { cycleId: 'c0', cycleVersion: 2 }), false, 'another cycle replaced it');
  assert.equal(followupBelongsToCycle({ exists: false }, { cycleId: 'c1', cycleVersion: 2 }), false);
});

// ---------------------------------------------------------------------------
// 2. control marker
// ---------------------------------------------------------------------------

test('control marker has a stable parseable schema', () => {
  const marker = buildCycleControl({ cycleId: 'c1', version: 2, delivered: 1, cancelled: 2 });
  assert.match(marker, /c1/);
  assert.match(marker, /version=2/);
  assert.match(marker, /delivered=1/);
  assert.match(marker, /cancelled=2/);
  assert.match(marker, /【cycle 投递状态】/);
  assert.equal(isCycleControlText(marker), true);
  assert.deepEqual(parseCycleControl(marker), {
    cycleId: 'c1', version: 2, delivered: 1, cancelled: 2, partial: true,
  });

  const discarded = buildCycleControl({ cycleId: 'c9', version: 3, delivered: 0, cancelled: 1 });
  assert.match(discarded, /【cycle 作废】/);
  assert.deepEqual(parseCycleControl(discarded), {
    cycleId: 'c9', version: 3, delivered: 0, cancelled: 1, partial: false,
  });
  assert.equal(parseCycleControl('普通用户消息'), null);
});

test('control marker is ignored by recall query, fact pass and memory ingestion filters', () => {
  const marker = buildCycleControl({ cycleId: 'c1', version: 2, delivered: 1, cancelled: 2 });
  assert.equal(cleanRecallQuery(marker + '\n\n[私聊 微信 u] 正文'), '正文');
  assert.equal(cleanUserText(marker + '\n\n[私聊 微信 u] 正文'), '正文');
  assert.equal(cleanUserText(marker), '', 'marker-only prompt must not become an episode/fact');
  assert.equal(cleanRecallQuery(marker), '');
  // marker 之后紧跟另一层 adapter 注入块（图片对应/群聊连续性）：必须继续剥离，
  // 不能因为单遍处理把注入块留在 recall query 里。
  const withImage = '【图片对应（按附图顺序）】\n图1：图片\n\n[私聊 微信 u] 正文';
  assert.equal(cleanRecallQuery(marker + '\n\n' + withImage), '正文');
  assert.equal(cleanUserText(marker + '\n\n' + withImage), '正文');
  const withContinuity = '【群聊连续性】这是同一个群的连续对话。\n\n[群聊 微信 g1] 今天考试吗';
  assert.equal(cleanRecallQuery(marker + '\n\n' + withContinuity), '今天考试吗');
});

// ---------------------------------------------------------------------------
// 3. GUI 外部输入
// ---------------------------------------------------------------------------

test('isExternalSessionInput classifies GUI input by source kind/rpcId', () => {
  assert.equal(isExternalSessionInput({ source: { kind: 'user', rpcId: 'manual' } }, { coordinatorRpcIds: new Set() }), true);
  assert.equal(isExternalSessionInput({ source: { kind: 'user', rpcId: 'broker-1' } }, { coordinatorRpcIds: new Set(['broker-1']) }), false);
  assert.equal(isExternalSessionInput({ source: { kind: 'control' } }, { coordinatorRpcIds: new Set() }), false);
  assert.equal(isExternalSessionInput({ source: { kind: 'compact-checkpoint' } }, { coordinatorRpcIds: new Set() }), false);
  // 没有 rpcId 时退化为 kind：只有人工 user 才算外部。
  assert.equal(isExternalSessionInput({ source: { kind: 'user' } }, { coordinatorRpcIds: new Set() }), true);
  assert.equal(isExternalSessionInput({ source: { kind: 'system' } }, { coordinatorRpcIds: new Set() }), false);
  // 非 user/message 一律不算。
  assert.equal(isExternalSessionInput({ type: 'assistant/message', source: { kind: 'user', rpcId: 'x' } }, { coordinatorRpcIds: new Set() }), false);
  // control marker 文本不算外部输入，即使 rpcId 未知。
  const marker = buildCycleControl({ cycleId: 'c1', version: 1, delivered: 0, cancelled: 0 });
  assert.equal(isExternalSessionInput({
    type: 'user/message',
    data: { message: { role: 'user', content: [{ type: 'text', text: marker }] } },
    source: { kind: 'user', rpcId: 'unknown-control' },
  }, { coordinatorRpcIds: new Set() }), false);
});

test('findExternalSessionInput only reports newer non-coordinator user messages', () => {
  const records = [
    { event: { type: 'user/message', seq: 3, source: { kind: 'user', rpcId: 'old' } } },
    { event: { type: 'user/message', seq: 5, source: { kind: 'user', rpcId: 'broker-1' } } },
    { event: { type: 'assistant/message', seq: 6, source: { kind: 'user', rpcId: 'manual' } } },
    { event: { type: 'user/message', seq: 7, source: { kind: 'user', rpcId: 'manual-gui' } } },
    { event: { type: 'user/message', seq: 8, source: { kind: 'user', rpcId: 'another-manual' } } },
  ];
  const first = findExternalSessionInput(records, { afterSeq: 4, coordinatorRpcIds: new Set(['broker-1']) });
  assert.equal(first && first.seq, 7);
  assert.equal(findExternalSessionInput(records, { afterSeq: 5, coordinatorRpcIds: new Set() }).seq, 7);
  assert.equal(findExternalSessionInput(records, { afterSeq: 8, coordinatorRpcIds: new Set() }), null);
});

// ---------------------------------------------------------------------------
// 4. wiring: control marker 注入
// ---------------------------------------------------------------------------

function wiringHarness({ reply = '一。\n二。\n三。' } = {}) {
  const dir = tmpDir('whale-cycle-control-');
  setOutboxFile(path.join(dir, 'outbox.json'));
  const store = createCycleStore({ file: path.join(dir, 'cycles.json') });
  const coordinator = createCycleCoordinator({ store, settleMs: 0, maxCollectMs: 0 });
  const dedupe = createInboundDedupe({ file: path.join(dir, 'seen.json') });
  const scheduler = createSessionScheduler();
  const broker = {
    prompts: [],
    reply,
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
    retryBaseMs: 60000,
    retryMaxMs: 60000,
  });

  function context(extra = {}) {
    return {
      sessionId: 'sid',
      buildPrompt: (status) => {
        const snapshot = Array.isArray(status.snapshot) ? status.snapshot : [];
        return { text: snapshot.map((item) => item.text).join('\n'), images: [] };
      },
      run: ({ prompt }) => broker.prompt(prompt.text, prompt.images),
      publish: async ({ cycle, bubbles }) => {
        const ids = [];
        for (let index = 0; index < bubbles.length; index += 1) {
          // 真实 adapter 的 sendBubbles 会把 cycle 元数据写进 outbox。
          ids.push(enqueue({
            chatId: cycle.chatId,
            chatType: cycle.chatType,
            text: bubbles[index],
            cycleId: cycle.cycleId,
            cycleVersion: cycle.version,
            chatKey: cycle.key,
            bubbleIndex: index,
          }));
        }
        published.push({ cycleId: cycle.cycleId, version: cycle.version, bubbles: [...bubbles], ids });
      },
      ...extra,
    };
  }

  function ingest(env, extra = {}) {
    return wiring.ingest(env, context(extra));
  }

  function dispose() {
    wiring.stop();
    cleanupDir(dir);
  }

  return { dir, coordinator, broker, wiring, published, ingest, context, dispose };
}

test('discarded cycle injects the control marker before the re-answer prompt', async () => {
  const h = wiringHarness({ reply: '旧回复' });
  try {
    let releaseFirst = null;
    h.broker.handler = async (text, attempt) => {
      if (attempt === 1) {
        await new Promise((resolve) => { releaseFirst = resolve; });
        return { text: '旧回复', traceId: 't1', turn: 1, seq: 1 };
      }
      return { text: '新回复', traceId: 't2', turn: 2, seq: 2 };
    };

    h.ingest(envelope({ text: 'A', msgId: 'm1' }));
    await waitFor(() => typeof releaseFirst === 'function');
    const firstCycleId = h.coordinator.status('wechat:u1').cycleId;
    h.ingest(envelope({ text: 'B', msgId: 'm2' }));
    releaseFirst();

    await waitFor(() => h.broker.prompts.length === 2);
    const prompt = h.broker.prompts[1].text;
    const parsed = parseCycleControl(prompt);
    assert.ok(parsed, 'discard prompt must start with the control marker');
    assert.equal(parsed.cycleId, firstCycleId);
    assert.equal(parsed.version, 2);
    assert.equal(parsed.delivered, 0);
    assert.equal(parsed.cancelled, 1);
    assert.match(prompt, /【cycle 作废】/);
    assert.match(prompt, /A[\s\S]*B/, 'the re-answer prompt still carries the full user text');
    assert.ok(prompt.indexOf('【cycle 控制】') < prompt.indexOf('B'));
  } finally {
    h.dispose();
  }
});

test('partially delivered cycle injects delivered/cancelled counts before the continuation prompt', async () => {
  const h = wiringHarness({ reply: '一。\n[[分泡]]\n二。\n[[分泡]]\n三。' });
  try {
    h.ingest(envelope({ text: 'A', msgId: 'm1' }));
    await waitFor(() => h.published.length === 1);
    const first = h.published[0];
    assert.equal(first.bubbles.length, 3);
    const firstCycleId = first.cycleId;

    // 气泡 1 已由 bridge ack；其余仍是 pending。
    const taken = take(1, 'wechat');
    assert.equal(taken.length, 1);
    assert.equal(taken[0].cycleId, firstCycleId);
    const acked = ack([taken[0].id], true);
    applyOutboxAck({ acked: acked.acked, coordinator: h.coordinator });
    assert.equal(h.coordinator.status('wechat:u1').deliveredCount, 1);

    h.ingest(envelope({ text: 'B', msgId: 'm2' }));

    await waitFor(() => h.broker.prompts.length === 2);
    const parsed = parseCycleControl(h.broker.prompts[1].text);
    assert.ok(parsed, 'partial prompt must start with the control marker');
    assert.equal(parsed.cycleId, firstCycleId);
    assert.equal(parsed.delivered, 1);
    assert.equal(parsed.cancelled, 2);
    assert.equal(parsed.partial, true);
    assert.match(h.broker.prompts[1].text, /B/);
    assert.match(h.broker.prompts[1].text, /【cycle 投递状态】/);
  } finally {
    h.dispose();
  }
});

// ---------------------------------------------------------------------------
// 5. adapter: GUI 外部输入让在飞 cycle 作废，不写 outbox
// ---------------------------------------------------------------------------

function listen(server) {
  return new Promise((resolve) => server.once('listening', () => resolve(server.address().port)));
}

function externalBroker() {
  const state = {
    prompts: [],
    asOfSeq: 5,
    records: [],
    coordinatorRequestId: 'coordinator-1',
  };
  const broker = {
    state,
    async prompt(text, images) {
      state.prompts.push({ text, images });
      // 模拟 DSH：prompt 的 requestId 记录为这条 user/message 的 source.rpcId；
      // 同时一次 GUI 人工输入也落进同一个 session。
      state.records = [
        {
          event: {
            type: 'user/message',
            seq: 6,
            data: {
              message: {
                role: 'user',
                content: [{ type: 'text', text }],
                source: { kind: 'user-rpc', rpcId: state.coordinatorRequestId },
              },
            },
          },
        },
        {
          event: {
            type: 'user/message',
            seq: 7,
            data: {
              message: {
                role: 'user',
                content: [{ type: 'text', text: 'GUI 手动输入' }],
                source: { kind: 'user-rpc', rpcId: 'manual-gui' },
              },
            },
          },
        },
      ];
      state.asOfSeq = 7;
      return {
        text: '旧回复', traceId: 't1', turn: 1, seq: 1, requestId: state.coordinatorRequestId,
      };
    },
    async call(method) {
      if (method === 'session/list') {
        return { items: [{ sessionId: 'sid', projections: { asOfSeq: state.asOfSeq } }] };
      }
      if (method === 'session/page') return { records: state.records };
      return {};
    },
  };
  return broker;
}

async function setupAdapter({ broker }) {
  const dir = tmpDir('whale-cycle-external-');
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
  const server = apply({
    agents: {},
    systemPrompt: { section: () => {} },
    effect: (fn) => { cleanups.push(fn); },
  }, {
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
    cycle: {
      file: path.join(dir, 'cycles.json'),
      dedupeFile: path.join(dir, 'cycle-inbound-seen.json'),
      settleMs: 50,
      maxCollectMs: 300,
      retryBaseMs: 50,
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

function readOutbox(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8')).items || [];
  } catch {
    return [];
  }
}

function readLog(dir) {
  try {
    return fs.readFileSync(path.join(dir, 'adapter.log'), 'utf8')
      .split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

function followupBroker() {
  const state = {
    prompts: [],
    asOfSeq: 5,
    records: [],
    coordinatorRequestId: 'coordinator-followup',
    firstPrompt: true,
  };
  return {
    state,
    async prompt(text, images) {
      state.prompts.push({ text, images });
      // 第一轮：coordinator 自己的 user/message（source.rpcId 已登记）+ 一个子任务 follow-up turn。
      state.records = [
        {
          event: {
            type: 'user/message',
            seq: 6,
            data: {
              message: {
                role: 'user',
                content: [{ type: 'text', text }],
                source: { kind: 'user-rpc', rpcId: state.coordinatorRequestId },
              },
            },
          },
        },
        { event: { type: 'turn/start', seq: 7, data: { turn: 2 } } },
        {
          event: {
            type: 'assistant/message',
            seq: 8,
            data: { turn: 2, step: 1, message: { content: [{ type: 'text', text: '补一句' }] } },
          },
        },
        { event: { type: 'turn/end', seq: 9, data: { turn: 2 } } },
      ];
      state.asOfSeq = 9;
      return {
        text: '收到', traceId: 't1', turn: 1, seq: 1, requestId: state.coordinatorRequestId,
      };
    },
    async call(method) {
      if (method === 'session/list') {
        return { items: [{ sessionId: 'sid', projections: { asOfSeq: state.asOfSeq } }] };
      }
      if (method === 'session/page') return { records: state.records };
      return {};
    },
  };
}

test('watcher follow-up bubbles carry the owning cycle metadata and continue bubbleIndex', async () => {
  const broker = followupBroker();
  const setup = await setupAdapter({ broker });
  try {
    const response = await hook(setup.base, {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      sender_name: '主人', msg_id: 'watch-m1', text: 'A', timestamp: Date.now(),
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.queued, true);

    // 首条气泡先入 outbox；watcher 1.5s 后转发 follow-up turn。
    await waitFor(() => readOutbox(setup.dir).length === 1);
    const first = readOutbox(setup.dir)[0];
    assert.ok(first.cycleId);

    await waitFor(() => readOutbox(setup.dir).length === 2, { timeoutMs: 6000 });
    const items = readOutbox(setup.dir);
    const followup = items.find((item) => item.text === '补一句');
    assert.ok(followup, 'watcher must forward the follow-up turn');
    assert.equal(followup.cycleId, first.cycleId);
    assert.equal(followup.cycleVersion, first.cycleVersion);
    assert.equal(followup.chatKey, first.chatKey);
    assert.equal(followup.bubbleIndex, first.bubbleIndex + 1, 'follow-up bubbles continue the cycle index');
    const forwarded = readLog(setup.dir).find((entry) => entry.kind === 'session-watch-forward');
    assert.ok(forwarded);
    assert.equal(forwarded.cycleId, first.cycleId);
  } finally {
    setup.dispose();
  }
});

test('GUI external input invalidates the in-flight cycle and its output never reaches outbox', async () => {
  const broker = externalBroker();
  const setup = await setupAdapter({ broker });
  try {
    const response = await hook(setup.base, {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      sender_name: '主人', msg_id: 'ext-m1', text: 'A', timestamp: Date.now(),
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.queued, true);

    await waitFor(() => readLog(setup.dir).some((entry) => entry.kind === 'chat-cycle-external-invalidated'));
    const invalidated = readLog(setup.dir).find((entry) => entry.kind === 'chat-cycle-external-invalidated');
    assert.ok(invalidated.cycleId, 'log must carry the invalidated cycle id');
    assert.match(readLog(setup.dir).find((entry) => entry.kind === 'chat-cycle-external-invalidated').reason || 'external', /external/);

    // 旧 cycle 的输出绝不能被 enqueue；下一轮（baseSeq 已包含 GUI 输入）可以正常回复。
    await waitFor(() => readOutbox(setup.dir).some((item) => item.text === '旧回复'));
    const items = readOutbox(setup.dir);
    assert.ok(items.every((item) => item.cycleId !== invalidated.cycleId), 'invalidated cycle must not enqueue');
    assert.ok(broker.state.prompts.length >= 2);
  } finally {
    setup.dispose();
  }
});
