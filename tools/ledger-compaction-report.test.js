'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { report } = require('./ledger-compaction-report');

test('ledger compaction report counts older revisions without touching file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-ledger-'));
  try {
    const file = path.join(dir, 'ledger.jsonl');
    const lines = [
      { factId: 'a', ts: 1, state: 'active' },
      { factId: 'a', ts: 2, state: 'superseded' },
      { factId: 'b', ts: 1, state: 'active' },
      '{bad',
    ].map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') + '\n';
    fs.writeFileSync(file, lines, 'utf8');
    const before = fs.readFileSync(file, 'utf8');
    const out = report(file);
    assert.equal(out.rows, 4);
    assert.equal(out.invalid, 1);
    assert.equal(out.archiveRows, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
