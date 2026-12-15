'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fuse } = require('./hybrid-recall');

test('hybrid fusion keeps fact hits and adds claim-only hits', () => {
  const fact = [{ text: 'fact-a' }, { text: 'fact-b' }];
  const claim = [{ text: 'claim-c' }, { text: 'claim-d' }];
  const out = fuse(fact, claim, { limit: 3 });
  assert.equal(out[0].text, 'fact-a');
  assert.equal(out.length, 3);
  assert.ok(out.some((x) => x.text === 'claim-c'));
});

test('hybrid fusion dedupes same text', () => {
  const out = fuse([{ text: 'same' }], [{ text: 'same' }], { limit: 4 });
  assert.equal(out.length, 1);
  assert.equal(out[0].text, 'same');
});
