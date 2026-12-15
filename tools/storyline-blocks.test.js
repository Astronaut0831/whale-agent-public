'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { monthOf, groupByMonth, refsOf, validateBlock } = require('./storyline-blocks');

test('storyline block groups by month and validates citations', () => {
  assert.equal(monthOf(Date.UTC(2026, 11, 1)), '2026-12');
  const groups = groupByMonth([
    { at: Date.UTC(2026, 11, 1), ref: 'fact:f1', text: 'a' },
    { at: Date.UTC(2026, 11, 2), ref: 'fact:f2', text: 'b' },
    { at: Date.UTC(2026, 10, 2), ref: 'fact:f3', text: 'c' },
  ]);
  assert.equal(groups.length, 2);
  const allowed = new Map([['E1', 'fact:f1'], ['E2', 'fact:f2']]);
  assert.deepEqual(refsOf('结论 [fact:f1] 和 [fact:bad]'), ['fact:f1', 'fact:bad']);
  const ok = validateBlock('结论 [E1]', allowed);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.citations, ['fact:f1']);
  const bad = validateBlock('结论 [E9]', allowed);
  assert.equal(bad.valid, false);
  assert.deepEqual(bad.invalidCitations, ['E9']);
});
