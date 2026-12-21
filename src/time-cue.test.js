'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { timeWindowOf } = require('./memories');

test('timeWindowOf recognizes relative days', () => {
  const now = new Date(2026, 11, 8, 12, 0, 0).getTime();
  const y = timeWindowOf('昨天', now);
  assert.equal(y.to - y.from, 86400000);
  assert.equal(new Date(y.to).getDate(), 8);
  const h = timeWindowOf('熬夜到几点', now);
  assert.deepEqual(h.hours, [0, 6]);
  assert.equal(timeWindowOf('她喜欢什么', now), null);
});

test('last week is the previous Monday-to-Monday interval across year boundaries', () => {
  for (const day of [1, 4]) {
    const now = new Date(2026, 0, day, 12).getTime();
    assert.deepEqual(timeWindowOf('上周', now), {
      from: new Date(2025, 11, 22).getTime(), to: new Date(2025, 11, 29).getTime(),
    });
  }
});
