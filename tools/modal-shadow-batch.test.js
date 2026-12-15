'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBatch } = require('./modal-shadow-batch');

test('modal batch parses valid JSON array only', () => {
  const rows = parseBatch('[{"id":"c1","modality":"quoted","conditions":[]},{"id":"c2","modality":"bad"}]');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].claimId, 'c1');
  assert.equal(parseBatch('not json'), null);
});
