'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit, writeManifest } = require('./memory-canonical-audit');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-canonical-'));
  const file = path.join(dir, 'memories.json');
  fs.writeFileSync(file, JSON.stringify({
    sessions: {
      'gui:whale': { items: [
        { id: 'a', text: 'ok', state: 'active', sourceStatus: 'complete', episodeId: 'ep1' },
        { id: 'b', text: 'legacy', state: 'active', sourceStatus: 'legacy-missing' },
        { id: 'c', text: 'old', state: 'superseded', sourceStatus: 'complete', episodeId: 'ep2' },
        { id: 'd', text: '', state: 'active', sourceStatus: 'complete', episodeId: 'ep3' },
      ] },
    },
  }), 'utf8');
  return { dir, file };
}

test('canonical audit separates eligible facts from quarantine', () => {
  const { dir, file } = fixture();
  try {
    const out = audit(file);
    assert.equal(out.total, 4);
    assert.equal(out.canonical, 1);
    assert.equal(out.quarantine, 3);
    assert.equal(out.byReason.not_active, 1);
    assert.equal(out.byReason.legacy_missing, 1);
    assert.equal(out.byReason.no_episode, 1);
    assert.equal(out.byReason.empty_text, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('canonical manifest omits fact text', () => {
  const { dir, file } = fixture();
  try {
    const out = writeManifest(file, path.join(dir, 'manifest.json'));
    const data = JSON.parse(fs.readFileSync(out.outFile, 'utf8'));
    assert.equal(data.rows.length, 4);
    assert.equal(Object.prototype.hasOwnProperty.call(data.rows[0], 'text'), false);
    assert.equal(data.summary.canonical, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
