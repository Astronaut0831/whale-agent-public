import test from 'node:test';
import assert from 'node:assert/strict';
import { hidden, PROMISE_RE, DONE_RE } from '../lib/working-memory-client.js';

test('working memory notes promises and injects open items', async () => {
  const calls = [];
  const memoryFetch = async (path, body) => {
    calls.push({ path, body });
    if (path === '/working/list') return { items: [{ id: 'w1', text: '提醒睡觉' }] };
    return { ok: true };
  };
  const block = await hidden(memoryFetch, 'gui:whale', '明天提醒我睡觉', true);
  assert.equal(calls.some((x) => x.path === '/working/note'), true);
  assert.equal(block.length, 1);
  assert.match(block[0], /提醒睡觉/);
  assert.equal(PROMISE_RE.test('今天天气'), false);
});

test('working memory closes old-session items on new session', async () => {
  const calls = [];
  const memoryFetch = async (path, body) => {
    calls.push({ path, body });
    if (path === '/working/list') return { items: [{ id: 'old', sessionId: 's-old', text: '旧承诺' }, { id: 'cur', sessionId: 's-new', text: '新承诺' }] };
    return { ok: true };
  };
  const block = await hidden(memoryFetch, 'gui:whale', '在吗', true, { sessionId: 's-new', newSession: true });
  assert.equal(calls.some((x) => x.path === '/working/close' && x.body.id === 'old' && x.body.status === 'stale'), true);
  assert.match(block[0], /新承诺/);
  assert.doesNotMatch(block[0], /旧承诺/);
});

test('tainted turn does not write or inject working memory', async () => {
  const calls = [];
  const memoryFetch = async (path, body) => { calls.push({ path, body }); return { items: [{ id: 'w1', text: '旧承诺' }] }; };
  const block = await hidden(memoryFetch, 'gui:whale', '明天提醒我睡觉', true, { sessionId: 's1', tainted: true });
  assert.deepEqual(block, []);
  assert.equal(calls.length, 0);
});

test('working memory closes open items when owner is done', async () => {
  const calls = [];
  const memoryFetch = async (path, body) => {
    calls.push({ path, body });
    if (path === '/working/list') return { items: [{ id: 'w1', text: '提醒睡觉' }] };
    return { ok: true };
  };
  const block = await hidden(memoryFetch, 'gui:whale', '好了，不用了', true);
  assert.equal(calls.some((x) => x.path === '/working/close' && x.body.id === 'w1'), true);
  assert.deepEqual(block, []);
  assert.equal(DONE_RE.test('今天天气'), false);
});
