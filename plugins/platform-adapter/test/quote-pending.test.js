import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuotePending } from '../lib/quote-pending.js';

test('quote pending resolves by text and consumes once', () => {
  const q = createQuotePending({ now: () => 1000 });
  q.observe({ platform: 'qq', chatType: 'private', chatId: 'c1', msgId: 'm1', name: '甲', text: '旧消息', ts: 1000 });
  q.observe({ platform: 'qq', chatType: 'private', chatId: 'c1', msgId: 'm2', name: '乙', text: '新消息', ts: 2000 });
  const hit = q.set({ scope: 'qq:u:c1', target: '旧消息' });
  assert.equal(hit.msgId, 'm1');
  assert.equal(q.take('qq', 'private', 'c1').msgId, 'm1');
  assert.equal(q.take('qq', 'private', 'c1'), null);
});

test('quote pending resolves by time and maps gui scope to the active chat', () => {
  // Quote timestamps are displayed in the host's local time zone.
  const start = new Date(2026, 0, 15, 8, 0, 0).getTime();
  const q = createQuotePending({ now: () => start + 5000, getLastActiveChat: () => ({ platform: 'wechat', chatId: 'wx1', chatType: 'private' }) });
  q.observe({ platform: 'wechat', chatType: 'private', chatId: 'wx1', msgId: 'w1', name: '主人', text: '第一句', ts: start + 1000 });
  q.observe({ platform: 'wechat', chatType: 'private', chatId: 'wx1', msgId: 'w2', name: '主人', text: '第二句', ts: start + 2000 });
  assert.equal(q.set({ scope: 'gui:whale', time: '2026-01-15 08:00:01' }).msgId, 'w1');
  assert.equal(q.take('wechat', 'private', 'wx1').msgId, 'w1');
});
