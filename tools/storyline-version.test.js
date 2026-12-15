'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createVersion, approve, rollback, list } = require('./storyline-version');

test('storyline versions can be approved and rolled back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-storyline-ver-'));
  const blocks = path.join(dir, 'blocks.json');
  const file = path.join(dir, 'versions.json');
  fs.writeFileSync(blocks, JSON.stringify({ blocks: [
    { month: '2026-11', valid: true, text: 'A', citations: ['e1'] },
    { month: '2026-12', valid: false, text: 'bad' },
  ] }), 'utf8');
  try {
    const v1 = createVersion({ file, blocksFile: blocks });
    assert.equal(v1.version, 'v1');
    assert.equal(v1.blockCount, 1);
    assert.equal(approve({ file, version: 'v1' }).current, 'v1');
    assert.equal(list({ file }).versions[0].status, 'approved');
    assert.equal(rollback({ file, version: 'v1' }).current, 'v1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
