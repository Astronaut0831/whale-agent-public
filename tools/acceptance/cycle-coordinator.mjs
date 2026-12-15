#!/usr/bin/env node
/**
 * 验收：cycle coordinator（Task 10）。
 *
 * 用真实 adapter HTTP + 临时目录，只把 GUI broker 换成可控 fake：
 * 1. 快速 A/B/C → 只生成一次合并回复；
 * 2. 生成中 D → 旧输出不进入 outbox，重答包含 A/D；
 * 3. 部分发送后 E → 剩余气泡取消，不重复已发内容；
 * 4. 微信/QQ 同 chatId 也按 platform 隔离 cycle 和 outbox。
 *
 * 本脚本不碰生产 data/，也不执行微信/QQ live 发送；live 清单在最后打印，
 * 不能把这里的 PASS 当成 live 验收通过。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply } from '../../plugins/platform-adapter/index.js';
import { take } from '../../plugins/platform-adapter/lib/outbox.js';
import { parseCycleControl } from '../../plugins/platform-adapter/lib/session-watch.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeoutMs = 5000, stepMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await delay(stepMs);
  }
  throw new Error('waitFor timeout');
}

function createFakeBroker() {
  const broker = {
    prompts: [],
    reply: '收到',
    handler: null,
    async prompt(text, images) {
      const entry = { text, images };
      broker.prompts.push(entry);
      if (typeof broker.handler === 'function') return broker.handler(entry, broker.prompts.length);
      const reply = typeof broker.reply === 'function'
        ? broker.reply(entry, broker.prompts.length)
        : broker.reply;
      return {
        text: reply,
        traceId: 'trace-' + broker.prompts.length,
        turn: broker.prompts.length,
        seq: broker.prompts.length,
      };
    },
    async call(method) {
      if (method === 'session/list') return { items: [] };
      if (method === 'session/page') return { records: [] };
      return {};
    },
  };
  return broker;
}

async function setupAdapter({ broker, settleMs = 30 }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-accept-cycle-coordinator-'));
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
  const server = apply({
    agents: {},
    systemPrompt: { section: () => {} },
    effect: (fn) => { cleanups.push(fn); },
  }, {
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
    memoryUrl: 'http://127.0.0.1:1',
    qqOwner: 'qq-owner-1',
    cycle: {
      file: path.join(dir, 'cycles.json'),
      dedupeFile: path.join(dir, 'cycle-inbound-seen.json'),
      settleMs,
      maxCollectMs: 1000,
      retryBaseMs: 60000,
      retryMaxMs: 60000,
    },
    guiBroker: {
      enabled: true,
      guiInput: true,
      token: 't',
      url: 'http://127.0.0.1:1',
      sessionId: 'sid',
      routes: ['master', 'groups'],
      createBroker: () => broker,
    },
  });
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => resolve(server.address().port));
  });
  return {
    dir,
    base: 'http://127.0.0.1:' + port,
    broker,
    dispose: () => {
      for (const fn of cleanups.reverse()) {
        try { fn(); } catch { /* ignore */ }
      }
      try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch { /* ignore */ }
      try { server.close(); } catch { /* ignore */ }
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* temp dir */ }
    },
  };
}

async function withAdapter({ broker, settleMs = 30 }, fn) {
  const setup = await setupAdapter({ broker, settleMs });
  try {
    return await fn(setup);
  } finally {
    setup.dispose();
  }
}

async function hook(base, platform, body) {
  const response = await fetch(base + '/webhook/' + platform, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
    body: JSON.stringify({ ...body, timestamp: Date.now() }),
  });
  const data = await response.json().catch(() => ({}));
  assert.equal(response.status, 200, 'webhook ' + platform + ' must return 200: ' + JSON.stringify(data));
  return data;
}

async function ack(base, ids) {
  const response = await fetch(base + '/api/bridge/outbox/ack', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids, ok: true }),
  });
  const data = await response.json();
  assert.equal(response.status, 200, 'ack must return 200');
  return data;
}

function readOutbox(dir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8'));
    return Array.isArray(parsed.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

function readCycles(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'cycles.json'), 'utf8')).cycles || {};
  } catch {
    return {};
  }
}

function privatePayload({ text, msgId, platform, chatId = 'wxid_master' }) {
  if (platform === 'qq') {
    return {
      chat_id: chatId,
      chat_type: 'private',
      sender_id: 'qq-owner-1',
      sender_name: '主人',
      msg_id: msgId,
      text,
    };
  }
  return {
    chat_id: chatId,
    chat_type: 'private',
    sender_id: 'wxid_master',
    sender_name: '主人',
    msg_id: msgId,
    text,
  };
}

