import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveInboundImage } from '../plugins/platform-adapter/lib/inbound-media.js';

test('inbound base64 image is written under the chat directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-inbound-'));
  try {
    const p = saveInboundImage({ mediaTempRoot: root, chatId: 'g@1', rawImage: Buffer.from('hello').toString('base64'), mime: 'image/png' });
    assert.match(p, /g@1[\\/].+\.png$/);
    assert.equal(fs.readFileSync(p, 'utf8'), 'hello');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('inbound file path is copied and reused by content identity', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-inbound-'));
  try {
    const src = path.join(root, 'src.jpg');
    fs.writeFileSync(src, 'abc');
    const a = saveInboundImage({ mediaTempRoot: root, chatId: 'u1', imagePath: src });
    const b = saveInboundImage({ mediaTempRoot: root, chatId: 'u1', imagePath: src });
    assert.equal(a, b);
    assert.equal(fs.readFileSync(a, 'utf8'), 'abc');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
