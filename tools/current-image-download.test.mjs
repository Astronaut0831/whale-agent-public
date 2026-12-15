import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveOriginalImage } from '../plugins/platform-adapter/lib/current-image-download.js';

test('current image download copies original bytes into data/downloads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-dl-'));
  try {
    const src = path.join(dir, 'src.png');
    fs.writeFileSync(src, 'original-bytes');
    const dest = saveOriginalImage(src, { dataDir: dir });
    assert.match(dest, /downloads[\\/].+_[\da-f]{16}\.png$/);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'original-bytes');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('current image download rejects a missing source', () => {
  assert.throws(() => saveOriginalImage('does-not-exist.jpg', { dataDir: os.tmpdir() }), /no current image/);
});
