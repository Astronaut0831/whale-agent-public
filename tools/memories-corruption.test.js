'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories.js');

test('corrupt memories file is preserved instead of silently overwritten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-memories-'));
  try {
    memories.setDataDir(dir);
    fs.writeFileSync(path.join(dir, 'memories.json'), '{broken', 'utf8');
    const data = memories.load();
    assert.deepEqual(data, { sessions: {}, updatedAt: 0 });
    assert.equal(fs.existsSync(path.join(dir, 'memories.json')), false);
    const preserved = fs.readdirSync(dir).filter((x) => x.startsWith('memories.json.corrupt-'));
    assert.equal(preserved.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
