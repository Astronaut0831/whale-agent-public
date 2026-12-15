'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { report } = require('./group-episode-coverage');

test('group episode coverage matches stable message ids', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-gecov-'));
  try {
    const episodes = path.join(dir, 'episodes.jsonl');
    const history = path.join(dir, 'history.jsonl');
    fs.writeFileSync(episodes, [
      JSON.stringify({ id: 'qq:group:g1:m1', scope: 'qq:g:g1' }),
      JSON.stringify({ id: 'random-turn-id', scope: 'qq:g:g1' }),
    ].join('\n') + '\n', 'utf8');
    fs.writeFileSync(history, [
      JSON.stringify({ role: 'user', chatId: 'g1', msgId: 'm1', text: 'a' }),
      JSON.stringify({ role: 'user', chatId: 'g1', msgId: 'm2', text: 'b' }),
      JSON.stringify({ role: 'assistant', chatId: 'g1', msgId: 'm3', text: 'c' }),
    ].join('\n') + '\n', 'utf8');
    const out = report({ episodesFile: episodes, historyFile: history });
    assert.equal(out.groupUserRows, 2);
    assert.equal(out.messageLevelEpisodes, 1);
    assert.equal(out.covered, 1);
    assert.equal(out.missing, 1);
    assert.equal(out.coverage, 0.5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
