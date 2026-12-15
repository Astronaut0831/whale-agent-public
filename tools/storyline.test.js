'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('./storyline');

test('storyline merges self/narrative/selfnote/correction sources', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-storyline-'));
  try {
    fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: { 'self:whale': { items: [{ id: 'f1', state: 'active', text: 'self fact', ts: 20 }] } } }), 'utf8');
    fs.writeFileSync(path.join(dir, 'narrative.json'), JSON.stringify({ items: [{ at: 30, session: 'g', title: 'n' }] }), 'utf8');
    fs.writeFileSync(path.join(dir, 'selfnotes.json'), JSON.stringify({ items: [{ ts: 10, text: 'note' }] }), 'utf8');
    fs.writeFileSync(path.join(dir, 'memory-corrections.json'), JSON.stringify([{ ts: 40, scope: 'gui:whale', text: 'fix' }]), 'utf8');
    const r = build({ dataDir: dir });
    assert.equal(r.total, 4);
    assert.equal(r.counts.self, 1);
    assert.equal(r.recent[0].kind, 'correction');
    assert.equal(r.firstAt, 10);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
