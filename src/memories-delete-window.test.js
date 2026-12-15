'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-delete-'));
}

test('soft delete sets a 7-day purge window and restore clears it', async () => {
  const dir = tmpDir();
  try {
    memories.setDataDir(dir);
    await memories.addMany('gui:whale', ['主人喜欢蓝色'], { source: 'manual' });
    const item = memories.listFacts('gui:whale').find((x) => x.text === '主人喜欢蓝色');
    const removed = memories.removeAt('gui:whale', item.id);
    assert.equal(removed.state, 'deleted');
    assert.ok(removed.purgeAt > removed.deletedAt);
    assert.equal(removed.purgeAt - removed.deletedAt, memories.DELETE_WINDOW_MS);
    const restored = memories.restore('gui:whale', item.id);
    assert.equal(restored.state, 'active');
    assert.equal(restored.purgeAt, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('expired delete scrubs text and cannot restore', async () => {
  const dir = tmpDir();
  try {
    memories.setDataDir(dir);
    await memories.addMany('gui:whale', ['主人喜欢深蓝色'], { source: 'manual' });
    const item = memories.listFacts('gui:whale').find((x) => x.text === '主人喜欢深蓝色');
    memories.removeAt('gui:whale', item.id);
    const n = memories.purgeExpiredDeletes({ now: Date.now() + memories.DELETE_WINDOW_MS + 1000 });
    assert.equal(n, 1);
    const purged = memories.detail('gui:whale', item.id);
    assert.equal(purged.text, '');
    assert.equal(purged.redactedText, true);
    assert.equal(purged.vector, null);
    assert.equal(memories.restore('gui:whale', item.id), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