async function fastABC() {
  const broker = createFakeBroker();
  broker.reply = '合并回复';
  await withAdapter({ broker, settleMs: 100 }, async (setup) => {
    const base = setup.base;
    const send = (text, msgId) => hook(base, 'wechat', privatePayload({ text, msgId, platform: 'wechat' }));
    const results = await Promise.all([send('A', 'abc-a'), send('B', 'abc-b'), send('C', 'abc-c')]);
    assert.ok(results.every((data) => data.queued === true), 'A/B/C must all be accepted');
    await waitFor(() => broker.prompts.length === 1);
    await delay(150);
    assert.equal(broker.prompts.length, 1, 'A/B/C must not start a second generation');
    assert.match(broker.prompts[0].text, /A[\s\S]*B[\s\S]*C/);
    await waitFor(() => readOutbox(setup.dir).length === 1);
    const items = readOutbox(setup.dir);
    assert.equal(items.length, 1);
    assert.equal(items[0].cycleVersion, 3);
    assert.equal(items[0].meta.quoteText, 'C');
    const cycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(cycle.version, 3);
    assert.deepEqual(cycle.snapshot.map((item) => item.text), ['A', 'B', 'C']);
  });
  return 'PASS fast A/B/C -> one merged prompt (version=3, one bubble)';
}

async function staleD() {
  const broker = createFakeBroker();
  await withAdapter({ broker, settleMs: 20 }, async (setup) => {
    let releaseFirst = null;
    broker.handler = async (entry, attempt) => {
      if (attempt === 1) {
        await new Promise((resolve) => { releaseFirst = resolve; });
        return { text: '旧回复', traceId: 't1', turn: 1, seq: 1 };
      }
      return { text: '新回复', traceId: 't2', turn: 2, seq: 2 };
    };
    const base = setup.base;
    await hook(base, 'wechat', privatePayload({ text: 'A', msgId: 'stale-a', platform: 'wechat' }));
    await waitFor(() => typeof releaseFirst === 'function');
    const firstCycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(firstCycle.status, 'generating');

    const d = await hook(base, 'wechat', privatePayload({ text: 'D', msgId: 'stale-d', platform: 'wechat' }));
    assert.equal(d.version, 2);
    releaseFirst();

    await waitFor(() => broker.prompts.length === 2);
    await waitFor(() => readOutbox(setup.dir).length === 1);
    const items = readOutbox(setup.dir);
    assert.equal(items[0].text, '新回复');
    assert.ok(!items.some((item) => item.text === '旧回复'), 'stale output must not be enqueued');
    assert.match(broker.prompts[1].text, /A[\s\S]*D/);
    const control = parseCycleControl(broker.prompts[1].text);
    assert.ok(control);
    assert.equal(control.cycleId, firstCycle.cycleId);
    assert.equal(control.delivered, 0);
    assert.equal(control.cancelled, 1);
  });
  return 'PASS generation D -> stale output discarded, A+D re-answered';
}

async function partialE() {
  const broker = createFakeBroker();
  broker.reply = (entry, attempt) => (attempt === 1 ? '一。\n二。\n三。' : '继续。\n完成。');
  await withAdapter({ broker, settleMs: 20 }, async (setup) => {
    const base = setup.base;
    await hook(base, 'wechat', privatePayload({ text: 'A', msgId: 'partial-a', platform: 'wechat' }));
    await waitFor(() => readOutbox(setup.dir).length === 3);
    const firstCycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(firstCycle.status, 'publishing');

    const [firstBubble] = take(1, 'wechat');
    assert.equal(firstBubble.text, '一。');
    const ackResult = await ack(base, [firstBubble.id]);
    assert.equal(ackResult.removed, 1);
    assert.equal(readCycles(setup.dir)['wechat:wxid_master'].deliveredBubbleIds.length, 1);

    const e = await hook(base, 'wechat', privatePayload({ text: 'E', msgId: 'partial-e', platform: 'wechat' }));
    assert.equal(e.version, 2);
    await waitFor(() => broker.prompts.length === 2);
    await waitFor(() => readOutbox(setup.dir).length === 2);

    const control = parseCycleControl(broker.prompts[1].text);
    assert.ok(control, 'partial prompt must carry the cycle control marker');
    assert.equal(control.cycleId, firstCycle.cycleId);
    assert.equal(control.delivered, 1);
    assert.equal(control.cancelled, 2);
    assert.equal(control.partial, true);
    assert.match(broker.prompts[1].text, /E/);

    const cycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(cycle.status, 'publishing');
    assert.deepEqual(cycle.snapshot.map((item) => item.text), ['E']);
    const items = readOutbox(setup.dir);
    assert.deepEqual(items.map((item) => item.text), ['继续。', '完成。']);
    assert.ok(items.every((item) => item.cycleId === cycle.cycleId));
    assert.ok(!items.some((item) => ['一。', '二。', '三。'].includes(item.text)), 'no duplicate or cancelled bubble may remain');
  });
  return 'PASS partial send E -> remaining bubbles cancelled, no duplicate';
}

