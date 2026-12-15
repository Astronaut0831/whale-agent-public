'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PROMPTS } = require('./storyline-shadow-ab');

test('storyline A/B has fixed prompts', () => {
  assert.equal(PROMPTS.length, 6);
  assert.equal(PROMPTS.every((x) => typeof x === 'string' && x.length > 0), true);
});
