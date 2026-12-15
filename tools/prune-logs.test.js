'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { rotateIfNeeded } = require('./prune-logs.js');

test('prune-logs rotates only oversized files and dry-run leaves them untouched', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-prune-'));
  try {
    const file = path.join(dir, 'shadow.jsonl');
    fs.writeFileSync(file, '12345', 'utf8');
    assert.equal(rotateIfNeeded(file, 3, { dryRun: true }).planned, true);
    assert.equal(fs.existsSync(file), true);
    assert.equal(rotateIfNeeded(file, 3, { dryRun: false }).rotated, true);
    assert.equal(fs.readFileSync(file, 'utf8'), '');
    assert.equal(fs.readFileSync(file + '.1', 'utf8'), '12345');
    assert.equal(rotateIfNeeded(file, 10, { dryRun: false }).reason, 'under-limit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
