'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('./memory-projection');

const exp = (scope, sensitivity = 'normal') => ({ scope, visibility: { sensitivity } });
const claim = (sourceType = 'self', value = '主人喜欢蓝色') => ({ sourceType, value, originScope: 'qq:g:1' });

test('same scope is fully visible', () => {
  const r = p.project({ experience: exp('qq:g:1'), claim: claim(), audience: 'group:1', currentScope: 'qq:g:1' });
  assert.equal(r.visible, true);
  assert.equal(r.disclosure, 'allow');
});

test('secret is denied even in the same scope', () => {
  const r = p.project({ experience: exp('qq:g:1', 'secret'), claim: claim(), audience: 'owner', currentScope: 'qq:g:1' });
  assert.equal(r.visible, false);
  assert.equal(r.disclosure, 'deny');
});

test('third party is denied', () => {
  const r = p.project({ experience: exp('qq:g:1', 'third_party'), claim: claim(), audience: 'owner' });
  assert.equal(r.visible, false);
  assert.equal(r.reason, 'hard-deny:third_party');
});

test('owner sees own claims only', () => {
  assert.equal(p.project({ experience: exp('gui:whale'), claim: claim('self'), audience: 'owner' }).visible, true);
  assert.equal(p.project({ experience: exp('qq:g:1'), claim: claim('third_party'), audience: 'owner' }).visible, false);
});

test('claim sensitivity can hard-deny even when experience is normal', () => {
  const r = p.project({ experience: exp('qq:g:1'), claim: { sourceType: 'self', value: '秘密', sensitivity: 'secret' }, audience: 'owner' });
  assert.equal(r.visible, false);
  assert.equal(r.reason, 'hard-deny:secret');
});

test('ordinary cross-scope is summary, not raw', () => {
  const r = p.project({ experience: exp('qq:g:1'), claim: claim('self'), audience: 'group:2', currentScope: 'qq:g:2' });
  assert.equal(r.visible, true);
  assert.equal(r.disclosure, 'summary_only');
  assert.deepEqual(r.redactions, ['raw_quote']);
});
