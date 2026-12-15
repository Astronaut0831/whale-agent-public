'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('./media-store');

test('copies a temp image into the owned media library', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const temp = path.join(dir, 'media-temp', 'g1');
    fs.mkdirSync(temp, { recursive: true });
    const src = path.join(temp, 'a.jpg');
    fs.writeFileSync(src, Buffer.from([1, 2, 3]));
    store.setDataDir(dir);
    const out = store.remember({ file: src, scope: 'qq:g:1', reason: 'sticker' });
    assert.match(out.id, /^media_/);
    assert.equal(fs.existsSync(out.path), true);
    assert.match(fs.readFileSync(path.join(dir, 'media-library', 'index.jsonl'), 'utf8'), /sticker/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sweeps only expired temp files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const temp = path.join(dir, 'media-temp', 'g1'); fs.mkdirSync(temp, { recursive: true });
    const old = path.join(temp, 'old.jpg'); fs.writeFileSync(old, 'x');
    const past = Date.now() - 72 * 3600 * 1000; fs.utimesSync(old, past / 1000, past / 1000);
    const fresh = path.join(temp, 'fresh.jpg'); fs.writeFileSync(fresh, 'y');
    store.setDataDir(dir);
    assert.equal(store.sweepTemp(), 1);
    assert.equal(fs.existsSync(old), false);
    assert.equal(fs.existsSync(fresh), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rejects a file outside media-temp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const outside = path.join(dir, 'outside.jpg');
    fs.writeFileSync(outside, 'x');
    fs.mkdirSync(path.join(dir, 'media-temp'), { recursive: true });
    store.setDataDir(dir);
    assert.throws(() => store.remember({ file: outside, scope: 'x' }), /outside media-temp/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
