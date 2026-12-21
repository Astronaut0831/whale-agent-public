import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createSlangStore,
  buildSlangContext,
  slangVisible,
  normalizeSlangEntry,
  SLANG_STATUS,
} from '../../lib/slang-store.js';

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-slang-'));
  return { dir, store: createSlangStore({ dataDir: dir }) };
}

test('global entries are visible to both platforms; scoped entries only to matching platform/scope', () => {
  const global = normalizeSlangEntry({ platform: 'global', scope: 'global', content: '芜湖', meaning: '欢呼' });
  const qq = normalizeSlangEntry({ platform: 'qq', scope: 'group:111', content: '探头', meaning: '冒头' });
  assert.equal(slangVisible(global, { platform: 'wechat', scope: 'group:222' }), true);
  assert.equal(slangVisible(qq, { platform: 'wechat', scope: 'group:222' }), false);
  assert.equal(slangVisible(qq, { platform: 'qq', scope: 'group:111' }), true);
  assert.equal(slangVisible(qq, { platform: 'qq', scope: 'group:999' }), false);
});

test('candidate is stored but never injected; confirmed is injected once', () => {
  const { dir, store } = tempStore();
  try {
    store.upsert({ platform: 'global', scope: 'global', content: '好感度', meaning: '亲近程度', status: 'candidate' });
    assert.equal(store.context({ platform: 'wechat', scope: 'group:1' }), '');
    const confirmed = store.setStatus(store.list()[0].id, SLANG_STATUS.CONFIRMED);
    assert.equal(confirmed.status, 'confirmed');
    const text = store.context({ platform: 'wechat', scope: 'group:1' });
    assert.match(text, /好感度/);
    assert.match(text, /已审核/);
    assert.doesNotMatch(text, /candidate|sender|群聊原文/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('same word can coexist across platforms and scopes; same key increments count', () => {
  const { dir, store } = tempStore();
  try {
    store.upsert({ platform: 'qq', scope: 'group:111', content: '整活', meaning: '搞事', status: 'candidate' });
    store.upsert({ platform: 'wechat', scope: 'group:222', content: '整活', meaning: '搞事', status: 'candidate' });
    assert.equal(store.list().length, 2);
    store.upsert({ platform: 'qq', scope: 'group:111', content: '整活', meaning: '搞事', status: 'candidate' });
    const qq = store.list({ platform: 'qq' })[0];
    assert.equal(qq.count, 2);
    assert.equal(store.list({ platform: 'wechat' })[0].count, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reload persists entries and status', () => {
  const { dir, store } = tempStore();
  try {
    const { entry } = store.upsert({ platform: 'global', scope: 'global', content: '探頭', meaning: '冒头', status: 'candidate' });
    store.setStatus(entry.id, 'confirmed');
    const reloaded = createSlangStore({ dataDir: dir });
    assert.equal(reloaded.list()[0].status, 'confirmed');
    assert.match(reloaded.context({ platform: 'qq', scope: 'group:1' }), /探頭/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejected entries are excluded from context and update can edit content', () => {
  const { dir, store } = tempStore();
  try {
    const { entry } = store.upsert({ platform: 'global', scope: 'global', content: 'abc', meaning: 'x', status: 'candidate' });
    store.setStatus(entry.id, 'rejected');
    assert.equal(store.context({ platform: 'wechat', scope: 'group:1' }), '');
    const updated = store.update(entry.id, { content: 'abc2', status: 'confirmed' });
    assert.equal(updated.content, 'abc2');
    assert.match(store.context({ platform: 'wechat', scope: 'group:1' }), /abc2/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reviewed meanings survive extraction, collisions and invalid scopes are blocked', () => {
  const { dir, store } = tempStore();
  try {
    const e = store.upsert({ platform:'qq', scope:'group:123', content:'小鱼', meaning:'旧义', source:'manual', status:'confirmed' }).entry;
    store.upsert({ platform:'qq', scope:'group:123', content:'小鱼', meaning:'模型猜测', source:'ai', status:'candidate' });
    const item = store.list()[0];
    assert.equal(item.meaning, '旧义');
    assert.equal(item.count, 2);
    assert.throws(() => store.update(e.id, { scope:'oops' }));
    assert.throws(() => store.update(e.id, { updatedAt:'old', status:'rejected' }));
    assert.throws(() => store.update(e.id, { meaning:'' }));
    const second = store.upsert({ platform:'qq', scope:'group:456', content:'小鱼', meaning:'其他' }).entry;
    assert.throws(() => store.update(second.id, { scope:'group:123' }));
    assert.equal(store.list()[1].scope, 'group:456');
  } finally { fs.rmSync(dir, { recursive:true, force:true }); }
});
