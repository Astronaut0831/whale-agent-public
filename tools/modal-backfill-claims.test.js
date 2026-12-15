'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const claimStore = require('../src/claim-store');
const { plan, apply } = require('./modal-backfill-claims');
const { latestByFact, factIdOf } = require('../src/claim-versioning');

test('modal backfill appends new version and keeps old claim', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-modal-backfill-'));
  const oldDir = claimStore.file();
  try {
    const claims = path.join(dir, 'memory-claims.jsonl');
    const shadow = path.join(dir, 'modal-shadow.jsonl');
    const base = {
      id: 'clm_f1', value: '她喜欢猫', subjectId: 'whale', audience: 'owner',
      originScope: 'gui:whale', polarity: 'positive', modality: 'asserted',
      sensitivity: 'normal', status: 'active', confidence: 0.8, recordedAt: 100,
      evidence: [{ quote: '她喜欢猫' }],
    };
    fs.writeFileSync(claims, JSON.stringify(base) + '\n', 'utf8');
    fs.writeFileSync(shadow, JSON.stringify({ claimId: 'clm_f1', modality: 'quoted', conditions: ['如果'] }) + '\n', 'utf8');
    const p = plan({ claimsFile: claims, shadowFile: shadow });
    assert.equal(p.changes.length, 1);
    const r = apply({ claimsFile: claims, shadowFile: shadow, backupDir: path.join(dir, 'bak') });
    assert.equal(r.added, 1);
    const rows = fs.readFileSync(claims, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
    assert.equal(rows.length, 2);
    const latest = latestByFact(rows);
    assert.equal(latest.length, 1);
    assert.equal(latest[0].modality, 'quoted');
    assert.equal(factIdOf(latest[0]), 'f1');
  } finally {
    claimStore.setDataDir(path.dirname(oldDir));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
