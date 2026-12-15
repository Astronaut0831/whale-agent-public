import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWindows, inWindows, careDue, pickTemplate } from './care.js';
test('care logic works outside legacy src', () => {
  const w=parseWindows('00:00-24:00'); assert.ok(Array.isArray(w)); assert.equal(typeof inWindows(Date.now(),w),'boolean'); assert.equal(typeof pickTemplate(),'string');
  assert.equal(typeof careDue({}, {}),'object');
});

test('autonomy ignores minimum interval', () => {
  const now = Date.now();
  const r = careDue({ care: { enabled: true, autonomy: true, windows: ['00:00-24:00'], everyMinutes: 600, maxPerDay: 0 } }, { lastSentTs: now - 60 * 1000, sentToday: 10, now });
  assert.equal(r.due, true);
  assert.equal(r.gapMinutes, 0);
});
