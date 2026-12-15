'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkEpisode, audit } = require('./memory-experience-contract');

test('experience contract validates episode object', () => {
  assert.deepEqual(checkEpisode({ id: 'e1', scope: 'qq:g:1', ts: 1, user: 'u', assistant: '' }), []);
  assert.ok(checkEpisode({ id: '', scope: '', ts: 0, user: '', assistant: 'x' }).includes('missing_id'));
  assert.ok(checkEpisode({ id: 'e', scope: 's', ts: 1 }).includes('missing_user'));
  assert.ok(checkEpisode({ id: 'e', scope: 's', ts: 1, user: 'u', assistant: '', episodeOnly: 'yes' }).includes('bad_episode_only'));
});

test('experience audit counts valid, invalid and duplicate ids', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-exp-'));
  try {
    const file = path.join(dir, 'episodes.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({ id: 'e1', scope: 's', ts: 1, user: 'u', assistant: '' }),
      JSON.stringify({ id: 'e1', scope: 's', ts: 1, user: 'u', assistant: '' }),
      JSON.stringify({ id: 'e2', scope: '', ts: 1, user: 'u', assistant: '' }),
      '{bad',
    ].join('\n') + '\n', 'utf8');
    const out = audit(file);
    assert.equal(out.total, 4);
    assert.equal(out.valid, 2);
    assert.equal(out.invalid, 2);
    assert.equal(out.duplicate, 1);
    assert.equal(out.byIssue.missing_scope, 1);
    assert.equal(out.byIssue.bad_json, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
