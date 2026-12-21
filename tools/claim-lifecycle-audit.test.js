'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { audit } = require('./claim-lifecycle-audit');
const { hashOf } = require('../src/tombstones');

test('audit scopes traces, masks details and never repairs malformed input', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claim-audit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const scope = 'secret-scope';
  const id = 'secret-id';
  write('memories.json', { sessions: {} });
  write('memory-claims.jsonl', { id: 'clm_' + id, originScope: scope, value: 'secret-text',
    status: 'active', extractorVersion: 'v0-shadow', evidence: [{ episodeId: id }] });
  write('fact-ledger.jsonl', { scope, factId: id, op: 'purge' });
  write('memory-episodes.jsonl', { scope: 'other', id });
  write('tombstones.json', { items: [{ s: 'other', h: hashOf('secret-text') }] });
  fs.mkdirSync(path.join(dir, 'backups'));
  const snapshot = state => ({ kind: 'whale-girl-memory',
    files: { memories: { sessions: { [scope]: { items: [{ id, state }] } } } } });
  write('backups/memory-1.json', snapshot('deleted'));
  assert.equal(audit(dir).maxEligiblePerSnapshot, 0);
  write('backups/memory-2.json', snapshot('active'));
  const report = audit(dir, true);
  assert.equal(report.maxEligiblePerSnapshot, 1);
  assert.equal(report.diff[0].eligibleAfterRestore, true);
  assert.equal(report.diff[0].episode, 'unresolved');
  assert.equal(report.diff[0].deleteTrace, true);
  assert.equal(report.diff[0].tombstone, false);
  assert.ok(report.missing.includes('memory-contract-events.jsonl'));
  assert.doesNotMatch(JSON.stringify(report), /secret/);
  write('tombstones.json', { items: [{ s: scope, h: hashOf('secret-text') }] });
  assert.equal(audit(dir).counts.tombstone.true, 1);
  const file = path.join(dir, 'memories.json');
  fs.writeFileSync(file, 'secret');
  assert.throws(() => audit(dir), /Unreadable input/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'secret');
});
