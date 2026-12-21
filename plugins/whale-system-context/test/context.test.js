import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildContextText, apply, recentCorrections, correctionsBlock, digestBlock, recentDigest, autoRecallBlock, fetchAutoRecall, cleanRecallQuery } from '../index.js';

test('recall query strips adapter metadata prefix', () => {
  assert.equal(
    cleanRecallQuery('[私聊 微信 wxid_x] 2026-11-17 19:20:25 Astronaut.：你还记得KFC吗'),
    '你还记得KFC吗'
  );
  assert.equal(cleanRecallQuery('普通用户消息'), '普通用户消息');
  const withIdentity = '【身份绑定】鲸鲸是跨平台统一主体；昵称只是显示名。\n你的主人是：Astronaut.。\n当前说话者就是你的主人。\n\n[私聊 微信 wxid_x] 2026-11-20 02:33:02 Astronaut.：我怕吃药你知道的';
  assert.equal(cleanRecallQuery(withIdentity), '我怕吃药你知道的');
  const withContinuity = '【群聊连续性】这是同一个群的连续对话。\n\n[群聊 微信 g1] 2026-11-20 02:33:02 某人：今天考试吗';
  assert.equal(cleanRecallQuery(withContinuity), '今天考试吗');
  const proactive = '【身份绑定】鲸鲸是跨平台统一主体。\n\n[私聊 微信 wxid_x] 2026-11-20 13:38:24 wxid_x：（系统提示，不是主人发的消息）现在没人说话。你自己想主动给主人发一条微信，就一句，8~20 字。';
  assert.equal(cleanRecallQuery(proactive), '');
});

test('recall query strips adapter cycle control marker', () => {
  const marker = '【cycle 控制】cycleId=c1 version=2 delivered=1 cancelled=2。【cycle 投递状态】上一轮只发出了 1 个气泡；其余 2 个已取消。';
  assert.equal(cleanRecallQuery(marker + '\n\n[私聊 微信 u] 正文'), '正文');
  assert.equal(cleanRecallQuery(marker), '');
});

test('cycle marker in front of another injected block does not leak that block', () => {
  const marker = '【cycle 控制】cycleId=c1 version=2 delivered=0 cancelled=1。【cycle 作废】上一轮生成未发送任何气泡，不得视为已经回答。';
  // marker 剥掉后必须继续剥【图片对应】块（单遍实现会把它留在 query 里）。
  const withImage = '【图片对应（按附图顺序）】\n图1：图片\n\n[私聊 微信 u] 正文';
  assert.equal(cleanRecallQuery(marker + '\n\n' + withImage), '正文');
  // 群聊连续性同理。
  const withContinuity = '【群聊连续性】这是同一个群的连续对话。\n\n[群聊 微信 g1] 今天考试吗';
  assert.equal(cleanRecallQuery(marker + '\n\n' + withContinuity), '今天考试吗');
});

test('context text includes rules, self note, memory policy', () => {
  const text = buildContextText({ WHALE_PREFS_BLOCK: '规则A', WHALE_SELFNOTE_BLOCK: '自省B' });
  assert.match(text, /规则A/);
  assert.match(text, /自省B/);
  assert.match(text, /memory_recall/);
});

test('apply registers a systemPrompt section', () => {
  const sections = [];
  apply({ systemPrompt: { section: (s) => sections.push(s) } }, { env: { WHALE_PREFS_BLOCK: '规则A' } });
  assert.equal(sections.length, 1);
  assert.equal(sections[0].name, 'whale-context');
});

test('targetSessionId 只注入目标会话', () => {
  const handlers = [];
  apply({
    systemPrompt: { section: () => {} },
    on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
  }, { targetSessionId: 'target', env: { WHALE_PREFS_BLOCK: '规则T' } });
  const other = [];
  const target = [];
  handlers[0]({ agent: { session: { id: 'other' }, ctx: { systemPrompt: { section: (s) => other.push(s) } } } });
  handlers[0]({ agent: { session: { id: 'target' }, ctx: { systemPrompt: { section: (s) => target.push(s) } } } });
  assert.equal(other.length, 0);
  assert.equal(target.length, 1);
  assert.match(target[0].text, /规则T/);
});

