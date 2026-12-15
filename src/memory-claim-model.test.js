'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateClaim, canBeActive } = require('./memory-claim-model');

const base = {
  id: 'clm_1', value: '主人喜欢蓝色', subjectId: 'person_master', audience: 'owner',
  originScope: 'gui:whale', polarity: 'positive', modality: 'asserted',
  sensitivity: 'normal', status: 'active', confidence: 0.8, recordedAt: 1,
  evidence: [{ quote: '主人说喜欢蓝色', episodeId: 'e1' }],
};

test('claim model accepts a fully evidenced active claim', () => {
  assert.deepEqual(validateClaim(base), []);
  assert.equal(canBeActive(base), true);
});

test('active claim without evidence is not activatable', () => {
  const issue = validateClaim({ ...base, evidence: [] });
  assert.ok(issue.includes('active_without_evidence'));
  assert.equal(canBeActive({ ...base, evidence: [] }), false);
});

test('claim model rejects bad polarity, confidence and evidence quote', () => {
  assert.ok(validateClaim({ ...base, polarity: 'maybe' }).includes('bad_polarity'));
  assert.ok(validateClaim({ ...base, confidence: 2 }).includes('bad_confidence'));
  assert.ok(validateClaim({ ...base, evidence: [{ quote: '' }] }).includes('evidence_without_quote'));
});
