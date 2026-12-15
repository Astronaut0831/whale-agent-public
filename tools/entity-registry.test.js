'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildRegistry } = require('./entity-registry');

test('entity registry counts active subject/entity only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-entity-'));
  try {
    const file = path.join(dir, 'memories.json');
    fs.writeFileSync(file, JSON.stringify({ sessions: { 'gui:whale': { items: [
      { id: 'f1', state: 'active', subjectId: 'owner', about: 'preference' },
      { id: 'f2', state: 'active', subjectId: 'owner', about: 'preference' },
      { id: 'f3', state: 'deleted', subjectId: 'whale', about: 'other' },
    ] } } }), 'utf8');
    const r = buildRegistry({ memoriesFile: file });
    assert.equal(r.active, 2);
    assert.deepEqual(r.entities[0], { name: 'owner', count: 2 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
