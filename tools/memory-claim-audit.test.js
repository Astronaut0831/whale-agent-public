'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit } = require('./memory-claim-audit');

test('claim audit validates polarity/modality on active claims', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-claim-'));
  try {
    const file = path.join(dir, 'memories.json');
    fs.writeFileSync(file, JSON.stringify({
      sessions: { 'gui:whale': { items: [
        { id: 'a', text: 'a', state: 'active', polarity: 'positive', modality: 'asserted' },
        { id: 'b', text: 'b', state: 'active', polarity: 'weird', modality: 'asserted' },
        { id: 'c', text: 'c', state: 'active' },
        { id: 'd', text: 'd', state: 'deleted', polarity: 'bad' },
      ] } },
    }), 'utf8');
    const out = audit(file);
    assert.equal(out.active, 3);
    assert.equal(out.claims, 2);
    assert.equal(out.invalid, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
