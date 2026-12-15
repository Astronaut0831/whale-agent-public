'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');

test('addMany suppresses corrected old text', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-correction-feedback-'));
  try {
    fs.writeFileSync(path.join(dir, 'memory-corrections.json'), JSON.stringify([
      { scope: 'gui:whale', oldText: 'OldName', text: 'NewName' },
    ]), 'utf8');
    memories.setDataDir(dir);
    const r = await memories.addMany('gui:whale', ['主人是OldName', '主人是NewName'], { source: 'manual' });
    assert.equal(r.added, 1);
    const rows = memories.listFacts('gui:whale').map((x) => x.text);
    assert.deepEqual(rows, ['主人是NewName']);
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
