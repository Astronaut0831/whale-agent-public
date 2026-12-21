import test from 'node:test';
import assert from 'node:assert/strict';
import { beforeMessage, groupAddress, judgeVerdict, judgePrompt } from '../lib/group-address.js';
const config = { 'qq:1': ['小鲸'] };
const prior = [{ role: 'user', uid: 'u', msgId: 'm' }, { role: 'assistant', text: '好', ts: 1000, msgId: 'a_m' }];
const route = (text, extra = {}) => groupAddress({ platform: 'qq', chatId: '1', senderId: 'u', ts: 2000, text, ...extra }, prior, config[(extra.platform || 'qq') + ':' + (extra.chatId || '1')]);
test('native targets and group-specific names', () => {
  for (const t of ['@小鲸', '不是小鲸你搜的太慢了吧', '好啦小鲸你也回去睡觉吧']) assert.equal(route(t).reason, 'other_bot');
  assert.equal(route('小鲸在吗', { chatId: '2' }).reply, null);
  assert.equal(route('小鲸在吗', { platform: 'wechat' }).reply, null);
  assert.equal(route('鲸鲸在吗', { atOthers: true }).reply, false);
  assert.equal(route('鲸鲸在吗', { replyToOther: true }).reply, false);
  assert.equal(route('小鲸', { replyToBot: true }).reply, true);
  assert.match(route('小鲸怎么了', { atMe: true, atOthers: true }).hint, /其他机器人.*原生 @ 了你/);
  assert.equal(route('@你 在吗').reply, false);
});
test('conversation without mentions and no future context', () => {
  assert.equal(route('然后呢').reason, 'followup');
  assert.equal(route('然后呢', { senderId: 'v' }).reply, null);
  assert.equal(route('然后呢', { ts: 99999 }).reply, null);
  assert.equal(route('鲸鲸你觉得呢').reason, 'vocative');
  assert.equal(route('有人知道怎么用吗').reason, 'open_question');
  assert.equal(route('今天天气不错').reply, null);
  assert.deepEqual(beforeMessage([...prior, {msgId:'now'}, {msgId:'later'}], 'now'), prior);
});

test('ambiguous openings reach the full agent, unrelated output is not a positive verdict', () => {
  assert.match(judgePrompt('本群角色'), /本群角色.*闲聊.*不确定时选 MAYBE/);
  assert.equal(judgeVerdict('maybe').reply, true);
  assert.equal(judgeVerdict('[REPLY]').reply, true);
  assert.equal(judgeVerdict('[skip]').reply, false);
  assert.throws(() => judgeVerdict('DO NOT REPLY'));
});
