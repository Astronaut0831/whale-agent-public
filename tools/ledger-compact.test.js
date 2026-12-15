'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plan, apply } = require('./ledger-compact');

test('ledger compact keeps latest per fact and archives old rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-ledger-compact-'));
  const file = path.join(dir, 'ledger.jsonl');
  fs.writeFileSync(file, [
    JSON.stringify({ factId: 'f1', ts: 1, op: 'add' }),
    JSON.stringify({ factId: 'f1', ts: 2, op: 'correct' }),
    JSON.stringify({ factId: 'f2', ts: 3, op: 'add' }),
  ].join('\n') + '\n', 'utf8');
  try {
    assert.equal(plan(file).archive.length, 1);
    const r = apply(file, { backupDir: path.join(dir, 'bak') });
    assert.equal(r.applied, true);
    assert.equal(r.rowsAfter, 2);
    const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
    assert.deepEqual(rows.map((x) => x.ts), [2, 3]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
