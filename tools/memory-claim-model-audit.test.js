'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit } = require('./memory-claim-model-audit');

function fixture(items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-claim-audit-'));
  fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: { 'gui:whale': { items } } }), 'utf8');
  return dir;
}

test('claim model audit counts facts eligible only with evidence', () => {
  const dir = fixture([
    { id: 'f1', text: '主人喜欢蓝色', state: 'active', audience: 'owner', quote: '喜欢蓝色', episodeId: 'e1', ts: 1, recordedAt: 1, origin: { session: 'gui:whale' } },
    { id: 'f2', text: '没有证据的事实', state: 'active', audience: 'scope', ts: 1, recordedAt: 1, origin: { session: 'gui:whale' } },
    { id: 'f3', text: '已作废', state: 'superseded', audience: 'scope' },
  ]);
  try {
    const out = audit(path.join(dir, 'memories.json'));
    assert.equal(out.active, 2);
    assert.equal(out.claims, 2);
    assert.equal(out.eligible, 1);
    assert.equal(out.ineligible, 1);
    assert.equal(out.byIssue.active_without_evidence, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
