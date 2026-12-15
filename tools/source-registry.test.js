'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { bucket } = require('./source-registry');

test('source confidence buckets', () => {
  assert.equal(bucket(0.4), '<0.5');
  assert.equal(bucket(0.6), '0.5-0.7');
  assert.equal(bucket(0.8), '0.7-0.9');
  assert.equal(bucket(0.95), '>=0.9');
  assert.equal(bucket(undefined), 'missing');
});