test('targetSessionId 为空时从 runtime 解析 target', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-context-runtime-'));
  const file = path.join(dir, 'runtime.json');
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ guiSessionId: 'runtime-target' }));
  try {
    const handlers = [];
    apply({
      systemPrompt: { section: () => {} },
      on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
    }, { targetSessionId: '', runtimeFile: file, env: { WHALE_PREFS_BLOCK: '规则R' } });
    const other = [];
    const target = [];
    handlers[0]({ agent: { session: { id: 'other' }, ctx: { systemPrompt: { section: (s) => other.push(s) } } } });
    handlers[0]({ agent: { session: { id: 'runtime-target' }, ctx: { systemPrompt: { section: (s) => target.push(s) } } } });
    assert.equal(other.length, 0);
    assert.equal(target.length, 1);
    assert.match(target[0].text, /规则R/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('turn/start reattaches context to an existing target agent', () => {
  const events = {};
  const sections = [];
  const agent = { session: { id: 'resumed-target' }, ctx: { systemPrompt: { section: (s) => sections.push(s) } } };
  apply({
    systemPrompt: { section: () => {} },
    agents: { get: (id) => (id === 'resumed-target' ? agent : null) },
    on: (name, cb) => { events[name] = cb; },
  }, { targetSessionId: 'resumed-target', env: { WHALE_PREFS_BLOCK: '规则S' } });
  events['session/event']({ id: 'resumed-target' }, { type: 'turn/start' });
  assert.equal(sections.length, 1);
  assert.match(sections[0].text, /规则S/);
});

test('recent corrections are scope-filtered and recent only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-corrections-'));
  const file = path.join(dir, 'memory-corrections.json');
  fs.writeFileSync(file, JSON.stringify([
    { scope: 'gui:whale', text: '旧值A', ts: Date.now() - 1000 },
    { scope: 'gui:whale', text: '旧值B', ts: Date.now() - 1000 },
    { scope: 'wechat:g:x', text: '别的群', ts: Date.now() - 1000 },
    { scope: 'gui:whale', text: '过期值', ts: Date.now() - 7 * 3600 * 1000 },
  ]));
  try {
    const rows = recentCorrections(file, 'gui:whale', { now: Date.now(), max: 2 });
    assert.deepEqual(rows, [{ text: '旧值A', oldText: '' }, { text: '旧值B', oldText: '' }]);
    assert.match(correctionsBlock(rows), /近期已纠正/);
    assert.match(correctionsBlock(rows), /旧值A/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('task kind is not injected as chat context', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-kind-task-'));
  const kindFile = path.join(dir, 'session-kinds.json');
  fs.writeFileSync(kindFile, JSON.stringify({ bySession: { target: { kind: 'task', scope: 'task:test' } } }));
  try {
    const handlers = [];
    apply({
      systemPrompt: { section: () => {} },
      on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
    }, {
      targetSessionId: 'target', scope: 'gui:whale', sessionKindsFile: kindFile,
      env: { WHALE_PREFS_BLOCK: '规则K' },
    });
    const sections = [];
    handlers[0]({ agent: { session: { id: 'target' }, ctx: { systemPrompt: { section: (s) => sections.push(s) } } } });
    assert.equal(sections.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('global self facts are injected into chat context', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-self-context-'));
  const file = path.join(dir, 'memories.json');
  fs.writeFileSync(file, JSON.stringify({
    sessions: {
      'self:whale': { items: [{ text: '最近在看的书是《设计中的设计》', state: 'active' }] },
    },
  }));
  try {
    const handlers = [];
    apply({
      systemPrompt: { section: () => {} },
      on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
    }, {
      targetSessionId: 'target', scope: 'gui:whale', selfMemoryFile: file,
      env: { WHALE_PREFS_BLOCK: '规则S' },
    });
    const sections = [];
    handlers[0]({ agent: { session: { id: 'target' }, ctx: { systemPrompt: { section: (s) => sections.push(s) } } } });
    assert.equal(sections.length, 1);
    assert.match(sections[0].text, /你自己的生活/);
    assert.match(sections[0].text, /设计中的设计/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('digest is formatted and scope-filtered', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-digest-'));
  const file = path.join(dir, 'memory-digest-state.json');
  fs.writeFileSync(file, JSON.stringify({
    'gui:whale': { digest: ['主人最近在准备数分', '群聊在讨论考试'] },
    'wechat:g:x': { digest: ['别的群不注入'] },
  }));
  try {
    const block = recentDigest(file, 'gui:whale', { max: 8 });
    assert.match(block, /长期摘要/);
    assert.match(block, /准备数分/);
    assert.doesNotMatch(block, /别的群/);
    assert.match(digestBlock(['A', 'B']), /- A[\s\S]*- B/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('digest is injected into the target system prompt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-digest-inject-'));
  const file = path.join(dir, 'memory-digest-state.json');
  fs.writeFileSync(file, JSON.stringify({
    'gui:whale': { digest: ['主人最近在准备数分'] },
  }));
  try {
    const handlers = [];
    apply({
      systemPrompt: { section: () => {} },
      on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
    }, {
      targetSessionId: 'target', scope: 'gui:whale', digestFile: file,
      env: { WHALE_PREFS_BLOCK: '规则D' },
    });
    const sections = [];
    handlers[0]({ agent: { session: { id: 'target' }, ctx: { systemPrompt: { section: (s) => sections.push(s) } } } });
    assert.equal(sections.length, 1);
    assert.match(sections[0].text, /长期摘要/);
    assert.match(sections[0].text, /准备数分/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recent corrections are injected into the target system prompt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-corrections-inject-'));
  const file = path.join(dir, 'memory-corrections.json');
  fs.writeFileSync(file, JSON.stringify([
    { scope: 'gui:whale', text: '新说法：咖啡不加糖', ts: Date.now() },
  ]));
  try {
    const handlers = [];
    apply({
      systemPrompt: { section: () => {} },
      on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
    }, {
      targetSessionId: 'target', scope: 'gui:whale', correctionsFile: file,
      env: { WHALE_PREFS_BLOCK: '规则C' },
    });
    const sections = [];
    handlers[0]({ agent: { session: { id: 'target' }, ctx: { systemPrompt: { section: (s) => sections.push(s) } } } });
    assert.equal(sections.length, 1);
    assert.match(sections[0].text, /近期已纠正/);
    assert.match(sections[0].text, /咖啡不加糖/);
    assert.match(sections[0].text, /不要复用/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('auto recall block dedupes and caps', () => {
  const block = autoRecallBlock([
    { text: '甲喜欢羽毛球' },
    { text: '甲喜欢羽毛球' },
    { text: '乙喜欢跑步', ts: 1794123909306, session: 'gui:whale', confidence: 0.5, sourceStatus: 'legacy-missing' },
    { text: '丙喜欢游泳' },
  ], { max: 2, maxChars: 300 });
  assert.match(block, /主会话/);
  assert.match(block, /来源缺失/);
  assert.match(block, /置信0\.5/);
  assert.match(block, /羽毛球/);
  assert.match(block, /跑步/);
  assert.ok(!block.includes('游泳'));
});

test('fetchAutoRecall fails closed', async () => {
  const items = await fetchAutoRecall({
    memoryUrl: 'http://mem', scope: 's', query: 'q',
    fetchImpl: async () => { throw new Error('down'); },
  });
  assert.deepEqual(items, []);
});

test('auto fact context injects only for target chat', async () => {
  const handlers = {};
  const calls = [];
  apply({
    systemPrompt: { section: () => {} },
    on: (name, cb) => { handlers[name] = cb; },
  }, {
    targetSessionId: 'target', scope: 'gui:whale',
    env: { WHALE_PREFS_BLOCK: '规则A' },
    fetchImpl: async (url, opts) => {
      calls.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ items: [{ text: '甲喜欢羽毛球', ts: 1794123909306, session: 'gui:whale', confidence: 0.5, sourceStatus: 'legacy-missing' }] }) };
    },
  });
  const agent = { session: { id: 'target', deriveMessages: () => [{ role: 'user', content: '[私聊 微信 wxid_x] 2026-11-17 19:31:07 Astronaut.：甲喜欢什么' }] } };
  const other = { session: { id: 'other', deriveMessages: () => [{ role: 'user', content: '甲喜欢什么' }] } };
  const next = async () => ({ sections: [], contexts: [] });
  const hit = await handlers['system-prompt/assemble']({}, { agent }, next);
  assert.equal(calls[0].scope, 'gui:whale');
  assert.equal(calls[0].isMaster, true);
  assert.equal(calls[0].context.sender, 'Astronaut.');
  assert.equal(calls[0].context.chatType, 'private');
  assert.ok(hit.contexts.some((x) => x.name === 'whale:auto-facts' && /羽毛球/.test(x.text)));
  const block = hit.contexts.find((x) => x.name === 'whale:auto-facts').text;
  assert.match(block, /主会话/);
  assert.match(block, /来源缺失/);
  const miss = await handlers['system-prompt/assemble']({}, { agent: other }, next);
  assert.ok(!miss.contexts.some((x) => x.name === 'whale:auto-facts'));
});

test('auto recall uses this cycle, survives a control marker and handles a resumed GUI agent', async t => {
  const { writePromptContext, appendPromptContext } = await import('../../platform-adapter/lib/prompt-context-store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-turn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'prompt-context-ready'), '1');
  const events = {};
  const queries = [];
  const sid = 'resumed-test';
  const agent = { session: { id: sid, deriveMessages: () => [{ role: 'user', content: '上一轮' }] } };
  apply({ on: (event, fn) => { events[event] = fn; } }, {
    targetSessionId: sid, scope: 'gui:whale', promptContextDir: path.join(dir, 'prompt-context'),
    fetchImpl: async (_, opts) => {
      queries.push(JSON.parse(opts.body).query);
      return { ok: true, json: async () => ({ items: [] }) };
    },
  });
  const run = () => events['system-prompt/assemble']({}, { agent }, async () => ({ contexts: [] }));
  const claim = content => events['agent/inbox/claimed']({ agent, message: { role: 'user', content } });
  claim('GUI当前消息');
  await run();
  writePromptContext(dir, sid, '对话来源', { recallQuery: '我才大一欸' });
  appendPromptContext(dir, sid, '控制标志');
  claim('群聊背景\n上一条');
  const out = await run();
  assert.match(out.contexts[0].text, /对话来源[\s\S]*控制标志/);
  claim('嗯嗯');
  await run();
  assert.deepEqual(queries, ['GUI当前消息', '我才大一欸']);
});
