'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hit } = require('./memory-model-ab');

test('model A/B hit checks expected substrings', () => {
  assert.equal(hit('KFC 121', ['121']), true);
  assert.equal(hit('不知道', ['KFC']), false);
});
