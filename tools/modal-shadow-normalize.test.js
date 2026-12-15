'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize } = require('./modal-shadow-normalize');

test('quoted shadow without quote marks downgrades to asserted', () => {
  const claims = new Map([
    ['c1', { id: 'c1', value: '她喜欢猫', evidence: [] }],
    ['c2', { id: 'c2', value: '她说“我喜欢猫”', evidence: [] }],
  ]);
  const r = normalize([
    { claimId: 'c1', modality: 'quoted' },
    { claimId: 'c2', modality: 'quoted' },
  ], claims);
  assert.equal(r.rows[0].modality, 'asserted');
  assert.equal(r.rows[0].originalModality, 'quoted');
  assert.equal(r.rows[1].modality, 'quoted');
  assert.equal(r.stats.downgraded, 1);
});
