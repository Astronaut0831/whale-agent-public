'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { limitJsonl } = require('./jsonl-limit.js');

test('limitJsonl keeps whole rows under the byte cap', () => {
  const rows = [{ a: 'x'.repeat(10) }, { a: 'y'.repeat(10) }, { a: 'z' }];
  const got = limitJsonl(rows, 20);
  assert.ok(Buffer.byteLength(got.text, 'utf8') <= 20);
  assert.ok(got.kept >= 1);
  assert.ok(got.kept < rows.length);
  assert.equal(got.total, 3);
});
