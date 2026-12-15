import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  setStyleDataDir, findContext, recordFeedback, notes, pickExemplars, learn,
} from './style-learning.js';

test('feedback auto-pairs the preceding user message from episodes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-style-'));
  setStyleDataDir(dir);
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), [
    JSON.stringify({ user: '在试呢', assistant: '试出来了吧\n人好好的，一根头发没掉', ts: Date.now() - 1000, rawRef: 'x' }),
  ].join('\n'));
  try {
    const got = findContext('人好好的，一根头发没掉', { ts: Date.now() });
    assert.equal(got.pairing, 'matched');
    assert.equal(got.context, '在试呢');
    const item = recordFeedback({ score: 5, text: '人好好的，一根头发没掉', reason: '' });
    assert.equal(item.context, '在试呢');
    assert.equal(item.pairing, 'matched');
    assert.equal(item.reason, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pickExemplars keeps two fixed and chooses the third by query', () => {
  const ex = [
    { context: '考试好慌', reply: '慌也没用' },
    { context: '下雨了', reply: '带伞没' },
    { context: '线代怎么复习', reply: '先刷真题' },
  ];
  const picked = pickExemplars(ex, '线代考试怎么办', 3);
  assert.equal(picked.length, 3);
  assert.equal(picked[2].context, '线代怎么复习');
});

test('learn produces styleCard and exemplars, not only abstract rules', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-style-learn-'));
  setStyleDataDir(dir);
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), [
    JSON.stringify({ user: '在试呢', assistant: '人好好的，一根头发没掉', ts: Date.now(), rawRef: 'x' }),
  ].join('\n'));
  try {
    recordFeedback({ score: 5, text: '人好好的，一根头发没掉', reason: '自然' });
    recordFeedback({ score: 1, text: '综上所述，你需要……', reason: '总结腔' });
    const complete = async () => JSON.stringify({
      styleCard: ['用短句', '先接话再解释'], negativeRules: ['不要总结'], evidence: ['x'],
    });
    const cand = await learn(complete, { minFeedback: 2, minHigh: 1, minLow: 1 });
    assert.deepEqual(cand.styleCard, ['用短句', '先接话再解释']);
    assert.ok(cand.exemplars.length >= 1);
    assert.equal(cand.rules, undefined);

    fs.writeFileSync(path.join(dir, 'style-learnt.json'), JSON.stringify({
      version: 1, styleCard: cand.styleCard, negativeRules: cand.negativeRules, exemplars: cand.exemplars,
    }));
    const block = notes('考试');
    assert.match(block, /学到的说话方式/);
    assert.match(block, /像这样接/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
