'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decide } = require('./memory-evidence');

function row(quote, at = 100, fields = {}) {
  return { quote, text: quote, quoteVerified: true, episodeId: 'e', msgIds: ['e'], episode: { at },
    speaker: 'owner', evidenceSide: 'user', subjectId: 'owner', modality: 'asserted', sourceStatus: 'complete', ...fields };
}
const ask = (facts, intent = 'preference', query = '咖啡', asOf = 500) => decide({ facts, intent, query, asOf });

test('preference requires stable first-party evidence and explicit change for conflicts', () => {
  const old = row('我喜欢咖啡', 100, { recordedAt: 900 });
  const changed = row('我现在不喜欢咖啡', 200);
  assert.equal(ask([changed, old]).items[0].state, 'dislikes');
  assert.equal(ask([changed, old], 'preference', '咖啡', 150).items[0].state, 'likes');
  assert.equal(ask([changed, row('我喜欢咖啡', 200)]).action, 'clarify');
  assert.equal(ask([old, row('我讨厌咖啡', 200)]).action, 'clarify');
  for (const prefix of ['假如', '朋友说', '开玩笑', '今天', '也许', '以前', '我不确定']) {
    assert.equal(ask([row(prefix + '我喜欢咖啡')]).action, 'abstain');
  }
  for (const fields of [{ quoteVerified: false }, { speaker: 'unknown' }, { evidenceSide: '' }, { subjectId: 'other' },
    { modality: 'quoted' }, { msgIds: [] }, { polarity: 'negative' }]) {
    assert.equal(ask([{ ...old, ...fields }]).action, 'abstain');
  }
});

test('attribution separates report from assertion and conflicting speakers require clarification', () => {
  const a = row('朋友说喜欢咖啡');
  const b = row('我喜欢咖啡', 200, { speaker: 'whale', evidenceSide: 'assistant' });
  assert.equal(ask([a], 'attribution').items[0].state, 'reported');
  assert.equal(ask([b], 'attribution').items[0].speaker, 'whale');
  assert.deepEqual(ask([a, b], 'attribution'), { action: 'clarify', reason: 'conflicting_evidence', items: [] });
});

test('task transitions use event time and mood expires at Shanghai midnight', () => {
  const tasks = [row('我完成了寄件', 200), row('我计划寄件', 50), row('我还没完成寄件'), row('我取消了寄件', 300)];
  for (const [at, state] of [[50, 'planned'], [100, 'pending'], [200, 'completed'], [300, 'cancelled']]) {
    assert.equal(ask(tasks, 'task', '寄件', at).items[0].state, state);
  }
  const mood = [row('我今天很开心')];
  assert.equal(ask(mood, 'mood', '开心').items[0].state, 'temporary');
  assert.equal(ask(mood, 'mood', '开心', 16 * 3600000).action, 'abstain');
});
