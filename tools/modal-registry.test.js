'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('./modal-registry');

test('modal registry counts polarity/modality/sensitivity', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-modal-'));
  try {
    const file = path.join(dir, 'claims.jsonl');
    fs.writeFileSync(file, [
      { id: 'c1', polarity: 'positive', modality: 'asserted', sensitivity: 'normal' },
      { id: 'c2', polarity: 'negative', modality: 'quoted', sensitivity: 'private', conditions: ['if x'] },
    ].map((x) => JSON.stringify(x)).join('\n'), 'utf8');
    const r = build({ claimsFile: file });
    assert.equal(r.claims, 2);
    assert.equal(r.polarity.positive, 1);
    assert.equal(r.modality.quoted, 1);
    assert.equal(r.withConditions, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
