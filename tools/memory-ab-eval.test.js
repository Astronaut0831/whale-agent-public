'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hit } = require('./memory-ab-eval');

test('memory A/B hit matches expected needles', () => {
  assert.equal(hit([{ text: 'KFC 121' }], ['121']), true);
  assert.equal(hit([{ text: '火锅' }], ['KFC']), false);
});
