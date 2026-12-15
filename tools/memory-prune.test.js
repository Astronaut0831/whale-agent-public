'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('./memory-prune');

test('prune tool dry-run does not delete and apply backs up first', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-prune-tool-'));
  try {
    const file = path.join(dir, 'memories.json');
    const old = Date.now() - 40 * 24 * 3600 * 1000;
    fs.writeFileSync(file, JSON.stringify({
      sessions: { 'qq:g:1': { items: [
        { id: 'keep', text: 'keep', state: 'active', validFrom: 1 },
        { id: 'old', text: 'old', state: 'superseded', stateAt: old, validFrom: 1, validTo: old },
      ] } },
    }), 'utf8');
    const dry = run({ dataDir: dir });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.candidates, 1);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).sessions['qq:g:1'].items.length, 2);

    const applied = run({ dataDir: dir, apply: true });
    assert.equal(applied.removed, 1);
    assert.ok(fs.existsSync(applied.backup));
    assert.ok(fs.existsSync(applied.archive));
    assert.match(fs.readFileSync(applied.archive, 'utf8'), /"id":"old"/);
    const after = JSON.parse(fs.readFileSync(file, 'utf8')).sessions['qq:g:1'].items;
    assert.deepEqual(after.map((x) => x.id), ['keep']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
