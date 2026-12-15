'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');
const writer = require('./contract-writer');

test('addMany dual-writes experience and claim when enabled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-dual-'));
  try {
    memories.setDataDir(dir);
    writer.setEnabled(true);
    await memories.addMany('qq:g:1', ['主人喜欢蓝色'], { source: 'manual', audiences: ['scope'] });
    const rows = fs.readFileSync(path.join(dir, 'memory-contract-events.jsonl'), 'utf8').trim().split(/\n/).map(JSON.parse);
    assert.equal(rows.some((x) => x.type === 'experience'), true);
    assert.equal(rows.some((x) => x.type === 'claim'), true);
    const claim = rows.find((x) => x.type === 'claim');
    assert.ok(['active', 'shadow'].includes(claim.status));
    assert.ok(Array.isArray(claim.validationIssues));
    const claims = fs.readFileSync(path.join(dir, 'memory-claims.jsonl'), 'utf8').trim().split(/\n/).map(JSON.parse);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].id, claim.id);
  } finally {
    writer.setEnabled(false);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
