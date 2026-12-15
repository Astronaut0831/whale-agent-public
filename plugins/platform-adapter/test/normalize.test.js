import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInbound, decideMode } from '../lib/normalize.js';
import { splitBubbles } from '../lib/bubbles.js';

test('私聊文本归一化', () => {
  const m = normalizeInbound({
    chat_id: 'wxid_master', chat_type: 'private', msg_id: 'm1',
    sender_id: 'wxid_master', nickname: '主人', text: '在吗', at_me: true,
  });
  assert.equal(m.sessionKey, 'wechat:u:wxid_master');
  assert.equal(m.chatType, 'private');
  assert.equal(m.text, '在吗');
  assert.equal(m.atMe, true);
});

test('群聊不接管', () => {
  const m = normalizeInbound({ chat_id: 'g1@chatroom', chat_type: 'group', msg_id: 'm2', text: 'hi' });
  assert.equal(decideMode({ mode: 'active', masterWxid: 'wxid_master' }, m), 'legacy');
});

test('主人私聊 active 接管', () => {
  const m = normalizeInbound({ chat_id: 'wxid_master', chat_type: 'private', msg_id: 'm3', text: 'hi' });
  assert.equal(decideMode({ mode: 'active', masterWxid: 'wxid_master' }, m), 'active');
  assert.equal(decideMode({ mode: 'off', masterWxid: 'wxid_master' }, m), 'off');
});

test('非主人私聊也进入 active，由 headless 处理', () => {
  const m = normalizeInbound({ chat_id: 'wxid_other', chat_type: 'private', msg_id: 'm4', text: 'hi' });
  assert.equal(decideMode({ mode: 'active', masterWxid: 'wxid_master' }, m), 'active');
  assert.equal(decideMode({ mode: 'active', masterWxid: 'wxid_master' }, { ...m, chatType: 'group' }), 'legacy');
});

test('缺 msg_id 报错', () => {
  assert.throws(() => normalizeInbound({ chat_id: 'x', chat_type: 'private', text: 'hi' }), /msg_id/);
});

test('没有隔断符时整段只发一个气泡', () => {
  const out = splitBubbles('第一句。第二句！第三句？第四句。第五句。', { maxBubbles: 3, maxChars: 100 });
  assert.equal(out.length, 1);
  assert.match(out[0], /第一句/);
});

test('隔断符可以单独成行，也可以夹在文字中间', () => {
  const out = splitBubbles('第一句。\n[[分泡]]\n第二句。[[分泡]]第三句。');
  assert.deepEqual(out, ['第一句。', '第二句。', '第三句。']);
});

test('行内代码里的隔断符也会拆', () => {
  const out = splitBubbles('我这边收到的还是 `[[分泡]]` 这个标记\n\n你改的是代码里的那一层');
  assert.equal(out.length, 2);
  assert.match(out[0], /我这边收到的还是/);
  assert.match(out[1], /这个标记/);
});

test('代码块不按换行拆开，但其中的隔断符仍拆', () => {
  const code = '```python\nfor i in range(3):\n    print(i)\n```';
  const out = splitBubbles('看代码：\n' + code);
  assert.equal(out.length, 1);
  assert.match(out[0], /for i in range\(3\)/);
  const split = splitBubbles('```\na\n[[分泡]]\nb\n```');
  assert.equal(split.length, 2);
});

test('空文本不产生气泡', () => {
  assert.deepEqual(splitBubbles('   '), []);
});
