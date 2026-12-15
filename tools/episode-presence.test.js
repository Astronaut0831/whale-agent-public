'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { summarize, index } = require('./episode-presence');

test('episode presence uses nearby non-bot senders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-episode-presence-'));
  try {
    const episodes = path.join(dir, 'episodes.jsonl');
    const history = path.join(dir, 'history.jsonl');
    fs.writeFileSync(episodes, JSON.stringify({ id: 'wechat:group:g1@chatroom:g1@chatroom:message:1', scope: 'wechat:g:g1@chatroom', ts: 1000 }) + '\n', 'utf8');
    fs.writeFileSync(history, [
      { chatId: 'g1@chatroom', uid: 'u1', ts: 1000, msgId: 'g1@chatroom:message:1' },
      { chatId: 'g1@chatroom', uid: 'u2', ts: 1200, msgId: 'g1@chatroom:message:2' },
      { chatId: 'g1@chatroom', uid: 'bot', ts: 1000, msgId: 'bot' },
    ].map((x) => JSON.stringify(x)).join('\n'), 'utf8');
    const r = summarize({ episodesFile: episodes, historyFile: history });
    assert.equal(r.episodes, 1);
    assert.equal(r.mappedSender, 1);
    assert.equal(r.withParticipants, 1);
    assert.equal(r.avgParticipants, 2);
    const idx = index({ episodesFile: episodes, historyFile: history });
    assert.equal(idx[0].participantCount, 2);
    assert.equal(idx[0].senderMapped, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
