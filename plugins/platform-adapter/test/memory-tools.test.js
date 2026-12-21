import test from 'node:test';
import assert from 'node:assert/strict';
import { registerMemoryTools } from '../lib/memory-tools.js';

test('注册记忆工具并带上 scope', async () => {
  const tools = [];
  const calls = [];
  const ctx = { tools: { register: (t) => tools.push(t) } };
  const ok = registerMemoryTools(ctx, {
    memoryUrl: 'http://mem',
    token: 't',
    scope: 'wechat:u:m1',
    isMaster: true,
    fetchImpl: async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ items: [{ text: '甲喜欢羽毛球' }] }) };
    },
  });
  assert.equal(ok, true);
  assert.deepEqual(tools.map((t) => t.name), ['send_sticker', 'media_remember_current', 'download_current_image', 'image_search', 'send_image', 'quote_message', 'qq_favorite_sticker', 'memory_recall', 'memory_add', 'identity_propose', 'memory_add_self', 'memory_correct', 'send_local_media', 'request_image']);
  for (const t of tools) {
    assert.equal(typeof t.output, 'object', `${t.name} must declare output`);
    assert.equal(typeof t.output.render, 'function', `${t.name} output.render`);
    assert.ok(t.output.schema && typeof t.output.schema === 'object', `${t.name} output.schema`);
  }

  const recall = tools.find((t) => t.name === 'memory_recall');
  const out = await recall.execute({ query: '甲喜欢什么' });
  assert.ok(JSON.stringify(out).includes('羽毛球'));
  assert.equal(calls[0].body.scope, 'wechat:u:m1');
  assert.equal(calls[0].body.isMaster, true);
});

test('memory_add_self writes to the global self scope', async () => {
  const tools = [];
  const calls = [];
  const ctx = { tools: { register: (t) => tools.push(t) } };
  registerMemoryTools(ctx, {
    memoryUrl: 'http://mem',
    scope: 'wechat:g:group1',
    fetchImpl: async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ added: 1 }) };
    },
  });
  const addSelf = tools.find((t) => t.name === 'memory_add_self');
  const out = await addSelf.execute({ text: '最近在看的书是《设计中的设计》', importance: 0.8 });
  assert.equal(out.ok, true);
  assert.equal(calls[0].url, 'http://mem/add');
  assert.equal(calls[0].body.scope, 'self:whale');
  assert.equal(calls[0].body.about, 'her');
  assert.equal(calls[0].body.text, '最近在看的书是《设计中的设计》');
});

test('memory_correct tells the model to discard the old value', async () => {
  const tools = [];
  const ctx = { tools: { register: (t) => tools.push(t) } };
  registerMemoryTools(ctx, {
    memoryUrl: 'http://mem',
    scope: 'wechat:u:m1',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ superseded: 2 }) }),
  });
  const correct = tools.find((t) => t.name === 'memory_correct');
  const out = await correct.execute({ old_hint: 'old', new_fact: 'new' });
  assert.equal(out.superseded, 2);
  assert.match(out.note, /Do not reuse/i);
});

test('strict recall binds caller scope and never falls back on missing decision support', async () => {
  const tools = [];
  const calls = [];
  let response = { action: 'clarify', reason: 'conflicting_evidence', items: [{ text: 'hidden' }] };
  registerMemoryTools({ tools: { register: tool => tools.push(tool) } }, {
    memoryUrl: 'http://mem', scope: 'gui:whale',
    fetchImpl: async (url, opts) => {
      calls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, json: async () => response };
    },
  });
  const recall = tools.find(t => t.name === 'memory_recall');
  const args = { intent: 'task', query: '寄件', asOf: 100, scope: 'foreign' };
  assert.deepEqual(await recall.execute(args), { action: 'clarify', reason: 'conflicting_evidence', items: [] });
  assert.deepEqual(calls[0], { url: 'http://mem/memory/decision',
    body: { scope: 'gui:whale', isMaster: false, query: '寄件', intent: 'task', asOf: 100 } });
  response = { items: [{ text: 'hidden' }] };
  await assert.rejects(recall.execute(args), /invalid memory decision/);
  assert.equal(calls.length, 2);
});
