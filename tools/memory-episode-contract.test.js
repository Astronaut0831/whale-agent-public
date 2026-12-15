'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { check, audit } = require('./memory-episode-contract');

test('message-level group episode contract catches id/scope/assistant issues', () => {
  assert.deepEqual(check({ id: 'qq:group:g1:m1', scope: 'qq:g:g1', user: '甲：a', assistant: '', ts: 1 }), []);
  assert.ok(check({ id: 'qq:group:g1:m1', scope: 'qq:g:g2', user: 'a', assistant: 'x', ts: 0 }).includes('scope_mismatch'));
  assert.ok(check({ id: 'random', scope: 'qq:g:g1', user: 'a', assistant: '', ts: 1 }).includes('bad_id'));
  assert.ok(check({ id: 'qq:group:g1:m1', scope: 'qq:g:g1', user: 'a', assistant: '', ts: 1, episodeOnly: true }).includes('episode_only_not_skipped'));
});

test('episode contract audit reports valid and invalid rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-epcontract-'));
  try {
    const file = path.join(dir, 'episodes.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({ id: 'qq:group:g1:m1', scope: 'qq:g:g1', user: 'a', assistant: '', ts: 1 }),
      JSON.stringify({ id: 'qq:group:g1:m2', scope: 'qq:g:g2', user: 'a', assistant: '', ts: 1 }),
      JSON.stringify({ id: 'turn-only', scope: 'qq:g:g1', user: 'a', assistant: 'x', ts: 1 }),
    ].join('\n') + '\n', 'utf8');
    const out = audit(file);
    assert.equal(out.total, 2);
    assert.equal(out.valid, 1);
    assert.equal(out.invalid, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
