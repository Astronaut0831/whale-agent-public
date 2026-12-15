'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { aggregate } = require('./memory-contract-check');

function fixture(items, episode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-contract-'));
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: { 'qq:g:1': { items } } }), 'utf8');
  if (episode) fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify(episode) + '\n', 'utf8');
  return dir;
}

test('unified contract passes valid objects', () => {
  const dir = fixture([
    { id: 'f1', text: 'ok', state: 'active', episodeId: 'e1' },
  ], { id: 'e1', scope: 'qq:g:1', ts: 1, user: 'u', assistant: '' });
  try {
    const out = aggregate({ dataDir: dir });
    assert.equal(out.ok, true);
    assert.equal(out.fact.active, 1);
    assert.equal(out.experience.total, 1);
    assert.equal(out.provenance.withEpisode, 1);
    assert.equal(out.issues.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unified contract reports invalid fact and duplicate episode', () => {
  const dir = fixture([
    { id: '', text: '', state: 'active' },
  ], { id: 'e1', scope: '', ts: 0, user: '', assistant: '' });
  try {
    const out = aggregate({ dataDir: dir });
    assert.equal(out.ok, false);
    assert.ok(out.fact.invalid > 0);
    assert.ok(out.experience.invalid > 0);
    assert.ok(out.issues.some((x) => x.object === 'fact'));
    assert.ok(out.issues.some((x) => x.object === 'experience'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
