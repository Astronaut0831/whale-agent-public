'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, apply } = require('./memory-rebuild-belief');

test('belief rebuild requires claim coverage and preserves all items', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-rebuild-'));
  try {
    const memories = path.join(dir, 'memories.json');
    const claims = path.join(dir, 'memory-claims.jsonl');
    fs.writeFileSync(memories, JSON.stringify({ sessions: { 'gui:whale': { items: [
      { id: 'f1', state: 'active', text: 'a2' }, { id: 'f2', state: 'deleted', text: 'b' },
    ] } } }), 'utf8');
    fs.writeFileSync(claims, [
      JSON.stringify({ id: 'clm_f1', value: 'a', recordedAt: 100 }),
      JSON.stringify({ id: 'clm_f1_v200', factId: 'f1', value: 'a2', recordedAt: 200 }),
    ].join('\n') + '\n', 'utf8');
    const dry = build({ memoriesFile: memories, claimsFile: claims });
    assert.equal(dry.manifest.active, 1);
    assert.equal(dry.manifest.covered, 1);
    assert.equal(dry.manifest.canApply, true);
    const r = apply({ memoriesFile: memories, claimsFile: claims, backupDir: path.join(dir, 'bak') });
    assert.equal(r.applied, true);
    const after = JSON.parse(fs.readFileSync(memories, 'utf8'));
    assert.equal(after.sessions['gui:whale'].items.length, 2);
    assert.equal(after.sessions['gui:whale'].items[1].state, 'deleted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
