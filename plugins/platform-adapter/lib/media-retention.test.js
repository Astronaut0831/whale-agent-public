import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sweepGeneratedMedia } from './media-retention.js';

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-retention-')); }

test('generated media sweep removes old images/audio and keeps recent non-media files', () => {
  const root = tmp();
  try {
    const oldImg = path.join(root, 'old.png');
    const newImg = path.join(root, 'new.png');
    const oldJson = path.join(root, 'old.json');
    const oldAudio = path.join(root, 'old.flac');
    for (const [file, body] of [[oldImg, 'old'], [newImg, 'new'], [oldJson, '{}'], [oldAudio, 'audio']]) fs.writeFileSync(file, body);
    const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    for (const file of [oldImg, oldJson, oldAudio]) fs.utimesSync(file, old, old);
    const r = sweepGeneratedMedia({ roots: [root], keepDays: 7, now: Date.now() });
    assert.equal(r.removed, 2);
    assert.equal(fs.existsSync(oldImg), false);
    assert.equal(fs.existsSync(oldAudio), false);
    assert.equal(fs.existsSync(oldJson), true);
    assert.equal(fs.existsSync(newImg), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('generated media sweep enforces total-size cap by oldest mtime', () => {
  const root = tmp();
  try {
    const oldImg = path.join(root, 'old.png');
    const newImg = path.join(root, 'new.png');
    fs.writeFileSync(oldImg, Buffer.alloc(80));
    fs.writeFileSync(newImg, Buffer.alloc(80));
    const old = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(oldImg, old, old);
    const r = sweepGeneratedMedia({ roots: [root], keepDays: 7, maxBytes: 100, now: Date.now() });
    assert.equal(r.removed, 1);
    assert.equal(fs.existsSync(oldImg), false);
    assert.equal(fs.existsSync(newImg), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
