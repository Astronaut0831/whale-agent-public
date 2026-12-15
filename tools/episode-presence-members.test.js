'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('./episode-presence-members');

test('presence members are hashed and never contain raw wxid', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-presence-members-'));
  const episodes = path.join(dir, 'episodes.jsonl');
  const history = path.join(dir, 'history.jsonl');
  fs.writeFileSync(episodes, JSON.stringify({ id: 'e1', scope: 'wechat:g:g1', ts: 1000 }) + '\n', 'utf8');
  fs.writeFileSync(history, [
    JSON.stringify({ chatId: 'g1', uid: 'wxid_secret_a', ts: 900, msgId: 'm1' }),
    JSON.stringify({ chatId: 'g1', uid: 'wxid_secret_b', ts: 1100, msgId: 'm2' }),
    JSON.stringify({ chatId: 'g1', uid: 'bot', ts: 1000, msgId: 'm3' }),
  ].join('\n') + '\n', 'utf8');
  try {
    const r = build({ dataDir: dir, episodesFile: episodes, historyFile: history });
    assert.equal(r.rows.length, 1);
    assert.equal(r.rows[0].memberCount, 2);
    assert.equal(r.rows[0].senderMapped, false);
    assert.doesNotMatch(JSON.stringify(r.rows), /wxid_secret/);
    assert.match(r.rows[0].memberKeys[0], /^[0-9a-f]{16}$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
