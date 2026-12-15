'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { apply } = require('./backfill-group-episodes');

test('backfill missingOnly skips already-covered episode ids', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-backfill-'));
  try {
    const history = path.join(dir, 'history.jsonl');
    const episodes = path.join(dir, 'episodes.jsonl');
    fs.writeFileSync(history, [
      { role: 'user', chatId: '744249866', uid: '2629634394', msgId: '1', ts: 1, text: 'a' },
      { role: 'user', chatId: '744249866', uid: '2629634394', msgId: '2', ts: 2, text: 'b' },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    fs.writeFileSync(episodes, JSON.stringify({ id: 'qq:group:744249866:1' }) + '\n', 'utf8');
    const posted = [];
    const fetchImpl = async (url, opts) => {
      posted.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ ok: true }) };
    };
    const out = await apply({
      file: history, episodesFile: episodes, memoryUrl: 'http://example.test', fetchImpl, missingOnly: true,
    });
    assert.equal(out.posted, 1);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].episodeId, 'qq:group:744249866:2');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
