'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit } = require('./memory-provenance-index');

test('reverse provenance groups active facts by episode', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-revprov-'));
  try {
    const file = path.join(dir, 'memories.json');
    fs.writeFileSync(file, JSON.stringify({
      sessions: {
        'qq:g:1': { items: [
          { id: 'a', text: 'a', state: 'active', episodeId: 'e1' },
          { id: 'b', text: 'b', state: 'active', episodeId: 'e1' },
          { id: 'c', text: 'c', state: 'active', episodeId: 'e2' },
          { id: 'd', text: 'd', state: 'active' },
          { id: 'e', text: 'e', state: 'deleted', episodeId: 'e3' },
        ] },
      },
    }), 'utf8');
    const out = audit({ memoriesFile: file });
    assert.equal(out.active, 4);
    assert.equal(out.withEpisode, 3);
    assert.equal(out.episodes, 2);
    assert.equal(out.singletonEpisodes, 1);
    assert.equal(out.multiFactEpisodes, 1);
    assert.equal(out.maxFactsPerEpisode, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
