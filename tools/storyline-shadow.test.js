'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildContext } = require('./storyline-shadow');

test('storyline shadow strips aliases and skips invalid blocks', () => {
  const text = buildContext([
    { month: '2026-11', valid: true, text: '她安静。[E1]' },
    { month: '2026-12', valid: false, text: '坏块' },
  ]);
  assert.match(text, /2026-11：她安静。/);
  assert.doesNotMatch(text, /\[E1\]/);
  assert.doesNotMatch(text, /坏块/);
});
