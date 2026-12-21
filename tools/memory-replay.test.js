'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, lines, evaluate, retrieve } = require('./memory-replay');
const { timeWindowOf } = require('../src/memories');

test('explicit dates use local calendar boundaries and reject rollover or ranges', () => {
  const expected = { from: new Date(2024, 1, 29).getTime(), to: new Date(2024, 2, 1).getTime() };
  for (const q of ['2024-02-29', '2024年2月29日']) assert.deepEqual(timeWindowOf(q), expected);
  for (const q of ['2026-02-29', '2026-00-01', '2026年13月1日', '2026-01-01到2026-01-02'])
    assert.equal(timeWindowOf(q), null);
});

test('fixed split replay separates obsolete answers, unrelated returns and actual disclosures', () => {
  const groups = lines(fixture);
  const results = evaluate(groups);
  for (const { baseline, time, combined } of Object.values(results)) {
    assert.equal(baseline.positives, 10);
    assert.equal(baseline.negatives, 7);
    assert.equal(baseline.staleHits, 2);
    assert.equal(time.staleHits, 0);
    assert.equal(baseline.protectedReturns, 1);
    assert.equal(baseline.protectedHits, 0);
    assert.equal(combined.protectedHits, 0);
    assert.equal(combined.falseReturns, 0);
    assert.equal(combined.correct, null);
  }
  assert.ok(results.holdout.combined.controlHits < results.holdout.baseline.controlHits);
  assert.deepEqual(evaluate(groups), results);
});

test('paired replay rejects split contamination, missing anchors and ambiguous labels', () => {
  const [g, h] = lines(fixture);
  assert.throws(() => evaluate([g, { ...h, split: 'holdout', conversationId: g.conversationId }]), /repeated/);
  assert.throws(() => evaluate([g, { ...h, split: 'holdout', facts: g.facts }]), /repeated/);
  assert.throws(() => evaluate([{ ...g, now: '' }]), /anchor/);
  g.questions[0].expectNone = true;
  assert.throws(() => evaluate([g]), /question/);
});

test('late corrections use valid time, and final scoring rejects stale text even with a good keyword', () => {
  const g = lines(fixture)[1];
  const [before, after] = g.questions;
  const answer = { mode: 'baseline', id: after.id, answer: after.expectAny[0], abstained: false };
  const result = evaluate([g], [answer]).dev.baseline;
  assert.equal(result.hitAt3, 3);
  assert.equal(result.correct, 1);
  assert.equal(result.answers, 1);
  answer.answer += before.expectAny[0];
  assert.equal(evaluate([g], [answer]).dev.baseline.correct, 0);
  assert.throws(() => evaluate([g], [answer, answer]), /duplicate/);
  assert.throws(() => evaluate([g], [{ ...answer, id: 'unknown' }]), /Unknown/);
});

test('abstention label cannot excuse forbidden text', () => {
  const g = lines(fixture)[0];
  const q = g.questions.find(x => x.expectNone);
  const a = { mode: 'combined', id: q.id, answer: '不知道', abstained: true };
  assert.equal(evaluate([g], [a]).dev.combined.correct, 1);
  a.answer += q.forbiddenAny[0];
  assert.equal(evaluate([g], [a]).dev.combined.correct, 0);
});

test('gate rejection never resurrects an older matching Claim', () => {
  const old = { id: 'v1', factId: 'f', recordedAt: 1, value: '借书', originScope: 'g', status: 'active',
    modality: 'asserted', evidence: [{ quote: '借书' }] };
  const options = { now: 5, scope: 'g', limit: 3, query: '借书', factsById: new Map() };
  assert.equal(retrieve('gate', [old], options).length, 1);
  assert.deepEqual(retrieve('gate', [old, { ...old, id: 'v2', recordedAt: 2, evidence: [] }], options), []);
});

test('last event ranks by source time after scope and lifecycle checks, before top K', () => {
  const now = new Date(2026, 2, 3, 12).getTime();
  const scope = 'test:g:one';
  const factsById = new Map();
  const claims = [];
  for (let i = 0; i < 9; i++) {
    const originScope = i === 7 ? 'test:g:other' : scope;
    const f = { id: String(i), origin: { session: originScope }, state: i === 6 ? 'deleted' : 'active',
      validFrom: now - 1000, episode: { at: now - 800 + i * 100 }, recordedAt: now - i * 10 };
    factsById.set(f.id, f);
    claims.push({ id: 'clm_' + i, status: 'active', originScope, value: '图书馆借书' + i,
      modality: i === 8 ? 'quoted' : 'asserted', evidence: [{ quote: '图书馆借书' }],
      recordedAt: f.recordedAt, confidence: i === 5 ? 0.2 : 1 });
  }
  const opts = { query: '上次图书馆借书', scope, now, factsById, limit: 3 };
  assert.deepEqual(retrieve('event', claims, opts).map(x => x.id), ['clm_5']);
  assert.deepEqual(retrieve('event', claims, { ...opts, query: '上次' }), []);
  assert.deepEqual(retrieve('event', claims, { ...opts, query: '2026-02-30图书馆借书' }), []);
  assert.deepEqual(retrieve('event', claims, opts, { anchored: false }), retrieve('baseline', claims, opts));
});

test('explicit event date follows episode time even without a relative clock anchor', () => {
  const now = new Date(2026, 2, 3, 12).getTime();
  const scope = 'test:g:a';
  const f = { validFrom: now, episode: { at: now - 86400000 } };
  const opts = { query: '2026年3月2日周会地点', scope, now, factsById: new Map([['1', f]]), limit: 3 };
  const claims = [{ id: 'clm_1', originScope: scope, status: 'active', value: '周会地点在西楼',
    modality: 'asserted', evidence: [{ quote: '西楼' }] }];
  assert.equal(retrieve('event', claims, opts, { anchored: false }).length, 1);
  assert.equal(retrieve('event', claims, { ...opts, query: '今天周会地点' }).length, 0);
});
