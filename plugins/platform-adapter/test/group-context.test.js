import test from 'node:test';
import assert from 'node:assert/strict';
import { selectGroupContext } from '../lib/group-context.js';

const history = [
  { role: 'user', msgId: 'u1', ts: 100, text: 'old' },
  { role: 'assistant', msgId: 'a1', ts: 101, text: 'old reply' },
  { role: 'user', msgId: 'u2', ts: 200, text: 'skipped one' },
  { role: 'user', msgId: 'u3', ts: 300, text: 'skipped two' },
  { role: 'user', msgId: 'u4', ts: 400, text: 'current' },
];

test('existing session replays only user messages after marker', () => {
  const selected = selectGroupContext(history, { ts: 100 }, { currentMsgId: 'u4' });
  assert.deepEqual(selected.map((m) => m.msgId), ['u2', 'u3']);
});

test('new session seeds recent context with assistants', () => {
  const selected = selectGroupContext(history, null, { seed: true, currentMsgId: 'u4' });
  assert.deepEqual(selected.map((m) => m.msgId), ['u1', 'a1', 'u2', 'u3']);
});

test('missing marker is treated as a new session', () => {
  const selected = selectGroupContext(history, null, { currentMsgId: 'u4' });
  assert.equal(selected.length, 4);
});

test('a silent message in the same second after the marker remains visible', () => {
  const rows = ['before', 'sent', 'silent', 'now'].map(msgId => ({ msgId, role: 'user', ts: 100 }));
  assert.deepEqual(selectGroupContext(rows, { msgId: 'sent', ts: 100 }, { currentMsgId: 'now' }).map(m => m.msgId), ['silent']);
});
