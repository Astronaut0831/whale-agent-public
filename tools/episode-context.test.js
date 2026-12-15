'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAdapterContext, cleanAdapterPrefix } = require('../src/episode-context');

test('parses adapter private prefix', () => {
  const c = parseAdapterContext('[私聊 微信 wxid_x] 2026-11-17 19:31:07 Astronaut.：你还记得KFC吗', 'gui:whale', 1);
  assert.equal(c.platform, 'wechat');
  assert.equal(c.chatType, 'private');
  assert.equal(c.sender, 'Astronaut.');
  assert.equal(c.session, 'gui:whale');
});

test('parses adapter group prefix', () => {
  const c = parseAdapterContext('[群聊 微信 123@chatroom] 2026-11-17 19:31:07 ht：吃了吗', 'wechat:g:123@chatroom');
  assert.equal(c.chatType, 'group');
  assert.equal(c.sender, 'ht');
});

test('falls back to scope when prefix is absent', () => {
  const c = parseAdapterContext('普通消息', 'wechat:g:x@chatroom', 123);
  assert.equal(c.chatType, 'group');
  assert.equal(c.session, 'wechat:g:x@chatroom');
  assert.equal(c.source, 'scope-fallback');
});

test('cleanAdapterPrefix removes only metadata', () => {
  assert.equal(
    cleanAdapterPrefix('[私聊 微信 wxid_x] 2026-11-17 19:31:07 Astronaut.：你还记得KFC吗'),
    '你还记得KFC吗'
  );
});
