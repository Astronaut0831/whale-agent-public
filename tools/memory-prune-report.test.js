'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit } = require('./memory-prune-report');

test('prune report counts expired superseded and deleted candidates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-prune-'));
  try {
    const file = path.join(dir, 'memories.json');
    const now = 100 * 24 * 3600 * 1000;
    fs.writeFileSync(file, JSON.stringify({
      sessions: { 'qq:g:1': { items: [
        { id: 'a', state: 'active' },
        { id: 'b', state: 'superseded', stateAt: now - 40 * 24 * 3600 * 1000 },
        { id: 'c', state: 'superseded', stateAt: now - 2 * 24 * 3600 * 1000 },
        { id: 'd', state: 'deleted', purgeAt: now - 1 },
        { id: 'e', state: 'deleted', purgeAt: now + 100000 },
      ] } },
    }), 'utf8');
    const out = audit(file, { now });
    assert.equal(out.active, 1);
    assert.equal(out.superseded, 2);
    assert.equal(out.deleted, 2);
    assert.equal(out.supersededExpired, 1);
    assert.equal(out.deletedExpired, 1);
    assert.equal(out.candidates, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
