'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { factIdOf, latestByFact, buildVersion } = require('./claim-versioning');

test('claim versioning selects latest by fact and preserves old row', () => {
  const base = {
    id: 'clm_f1', value: 'old', subjectId: 'owner', audience: 'owner',
    originScope: 'gui:whale', polarity: 'positive', modality: 'asserted',
    sensitivity: 'normal', status: 'active', confidence: 0.8, recordedAt: 100,
    evidence: [{ quote: 'old' }],
  };
  const next = buildVersion(base, { value: 'new', modality: 'quoted', conditions: ['如果'] }, 200);
  assert.equal(next.id, 'clm_f1_v200');
  assert.equal(next.factId, 'f1');
  assert.equal(next.modality, 'quoted');
  assert.deepEqual(next.conditions, ['如果']);
  const latest = latestByFact([base, next]);
  assert.equal(latest.length, 1);
  assert.equal(latest[0].value, 'new');
  assert.equal(factIdOf(base), 'f1');
});
