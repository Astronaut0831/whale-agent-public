import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanUserText } from '../src/clean-user-text.js';

test('cleanUserText strips adapter injection but keeps the user wording', () => {
  const raw = [
    '【身份绑定】鲸鲸是跨平台统一主体；昵称只是显示名。',
    '你的主人是：Astronaut.。',
    '当前说话者就是你的主人。',
    '',
    '[私聊 微信 wxid_x] 2026-11-20 02:33:02 Astronaut.：我怕吃药你知道的',
  ].join('\n');
  assert.equal(cleanUserText(raw), '我怕吃药你知道的');
});

test('cleanUserText strips group continuity block', () => {
  const raw = '【群聊连续性】这是同一个群的连续对话。\n\n[群聊 微信 g1] 2026-11-20 02:33:02 某人：今天考试吗';
  assert.equal(cleanUserText(raw), '今天考试吗');
});

test('cleanUserText strips proactive system prompt', () => {
  const raw = '[私聊 微信 wxid_x] 2026-11-20 09:51:12 wxid_x：（系统提示，不是主人发的消息）现在没人说话。你自己想主动给主人发一条微信，就一句，8~20 字。';
  assert.equal(cleanUserText(raw), '');
});

test('cleanUserText strips adapter cycle control marker', () => {
  const marker = '【cycle 控制】cycleId=c1 version=2 delivered=0 cancelled=1。【cycle 作废】上一轮生成未发送任何气泡，不得视为已经回答。';
  assert.equal(cleanUserText(marker + '\n\n[私聊 微信 u] 正文'), '正文');
  // marker 之后露出另一层注入块时，多遍剥离仍要得到原话。
  const withImage = '【图片对应（按附图顺序）】\n图1：图片\n\n[私聊 微信 u] 正文';
  assert.equal(cleanUserText(marker + '\n\n' + withImage), '正文');
  // marker-only prompt 不能变成 episode/fact。
  assert.equal(cleanUserText(marker), '');
});

test('cleanUserText leaves ordinary message unchanged', () => {
  assert.equal(cleanUserText('普通用户消息'), '普通用户消息');
});
