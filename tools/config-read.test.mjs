import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readWhaleConfig, readMode } from '../plugins/platform-adapter/lib/config-read.js';

test('readWhaleConfig falls back to empty object and readMode normalizes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cfg-'));
  try {
    const cfg = path.join(dir, 'config.json');
    fs.writeFileSync(cfg, JSON.stringify({ mode: 'active' }), 'utf8');
    assert.deepEqual(readWhaleConfig(path.join(dir, 'missing.json')), {});
    assert.deepEqual(readWhaleConfig(cfg), { mode: 'active' });
    assert.equal(readMode(cfg), 'active');
    assert.equal(readMode(path.join(dir, 'missing.json')), 'off');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
