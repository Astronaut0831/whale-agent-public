import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sweepMediaTemp } from '../plugins/platform-adapter/lib/media-cache.js';

test('media cache sweep enforces size cap by oldest mtime', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const dir = path.join(root, 'chat');
    fs.mkdirSync(dir, { recursive: true });
    const oldFile = path.join(dir, 'old.bin');
    const newFile = path.join(dir, 'new.bin');
    fs.writeFileSync(oldFile, Buffer.alloc(80));
    fs.writeFileSync(newFile, Buffer.alloc(80));
    const old = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(oldFile, old, old);
    sweepMediaTemp(root, { maxBytes: 100 });
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(newFile), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('media cache sweep removes files older than 48h', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const file = path.join(root, 'chat', 'old.bin');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x');
    const old = new Date(Date.now() - 49 * 3600 * 1000);
    fs.utimesSync(file, old, old);
    sweepMediaTemp(root, { maxBytes: 1024 * 1024 });
    assert.equal(fs.existsSync(file), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
