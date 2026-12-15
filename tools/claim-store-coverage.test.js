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
