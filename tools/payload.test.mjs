import test from 'node:test';
import assert from 'node:assert/strict';
import { isSyntheticGuiInput, taskChatType } from '../plugins/platform-adapter/lib/payload.js';

test('synthetic gui input requires gui chat without platform message id', () => {
  assert.equal(isSyntheticGuiInput({ chat_id: 'gui' }), true);
  assert.equal(isSyntheticGuiInput({ chat_id: 'gui', msg_id: 'm1' }), false);
  assert.equal(isSyntheticGuiInput({ chat_id: 'gui' }, { deliver: false }), true);
  assert.equal(isSyntheticGuiInput({ chat_id: 'g1', msg_id: 'm1' }), false);
});

test('task chat type normalizes group aliases and defaults private', () => {
  assert.equal(taskChatType({ chat_type: 'group' }), 'group');
  assert.equal(taskChatType({ chatType: '群' }), 'group');
  assert.equal(taskChatType({ chat_type: 'private' }), 'private');
  assert.equal(taskChatType({}), 'private');
});
