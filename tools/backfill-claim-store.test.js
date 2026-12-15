'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { plan, apply } = require('./backfill-claim-store');

test('claim store backfill dry-run and apply are additive', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-claim-backfill-'));
  try {
    fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: { 'gui:whale': { items: [
      { id: 'f1', text: '有证据', state: 'active', audience: 'owner', quote: '原文', episodeId: 'e1', ts: 1, recordedAt: 1, origin: { session: 'gui:whale' } },
      { id: 'f2', text: '没证据', state: 'active', audience: 'scope', ts: 1, recordedAt: 1, origin: { session: 'gui:whale' } },
    ] } } }), 'utf8');
    const p = plan({ dataDir: dir });
    assert.equal(p.claims, 2);
    assert.equal(fs.existsSync(path.join(dir, 'memory-claims.jsonl')), false);
    const a = apply({ dataDir: dir });
    assert.equal(a.added, 2);
    const rows = fs.readFileSync(path.join(dir, 'memory-claims.jsonl'), 'utf8').trim().split(/\n/).map(JSON.parse);
    assert.equal(rows.length, 2);
    assert.equal(rows.find((x) => x.id === 'clm_f2').status, 'shadow');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
