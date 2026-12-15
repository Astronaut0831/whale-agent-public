import test from 'node:test';
import assert from 'node:assert/strict';
import { isControlText } from '../lib/cycle-text.js';

test('control markers are never outbound text', () => {
  assert.equal(isControlText('【cycle 控制】cycleId=x'), true);
  assert.equal(isControlText('【相关长期记忆】自动召回'), true);
  assert.equal(isControlText('【用户刚刚连续发送了 2 条消息'), true);
  assert.equal(isControlText('【现在要处理的新消息】'), true);
  assert.equal(isControlText('普通回复'), false);
});