async function platformIsolation() {
  const broker = createFakeBroker();
  broker.reply = (entry) => (entry.text.includes('QQ消息') ? 'QQ回复' : '微信回复');
  await withAdapter({ broker, settleMs: 30 }, async (setup) => {
    const base = setup.base;
    const sharedChatId = 'shared-chat';
    await Promise.all([
      hook(base, 'wechat', privatePayload({ text: '微信消息', msgId: 'iso-w', platform: 'wechat', chatId: sharedChatId })),
      hook(base, 'qq', privatePayload({ text: 'QQ消息', msgId: 'iso-q', platform: 'qq', chatId: sharedChatId })),
    ]);
    await waitFor(() => broker.prompts.length === 2);
    const cycles = readCycles(setup.dir);
    assert.ok(cycles['wechat:' + sharedChatId]);
    assert.ok(cycles['qq:' + sharedChatId]);
    assert.deepEqual(cycles['wechat:' + sharedChatId].snapshot.map((item) => item.platform), ['wechat']);
    assert.deepEqual(cycles['qq:' + sharedChatId].snapshot.map((item) => item.platform), ['qq']);

    const wechatPrompt = broker.prompts.find((entry) => entry.text.includes('微信消息'));
    const qqPrompt = broker.prompts.find((entry) => entry.text.includes('QQ消息'));
    assert.match(wechatPrompt.text, /\[私聊 微信 /);
    assert.match(qqPrompt.text, /\[私聊 QQ /);

    await waitFor(() => readOutbox(setup.dir).length === 2);
    const wechatItems = take(10, 'wechat');
    const qqItems = take(10, 'qq');
    assert.equal(wechatItems.length, 1);
    assert.equal(wechatItems[0].platform, 'wechat');
    assert.equal(wechatItems[0].text, '微信回复');
    assert.equal(qqItems.length, 1);
    assert.equal(qqItems[0].platform, 'qq');
    assert.equal(qqItems[0].text, 'QQ回复');
    assert.equal(take(10, 'wechat').length, 0);
    assert.equal(take(10, 'qq').length, 0);
    await ack(base, [wechatItems[0].id, qqItems[0].id]);
    assert.equal(readCycles(setup.dir)['wechat:' + sharedChatId].status, 'idle');
    assert.equal(readCycles(setup.dir)['qq:' + sharedChatId].status, 'idle');
  });
  return 'PASS platform isolation -> wechat/qq cycles and outbox stay separate';
}

const checks = [
  ['fast-abc', fastABC],
  ['stale-d', staleD],
  ['partial-e', partialE],
  ['platform-isolation', platformIsolation],
];

let failed = 0;
for (const [name, fn] of checks) {
  try {
    console.log(await fn());
  } catch (error) {
    failed += 1;
    console.error('FAIL cycle-coordinator/' + name + ': ' + String((error && error.message) || error));
  }
}

console.log('');
console.log('LIVE CHECKLIST（本脚本未执行，必须人工在真实微信/QQ 上确认；不要勾选未做项）');
console.log('[ ] 微信私聊：发 A；回复前再发 B；确认只生成一次合并回复，引用最新消息');
console.log('[ ] 微信私聊：气泡部分发出后再发 C；确认剩余气泡停止，已发内容不重复');
console.log('[ ] 微信群：judge=false 的消息只进上下文、version 不变；judge=true 时旧 cycle 过期');
console.log('[ ] QQ 私聊/群聊：与微信互不串台，platform 隔离');
console.log('[ ] adapter 重启：未完成 cycle 可恢复或显式丢弃，不重复发送已 delivered 气泡');
console.log('[ ] 大厅复核：data/cycles.json 只由 adapter 写；outbox 条目的 cycleId/chatKey/bubbleIndex 正确');

if (failed) {
  console.error('FAIL cycle-coordinator: ' + failed + ' check(s) failed');
  process.exitCode = 1;
} else {
  console.log('PASS cycle-coordinator: 4 automated checks (live checklist above is NOT run)');
}
