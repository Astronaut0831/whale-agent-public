'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { summarize } = require('./presence-registry');

test('presence summary counts messages and unique non-bot participants', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-presence-'));
  try {
    const file = path.join(dir, 'group-history.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({ chatId: 'g1@chatroom', uid: 'u1', ts: 1 }),
      JSON.stringify({ chatId: 'g1@chatroom', uid: 'u1', ts: 2 }),
      JSON.stringify({ chatId: 'g1@chatroom', uid: 'u2', ts: 3 }),
      JSON.stringify({ chatId: 'g1@chatroom', uid: 'bot', ts: 4 }),
      JSON.stringify({ chatId: 'g2@chatroom', uid: 'u3', ts: 5 }),
    ].join('\n'), 'utf8');
    const rows = summarize({ historyFile: file });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].chatId, 'g1@chatroom');
    assert.equal(rows[0].messages, 3);
    assert.equal(rows[0].participants, 2);
    assert.equal(rows[0].lastTs, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
