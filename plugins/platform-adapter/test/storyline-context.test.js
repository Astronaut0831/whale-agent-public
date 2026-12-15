import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hidden, loadApproved } from '../lib/storyline-context.js';

test('storyline context only uses approved current version', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-storyline-ctx-'));
  const file = path.join(dir, 'versions.json');
  fs.writeFileSync(file, JSON.stringify({ current: 'v1', versions: [{ version: 'v1', status: 'approved', blocks: [{ month: '2026-11', text: '她安静。[E1]' }] }] }), 'utf8');
  try {
    assert.equal(loadApproved(file).version, 'v1');
    const block = await hidden({ file, enabled: true });
    assert.equal(block.length, 1);
    assert.match(block[0], /她安静/);
    assert.doesNotMatch(block[0], /\[E1\]/);
    assert.deepEqual(await hidden({ file, enabled: false }), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
