import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  setStyleDataDir, recordFeedback, addCorpus, learn, getLearnt, getCandidate,
  apply, undo, notes, stats, diff,
} from '../plugins/lib/style-learning.js';

test('style learning is preview-only until apply', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-style-'));
  setStyleDataDir(dir);
  try {
    for (let i = 0; i < 6; i += 1) recordFeedback({ score: 5, reason: '自然', text: '这句好' + i, chatId: 'g1' });
    for (let i = 0; i < 4; i += 1) recordFeedback({ score: 2, reason: '太像客服', text: '这句差' + i, chatId: 'g1' });
    addCorpus({ text: '网友随口说：行啊', kind: 'positive' });
    assert.equal(stats().feedback, 10);
    const complete = async () => '{"styleCard":["被问技术问题先给结论"],"negativeRules":["不要总结收尾"],"evidence":["f1"]}';
    const cand = await learn(complete);
    assert.equal(cand.styleCard[0], '被问技术问题先给结论');
    assert.equal(getLearnt().styleCard.length, 0, 'learn must not auto-apply');
    assert.ok(getCandidate());
    assert.match(diff(), /候选/);
    assert.throws(() => apply({ createdAt: cand.createdAt - 1 }));
    apply({ createdAt: cand.createdAt });
    assert.equal(getCandidate(), null);
    assert.equal(stats().canUndo, true);
    assert.throws(() => apply());
    assert.throws(() => undo({ updatedAt: -1 }));
    assert.equal(getLearnt().styleCard[0], '被问技术问题先给结论');
    assert.match(notes(), /学到的说话方式/);
    undo();
    assert.equal(stats().canUndo, false);
    assert.throws(() => undo());
    assert.equal(getCandidate(), null);
    assert.equal((getLearnt().styleCard || []).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
