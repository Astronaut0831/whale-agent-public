/**
 * Task 10：cycle coordinator 集成验收。
 *
 * 这里走真实 adapter HTTP（/webhook/wechat、/webhook/qq、outbox 取件/ack），
 * 只把 GUI broker 换成可以阻塞/按轮次返回的 fake，覆盖 spec §17 的四条集成用例：
 *   1. 快速 A/B/C → 只生成一次合并回复；
 *   2. 生成中收到 D → 旧输出丢弃，D 触发重答；
 *   3. 部分发送后收到 E → 剩余气泡取消，已发内容不重复；
 *   4. 微信/QQ 同一 chatId 也按 platform 隔离 cycle 与 outbox。
 *
 * 所有状态都写临时目录；绝不碰生产 data/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply } from '../index.js';
import { take } from '../lib/outbox.js';
import { parseCycleControl } from '../lib/session-watch.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeoutMs = 5000, stepMs = 10 } = {}) {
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
      if (method === 'session/create') return { sessionId: 'group-sid' };
      if (method === 'session/list') return { items: [] };
      if (method === 'session/page') return { records: [] };
      return {};
    },
  };
  return broker;
}

async function setupAdapter({ broker, settleMs = 30, maxCollectMs = 1000 } = {}) {
  const dir = tmpDir('whale-cycle-integration-');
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
    memoryUrl: 'http://127.0.0.1:1',
    // QQ 主人私聊：只用于 platform isolation 用例。
    qqOwner: 'qq-owner-1',
    cycle: {
      file: path.join(dir, 'cycles.json'),
      dedupeFile: path.join(dir, 'cycle-inbound-seen.json'),
      settleMs,
      maxCollectMs,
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
      cleanupDir(dir);
    },
  };
}

async function hook(base, platform, body) {
  const response = await fetch(base + '/webhook/' + platform, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
    body: JSON.stringify({ ...body, timestamp: body.timestamp || Date.now() }),
  });
  return { status: response.status, data: await response.json() };
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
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

function wechatPayload({ text, msgId, chatId = 'wxid_master' }) {
  return {
    chat_id: chatId,
    chat_type: 'private',
    sender_id: 'wxid_master',
    sender_name: '主人',
    msg_id: msgId,
    text,
    timestamp: Date.now(),
  };
}

function qqPayload({ text, msgId, chatId }) {
  return {
    chat_id: chatId,
    chat_type: 'private',
    sender_id: 'qq-owner-1',
    sender_name: '主人',
    msg_id: msgId,
    text,
    timestamp: Date.now(),
  };
}

test('fast A/B/C is merged into one prompt and one cycle', { timeout: 15000 }, async () => {
  const broker = createFakeBroker();
  broker.reply = '合并回复';
  const setup = await setupAdapter({ broker, settleMs: 100 });
  try {
    const responses = await Promise.all([
      hook(setup.base, 'wechat', wechatPayload({ text: 'A', msgId: 'abc-a' })),
      hook(setup.base, 'wechat', wechatPayload({ text: 'B', msgId: 'abc-b' })),
      hook(setup.base, 'wechat', wechatPayload({ text: 'C', msgId: 'abc-c' })),
    ]);
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.equal(response.data.queued, true);
    }

    await waitFor(() => broker.prompts.length === 1);
    await delay(150); // an extra settle/maxCollect window: no second prompt may appear
    assert.equal(broker.prompts.length, 1, 'A/B/C must produce exactly one generation');
    assert.match(broker.prompts[0].text, /A[\s\S]*B[\s\S]*C/);

    await waitFor(() => readOutbox(setup.dir).length === 1);
    const items = readOutbox(setup.dir);
    assert.equal(items.length, 1, 'one merged answer must enqueue exactly one bubble');
    assert.equal(items[0].chatKey, 'wechat:wxid_master');
    assert.equal(items[0].cycleVersion, 3);
    assert.equal(items[0].meta.quoteText, '', 'no automatic quote without an explicit directive');

    const cycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(cycle.version, 3);
    assert.deepEqual(cycle.snapshot.map((item) => item.text), ['A', 'B', 'C']);
    assert.equal(cycle.status, 'publishing');
  } finally {
    setup.dispose();
  }
});

test('quote_message pending quote applies to the next reply', async () => {
  const broker = createFakeBroker();
  let setup;
  broker.handler = async () => {
    const r = await fetch(setup.base + '/api/quote/pending', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
      body: JSON.stringify({ scope: 'wechat:u:wxid_master', target: '原话' }),
    });
    assert.equal(r.status, 200);
    return { text: '收到', traceId: 't-quote', turn: 1, seq: 1 };
  };
  setup = await setupAdapter({ broker });
  try {
    const r = await hook(setup.base, 'wechat', {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      sender_name: '主人', msg_id: 'm-quote', text: '原话', timestamp: Date.now(),
    });
    assert.equal(r.status, 200);
    await waitFor(() => readOutbox(setup.dir).length === 1);
    const item = readOutbox(setup.dir)[0];
    assert.equal(item.text, '收到');
    assert.equal(item.meta.quoteText, '原话');
  } finally {
    setup.dispose();
  }
});

test('quote_message pending quote can match by time', async () => {
  const broker = createFakeBroker();
  let setup;
  const ts = Date.now();
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  broker.handler = async () => {
    const r = await fetch(setup.base + '/api/quote/pending', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
      body: JSON.stringify({ scope: 'wechat:u:wxid_master', time: stamp }),
    });
    assert.equal(r.status, 200);
    return { text: '收到', traceId: 't-quote-time', turn: 1, seq: 1 };
  };
  setup = await setupAdapter({ broker });
  try {
    const r = await hook(setup.base, 'wechat', {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      sender_name: '主人', msg_id: 'm-quote-time', text: '原话', timestamp: ts,
    });
    assert.equal(r.status, 200);
    await waitFor(() => readOutbox(setup.dir).length === 1);
    assert.equal(readOutbox(setup.dir)[0].meta.quoteText, '原话');
  } finally {
    setup.dispose();
  }
});

test('inbound quote content is visible and labeled as quoting the bot', async () => {
  const broker = createFakeBroker();
  const setup = await setupAdapter({ broker });
  try {
    const r = await hook(setup.base, 'wechat', {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      sender_name: '主人', msg_id: 'm-in-quote', text: '在吗',
      reply_text: '鲸鲸之前说的话', reply_to_bot: true, timestamp: Date.now(),
    });
    assert.equal(r.status, 200);
    await waitFor(() => broker.prompts.length === 1);
    assert.match(broker.prompts[0].text, /对方引用了你之前说的话/);
    assert.match(broker.prompts[0].text, /鲸鲸之前说的话/);
    assert.doesNotMatch(broker.prompts[0].text, /【可引用消息】/);
  } finally {
    setup.dispose();
  }
});

test('output generated before D is discarded and never enqueued', { timeout: 15000 }, async () => {
  const broker = createFakeBroker();
  const setup = await setupAdapter({ broker, settleMs: 20 });
  try {
    let releaseFirst = null;
    broker.handler = async (entry, attempt) => {
      if (attempt === 1) {
        await new Promise((resolve) => { releaseFirst = resolve; });
        return { text: '旧回复', traceId: 't1', turn: 1, seq: 1 };
      }
      return { text: '新回复', traceId: 't2', turn: 2, seq: 2 };
    };

    await hook(setup.base, 'wechat', wechatPayload({ text: 'A', msgId: 'stale-a' }));
    await waitFor(() => typeof releaseFirst === 'function');
    const firstCycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(firstCycle.status, 'generating');

    const d = await hook(setup.base, 'wechat', wechatPayload({ text: 'D', msgId: 'stale-d' }));
    assert.equal(d.status, 200);
    assert.equal(d.data.queued, true);
    assert.equal(d.data.version, 2);

    releaseFirst();
    await waitFor(() => broker.prompts.length === 2);
    await waitFor(() => readOutbox(setup.dir).length === 1);

    const items = readOutbox(setup.dir);
    assert.equal(items.length, 1);
    assert.equal(items[0].text, '新回复', 'only the fresh generation may be enqueued');
    assert.ok(!items.some((item) => item.text === '旧回复'), 'stale output must never reach outbox');
    assert.equal(items[0].cycleVersion, 2);
    assert.match(broker.prompts[1].text, /A[\s\S]*D/, 're-answer must include A and D');
    const control = parseCycleControl(broker.prompts[1].text);
    assert.ok(control, 'discarded generation must inject the cycle control marker');
    assert.equal(control.cycleId, firstCycle.cycleId);
    assert.equal(control.delivered, 0);
    assert.equal(control.cancelled, 1);
  } finally {
    setup.dispose();
  }
});

test('partial send then E cancels remaining bubbles without duplicates', { timeout: 15000 }, async () => {
  const broker = createFakeBroker();
  broker.reply = (entry, attempt) => (attempt === 1 ? '一。\n[[分泡]]\n二。\n[[分泡]]\n三。' : '继续。\n[[分泡]]\n完成。');
  const setup = await setupAdapter({ broker, settleMs: 20 });
  try {
    await hook(setup.base, 'wechat', wechatPayload({ text: 'A', msgId: 'partial-a' }));
    await waitFor(() => readOutbox(setup.dir).length === 3);

    const firstCycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(firstCycle.status, 'publishing');
    assert.equal(firstCycle.bubbles.length, 3);

    // bridge 先取走并成功发送第 1 个气泡；剩余两个仍是 pending。
    const [firstBubble] = take(1, 'wechat');
    assert.equal(firstBubble.text, '一。');
    const ack = await postJson(setup.base + '/api/bridge/outbox/ack', { ids: [firstBubble.id], ok: true });
    assert.equal(ack.status, 200);
    assert.equal(ack.data.removed, 1);
    // cycles.json 落盘的是 deliveredBubbleIds 数组；deliveredCount 是 status() 的计算字段。
    assert.equal(readCycles(setup.dir)['wechat:wxid_master'].deliveredBubbleIds.length, 1);

    const e = await hook(setup.base, 'wechat', wechatPayload({ text: 'E', msgId: 'partial-e' }));
    assert.equal(e.status, 200);
    assert.equal(e.data.queued, true);
    assert.equal(e.data.version, 2);

    await waitFor(() => broker.prompts.length === 2);
    await waitFor(() => readOutbox(setup.dir).length === 2);

    const control = parseCycleControl(broker.prompts[1].text);
    assert.ok(control, 'partial delivery must inject the cycle control marker');
    assert.equal(control.cycleId, firstCycle.cycleId);
    assert.equal(control.delivered, 1);
    assert.equal(control.cancelled, 2);
    assert.equal(control.partial, true);
    assert.match(broker.prompts[1].text, /【cycle 投递状态】/);
    assert.match(broker.prompts[1].text, /E/);

    const cycle = readCycles(setup.dir)['wechat:wxid_master'];
    assert.equal(cycle.version, 2);
    assert.equal(cycle.status, 'publishing');
    assert.equal(cycle.bubbles.length, 2);
    assert.deepEqual(cycle.snapshot.map((item) => item.text), ['E'], 'already-sent message is answered, not repeated');

    const items = readOutbox(setup.dir);
    assert.deepEqual(items.map((item) => item.text), ['继续。', '完成。']);
    assert.ok(items.every((item) => item.cycleId === cycle.cycleId), 'only the new cycle remains pending');
    assert.deepEqual(items.map((item) => item.bubbleIndex), [0, 1]);
    assert.ok(!items.some((item) => ['一。', '二。', '三。'].includes(item.text)),
      'sent/cancelled bubbles must not be re-enqueued');
  } finally {
    setup.dispose();
  }
});

test('WeChat and QQ use separate cycles and outbox rows for the same chatId', { timeout: 15000 }, async () => {
  const broker = createFakeBroker();
  broker.reply = (entry) => (entry.text.includes('QQ消息') ? 'QQ回复' : '微信回复');
  const setup = await setupAdapter({ broker, settleMs: 30 });
  try {
    const sharedChatId = 'shared-chat';
    await Promise.all([
      hook(setup.base, 'wechat', wechatPayload({ text: '微信消息', msgId: 'iso-w', chatId: sharedChatId })),
      hook(setup.base, 'qq', qqPayload({ text: 'QQ消息', msgId: 'iso-q', chatId: sharedChatId })),
    ]);

    await waitFor(() => broker.prompts.length === 2);
    const cycles = readCycles(setup.dir);
    assert.ok(cycles['wechat:' + sharedChatId], 'wechat cycle key must include the platform');
    assert.ok(cycles['qq:' + sharedChatId], 'qq cycle key must include the platform');
    assert.equal(cycles['wechat:' + sharedChatId].version, 1);
    assert.equal(cycles['qq:' + sharedChatId].version, 1);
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
    assert.equal(wechatItems[0].chatId, sharedChatId);
    assert.equal(wechatItems[0].replyTo, '');
    assert.equal(wechatItems[0].text, '微信回复');
    assert.equal(qqItems.length, 1);
    assert.equal(qqItems[0].platform, 'qq');
    assert.equal(qqItems[0].chatId, sharedChatId);
    assert.equal(qqItems[0].replyTo, '', 'QQ must not auto-quote without quote_message');
    assert.equal(qqItems[0].text, 'QQ回复');
    assert.equal(take(10, 'wechat').length, 0, 'no QQ bubble may leak into the wechat queue');
    assert.equal(take(10, 'qq').length, 0, 'no wechat bubble may leak into the qq queue');

    const ack = await postJson(setup.base + '/api/bridge/outbox/ack', {
      ids: [wechatItems[0].id, qqItems[0].id],
      ok: true,
    });
    assert.equal(ack.status, 200);
    assert.equal(ack.data.removed, 2);
    assert.equal(readCycles(setup.dir)['wechat:' + sharedChatId].status, 'idle');
    assert.equal(readCycles(setup.dir)['qq:' + sharedChatId].status, 'idle');
  } finally {
    setup.dispose();
  }
});

test('QQ group history survives cycle construction without repeating current messages or leaking other chats', async () => {
  const broker = createFakeBroker();
  const s = await setupAdapter({ broker, settleMs: 70 });
  try {
    fs.writeFileSync(path.join(s.dir, 'prompt-context-ready'), '1');
    const at = Date.now();
    const background = [
      { platform: 'qq', chatId: '456', msgId: 'old', text: '明天吃火锅' },
      { platform: 'wechat', chatId: '456', msgId: 'wx', text: '禁止跨平台' },
      { platform: 'qq', chatId: '789', msgId: 'foreign', text: '禁止跨群' },
    ];
    fs.writeFileSync(path.join(s.dir, 'group-history.jsonl'), background.map(x =>
      JSON.stringify({ ...x, role: 'user', name: '甲', ts: at })).join('\n') + '\n');
    const group = { chat_id: '456', chat_type: 'group', sender_id: '777', sender_name: '乙', at_me: true, timestamp: at };
    for (const [msg_id, text] of [['a', '喊你了'], ['b', '刚才说吃什么']]) {
      const r = await hook(s.base, 'qq', { ...group, msg_id, text });
      assert.equal(r.status, 200);
    }
    await waitFor(() => broker.prompts.length > 0);
    const dir = path.join(s.dir, 'prompt-context');
    const row = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0])));
    assert.equal(row.recallQuery, '刚才说吃什么');
    assert.match(broker.prompts[0].text, /明天吃火锅[\s\S]*喊你了[\s\S]*刚才说吃什么/);
    assert.doesNotMatch(row.text, /禁止跨|刚才说吃什么/);
    assert.doesNotMatch(broker.prompts[0].text, /禁止跨/);
    assert.equal((broker.prompts[0].text.match(/喊你了/g) || []).length, 1);
    assert.match(broker.prompts[0].text, /刚才说吃什么/);
  } finally { s.dispose(); }
});
