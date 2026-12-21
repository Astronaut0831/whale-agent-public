'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { report } = require('./claim-store-coverage');

test('claim coverage reports missing active fact claims', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-claim-cover-'));
  try {
    const mem = path.join(dir, 'memories.json');
    const claims = path.join(dir, 'claims.jsonl');
    fs.writeFileSync(mem, JSON.stringify({ sessions: { 'gui:whale': { items: [
      { id: 'f1', state: 'active' }, { id: 'f2', state: 'active' }, { id: 'f3', state: 'deleted' },
    ] } } }), 'utf8');
    fs.writeFileSync(claims, JSON.stringify({ id: 'clm_f1' }) + '\n', 'utf8');
    const out = report({ memoriesFile: mem, claimsFile: claims });
    assert.equal(out.active, 2);
    assert.equal(out.covered, 1);
    assert.equal(out.missing, 1);
    assert.equal(out.sample[0].id, 'f2');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('coverage separates shadow from active and reports the reverse direction', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-coverage-'));
  try {
    const memoriesFile = path.join(dir, 'memories.json');
    const claimsFile = path.join(dir, 'claims.jsonl');
    const facts = ['active', 'active', 'superseded', 'deleted'].map((state, i) => ({ id: 'f' + i, state }));
    const claims = Array.from({ length: 5 }, (_, i) => ({
      id: 'clm_f' + i, status: i === 1 ? 'shadow' : 'active', extractorVersion: 'v0-shadow',
    }));
    fs.writeFileSync(memoriesFile, JSON.stringify({ sessions: { demo: { items: facts } } }));
    fs.writeFileSync(claimsFile, claims.map(x => JSON.stringify(x)).join('\n'));
    const r = report({ memoriesFile, claimsFile });
    assert.deepEqual([r.covered, r.activeCovered, r.shadowCovered, r.activeClaims], [2, 1, 1, 4]);
    assert.deepEqual(r.blocked, { missingFact: 1, deleted: 1, inactive: 1, scopeMismatch: 0 });
    fs.appendFileSync(claimsFile, '\n{');
    assert.throws(() => report({ memoriesFile, claimsFile }), /invalid Claim JSON/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
