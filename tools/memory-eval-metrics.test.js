'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreRanks } = require('./memory-eval-metrics');

test('retrieval metrics rank first relevant item', () => {
  const r = scoreRanks(['无关', '命中', '其他'], ['命中'], 5);
  assert.equal(r.r1, 0);
  assert.equal(r.r3, 1);
  assert.equal(r.r5, 1);
  assert.equal(r.rr, 0.5);
  assert.ok(r.ndcg > 0 && r.ndcg < 1);
});
