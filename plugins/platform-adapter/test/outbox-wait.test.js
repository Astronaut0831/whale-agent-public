import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setOutboxFile, enqueue, takeOrWait } from '../lib/outbox.js';

test('takeOrWait returns as soon as an item is enqueued', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-outbox-wait-'));
  setOutboxFile(path.join(dir, 'outbox.json'));
  try {
    const waiting = takeOrWait(10, 'wechat', 2000);
    setTimeout(() => enqueue({ platform: 'wechat', chatId: 'g1', text: 'hello' }), 60);
    const items = await waiting;
    assert.equal(items.length, 1);
    assert.equal(items[0].text, 'hello');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('takeOrWait times out with an empty list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-outbox-timeout-'));
  setOutboxFile(path.join(dir, 'outbox.json'));
  try {
    const started = Date.now();
    const items = await takeOrWait(10, 'wechat', 120);
    assert.deepEqual(items, []);
    assert.ok(Date.now() - started >= 80);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
