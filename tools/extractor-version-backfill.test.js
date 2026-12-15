'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plan, apply, LABEL } = require('./extractor-version-backfill');

test('extractor backfill only fills missing metadata', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-extractor-'));
  try {
    const file = path.join(dir, 'memories.json');
    fs.writeFileSync(file, JSON.stringify({ sessions: { 'gui:whale': { items: [
      { id: 'f1', text: 'a' }, { id: 'f2', text: 'b', extractorVersion: 'memories-v1' },
    ] } } }), 'utf8');
    const before = plan({ memoriesFile: file });
    assert.equal(before.missing, 1);
    const r = apply({ memoriesFile: file, backupDir: path.join(dir, 'bak') });
    assert.equal(r.changed, 1);
    const after = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(after.sessions['gui:whale'].items[0].extractorVersion, LABEL);
    assert.equal(after.sessions['gui:whale'].items[1].extractorVersion, 'memories-v1');
    assert.equal(after.sessions['gui:whale'].items[0].text, 'a');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
