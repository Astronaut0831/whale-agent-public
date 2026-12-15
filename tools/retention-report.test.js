'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { report, ensurePolicy, applyScratch } = require('./retention-report');

test('retention report counts old log files without deleting', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-retention-'));
  try {
    const old = new Date(Date.now() - 30 * 86400000);
    fs.writeFileSync(path.join(dir, 'old.log'), 'x');
    fs.utimesSync(path.join(dir, 'old.log'), old, old);
    const r = report({ dataDir: dir });
    assert.equal(r.groups.logs.oldFiles, 1);
    assert.equal(fs.existsSync(path.join(dir, 'old.log')), true);
    const p = ensurePolicy(dir);
    assert.equal(fs.existsSync(p), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('retention applyScratch only removes old scratch files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-retention-apply-'));
  try {
    fs.mkdirSync(path.join(dir, 'media-temp'));
    fs.writeFileSync(path.join(dir, 'media-temp', 'old.bin'), 'x');
    const old = new Date(Date.now() - 3 * 86400000);
    fs.utimesSync(path.join(dir, 'media-temp', 'old.bin'), old, old);
    fs.writeFileSync(path.join(dir, 'media-temp', 'new.bin'), 'y');
    const r = applyScratch({ dataDir: dir });
    assert.equal(r.removed, 1);
    assert.equal(fs.existsSync(path.join(dir, 'media-temp', 'old.bin')), false);
    assert.equal(fs.existsSync(path.join(dir, 'media-temp', 'new.bin')), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
