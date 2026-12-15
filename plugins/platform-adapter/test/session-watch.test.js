import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantText, isVisibleAssistantText, collectCompletedTurns } from '../lib/session-watch.js';

const ev = (seq, type, data) => ({ event: { seq, type, data } });

test('assistantText only joins visible text blocks', () => {
  const event = {
    type: 'assistant/message',
    data: { message: { content: [
      { type: 'reasoning', text: 'internal' },
      { type: 'text', text: '第一行' },
      { type: 'text', text: '第二行' },
    ] } },
  };
  assert.equal(assistantText(event), '第一行\n第二行');
  assert.equal(assistantText({ type: 'tool/result', data: {} }), '');
});

test('[SKIP] and empty text are not visible', () => {
  assert.equal(isVisibleAssistantText('[SKIP]'), false);
  assert.equal(isVisibleAssistantText('  '), false);
  assert.equal(isVisibleAssistantText('查到了'), true);
});

test('collectCompletedTurns catches the subagent follow-up turn but not the current turn', () => {
  const records = [
    ev(3676, 'turn/start', { turn: 315 }),
    ev(3697, 'assistant/message', { turn: 315, step: 2, message: { content: [{ type: 'text', text: '我翻翻 bridge 里那个命令\n找到什么就回你' }] } }),
    ev(3699, 'turn/end', { turn: 315 }),
    ev(3701, 'turn/start', { turn: 316 }),
    ev(3706, 'assistant/message', { turn: 316, step: 1, message: { content: [{ type: 'text', text: '查到了\n不是样本不够' }] } }),
    ev(3708, 'turn/end', { turn: 316 }),
  ];
  const out = collectCompletedTurns(records, { afterTurn: 315, afterSeq: 3699 });
  assert.equal(out.length, 1);
  assert.equal(out[0].turn, 316);
  assert.match(out[0].text, /查到了/);
  assert.equal(out[0].seq, 3708);
});

test('collectCompletedTurns ignores unfinished turns and [SKIP]', () => {
  const records = [
    ev(3801, 'turn/start', { turn: 320 }),
    ev(3802, 'assistant/message', { turn: 320, message: { content: [{ type: 'text', text: '[SKIP]' }] } }),
    ev(3803, 'turn/end', { turn: 320 }),
    ev(3804, 'turn/start', { turn: 321 }),
    ev(3805, 'assistant/message', { turn: 321, message: { content: [{ type: 'text', text: '还没结束' }] } }),
  ];
  const out = collectCompletedTurns(records, { afterTurn: 319, afterSeq: 0 });
  assert.deepEqual(out, []);
});

test('collectCompletedTurns dedupes repeated page records by turn', () => {
  const records = [
    ev(3706, 'assistant/message', { turn: 316, message: { content: [{ type: 'text', text: '查到了' }] } }),
    ev(3708, 'turn/end', { turn: 316 }),
    ev(3708, 'turn/end', { turn: 316 }),
  ];
  const out = collectCompletedTurns(records, { afterTurn: 315, afterSeq: 0 });
  assert.equal(out.length, 1);
  assert.equal(out[0].turn, 316);
});
