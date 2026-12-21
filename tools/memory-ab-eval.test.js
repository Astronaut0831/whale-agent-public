'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hit, offlineClaim } = require('./memory-ab-eval');

test('memory A/B hit matches expected needles', () => {
  assert.equal(hit([{ text: 'KFC 121' }], ['121']), true);
  assert.equal(hit([{ text: '火锅' }], ['KFC']), false);
});

test('offline Claim metrics count missed and negative queries without revealing contents', () => {
  const scope = 'qq:g:test';
  const query = '蓝色';
  const result = offlineClaim([
    { scope, query, expectAny: ['蓝色'], forbiddenAny: ['黄色'] },
    { scope, query, expectAny: ['黄色'] },
    { scope, query, expectNone: true, forbiddenAny: ['蓝色'] },
    { scope, query, asOf: 10, expectAny: ['旧事实'] },
  ], { [scope]: { items: [{ id: 'a', state: 'active' }] } }, [
    { id: 'clm_a', status: 'active', originScope: scope, value: '蓝色', extractorVersion: 'v0-shadow' },
  ]);
  assert.deepEqual(result, { cases: 4, positives: 2, hitAt3: 1, negatives: 1, falseReturns: 1,
    forbiddenCases: 2, forbiddenHits: 1, skipped: 1 });
});
