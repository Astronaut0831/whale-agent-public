'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recallClaims, recallClaimsScored } = require('./claim-recall');

const claims = [
  { id: 'clm_f1', value: '主人喜欢蓝色', status: 'active', originScope: 'gui:whale', audience: 'owner', evidence: [], confidence: 0.9, recordedAt: Date.now() },
  { id: 'clm_f2', value: '群里聊过火锅', status: 'shadow', originScope: 'qq:g:1', audience: 'scope', evidence: [] },
  { id: 'clm_f3', value: '群友喜欢蓝色', status: 'active', originScope: 'qq:g:1', audience: 'scope', evidence: [] },
];

test('claim recall only returns active claims in scope', () => {
  const r = recallClaims(claims, { scope: 'qq:g:1', query: '蓝色' });
  assert.deepEqual(r.map((x) => x.id), ['clm_f3']);
});

test('claim recall lets owner see owner claims only when master', () => {
  const r = recallClaims(claims, { scope: 'qq:g:1', query: '蓝色', isMaster: true });
  assert.deepEqual(r.map((x) => x.id), ['clm_f1', 'clm_f3']);
});

test('scored claim recall uses fact vector and metadata', () => {
  const factsById = new Map([
    ['f1', { id: 'f1', vector: [1, 0], importance: 1, salience: { score: 1 } }],
  ]);
  const qv = Float32Array.from([1, 0]);
  const r = recallClaimsScored(claims, { scope: 'gui:whale', query: '蓝色', qv, factsById, isMaster: true });
  assert.equal(r[0].id, 'clm_f1');
  assert.ok(r[0].score > 0);
});

test('scored claim recall can exclude modalities', () => {
  const c = [{ id: 'clm_f1', value: '如果周末下雨', modality: 'hypothetical', status: 'active', originScope: 'gui:whale', audience: 'owner', evidence: [] }];
  const r = recallClaimsScored(c, { scope: 'gui:whale', query: '周末', isMaster: true, excludeModalities: ['hypothetical'] });
  assert.deepEqual(r, []);
});

test('scored claim recall abstains on irrelevant claims', () => {
  const unrelated = [{ id: 'clm_x', value: '完全无关的句子', status: 'active', originScope: 'gui:whale', audience: 'owner', evidence: [], confidence: 1, recordedAt: Date.now() }];
  const factsById = new Map([['x', { id: 'x', vector: [0, 1], importance: 1 }]]);
  const r = recallClaimsScored(unrelated, { scope: 'gui:whale', query: '火星殖民计划', qv: Float32Array.from([1, 0]), factsById, isMaster: true });
  assert.deepEqual(r, []);
});

test('fact lifecycle vetoes derived claims before topK without resurrecting earlier versions', () => {
  const row = (id) => ({ ...claims[0], id: 'clm_' + id, extractorVersion: 'v0-shadow', recordedAt: 1 });
  const candidates = ['absent', 'deleted', 'old', 'wrong', 'redacted', 'versioned', 'ok'].map(row);
  candidates.push({ ...row('versioned'), factId: 'versioned', id: 'clm_versioned_v2', recordedAt: 2, status: 'retracted' });
  const factsById = new Map([
    ['deleted', { state: 'deleted' }], ['old', { state: 'superseded' }],
    ['wrong', { state: 'active', origin: { session: 'qq:g:other' } }],
    ['redacted', { redactedText: true }], ['versioned', { state: 'active' }], ['ok', { state: 'active' }],
  ]);
  for (const recall of [recallClaims, recallClaimsScored]) {
    const hit = recall(candidates, { scope: 'gui:whale', query: '蓝色', factsById, limit: 1 });
    assert.deepEqual(hit.map(x => x.id), ['clm_ok']);
  }
});
