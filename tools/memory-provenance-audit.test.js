'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit } = require('./memory-provenance-audit');

test('provenance audit counts missing and dangling episode references', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-prov-'));
  try {
    const memories = path.join(dir, 'memories.json');
    const episodes = path.join(dir, 'episodes.jsonl');
    fs.writeFileSync(memories, JSON.stringify({
      sessions: {
        'qq:g:1': { items: [
          { id: 'a', text: 'ok', state: 'active', episodeId: 'e1', sourceStatus: 'complete' },
          { id: 'b', text: 'missing', state: 'active', sourceStatus: 'partial' },
          { id: 'c', text: 'dangling', state: 'active', episodeId: 'e9', sourceStatus: 'complete' },
          { id: 'd', text: 'old', state: 'superseded', episodeId: 'e1' },
        ] },
      },
    }), 'utf8');
    fs.writeFileSync(episodes, JSON.stringify({ id: 'e1' }) + '\n', 'utf8');
    const out = audit({ memoriesFile: memories, episodesFile: episodes });
    assert.equal(out.active, 3);
    assert.equal(out.withEpisode, 2);
    assert.equal(out.noEpisode, 1);
    assert.equal(out.dangling, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
