'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const h = require('./ledger-health');

test('detects missing and mismatched ledger state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-ledger-'));
  try {
    fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: { s: { items: [{ id: 'f1', state: 'active' }, { id: 'f2', state: 'active' }] } } }));
    fs.writeFileSync(path.join(dir, 'fact-ledger.jsonl'), [
      JSON.stringify({ factId: 'f1', state: 'deleted' }),
      JSON.stringify({ factId: 'f3', state: 'active' }),
    ].join('\n') + '\n');
    const r = h.verifyLedger({ dataDir: dir });
    assert.equal(r.rows, 2);
    assert.equal(r.mismatch, 1);
    assert.equal(r.missing, 1);
    assert.equal(r.orphans, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
