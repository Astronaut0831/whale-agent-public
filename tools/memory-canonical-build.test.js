'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('./memory-canonical-build');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cbuild-'));
  const source = path.join(dir, 'memories.json');
  fs.writeFileSync(source, JSON.stringify({
    sessions: {
      'gui:whale': { items: [
        { id: 'a', text: 'keep', state: 'active', sourceStatus: 'complete', episodeId: 'ep1' },
        { id: 'b', text: 'drop', state: 'active', sourceStatus: 'legacy-missing' },
      ] },
      'qq:g:1': { items: [
        { id: 'c', text: 'keep2', state: 'active', sourceStatus: 'partial', episodeId: 'ep2' },
      ] },
    },
  }), 'utf8');
  return { dir, source };
}

test('canonical build keeps canonical facts and writes excluded manifest', () => {
  const { dir, source } = fixture();
  const out = path.join(dir, 'out');
  try {
    const r = build({ sourceFile: source, outDir: out });
    assert.equal(r.counts.kept, 2);
    assert.equal(r.counts.dropped, 1);
    const proposed = JSON.parse(fs.readFileSync(r.proposedFile, 'utf8'));
    assert.equal(proposed.sessions['gui:whale'].items.length, 1);
    assert.equal(proposed.sessions['qq:g:1'].items[0].id, 'c');
    const excluded = JSON.parse(fs.readFileSync(r.excludedFile, 'utf8'));
    assert.equal(excluded.length, 1);
    assert.equal(excluded[0].id, 'b');
    assert.equal(Object.prototype.hasOwnProperty.call(excluded[0], 'text'), false);
    assert.match(r.manifestFile, /CANONICAL-BUILD-MANIFEST\.json$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('canonical build refuses to write into the live data directory', () => {
  const { dir, source } = fixture();
  assert.throws(() => build({ sourceFile: source, outDir: dir }), /refusing/);
});
