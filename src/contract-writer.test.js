'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('./contract-writer');

test('dual-write is off by default and writes when enabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-contract-'));
  try {
    w.setDataDir(dir);
    w.setEnabled(false);
    w.recordFact({ scope: 'qq:g:1', item: { id: 'f1', text: '测试', audience: 'scope' } });
    assert.equal(fs.existsSync(path.join(dir, 'memory-contract-events.jsonl')), false);
    w.setEnabled(true);
    w.recordFact({ scope: 'qq:g:1', item: { id: 'f1', text: '测试', audience: 'scope', msgIds: ['m1'] } });
    const lines = fs.readFileSync(path.join(dir, 'memory-contract-events.jsonl'), 'utf8').trim().split(/\n/).map(JSON.parse);
    assert.equal(lines.length, 2);
    assert.equal(lines[0].type, 'experience');
    assert.equal(lines[1].type, 'claim');
    assert.equal(lines[1].experienceIds[0], 'exp_f1');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
