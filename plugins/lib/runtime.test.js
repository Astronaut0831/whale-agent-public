import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveTarget, resolveMemoryToken, scopeOfChatId, scopeForSession } from './runtime.js';

test('runtime state supplies target/token when profile is empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-runtime-'));
  const file = path.join(dir, 'runtime.json');
  fs.writeFileSync(file, JSON.stringify({ guiSessionId: 'sid-1', memoryToken: 'tok-1' }));
  try {
    assert.equal(resolveTarget({ runtimeFile: file }), 'sid-1');
    assert.equal(resolveTarget({ runtimeFile: file, targetSessionId: 'explicit' }), 'explicit');
    assert.equal(resolveMemoryToken({ runtimeFile: file }), 'tok-1');
    assert.equal(resolveMemoryToken({ runtimeFile: file, token: 'explicit-token' }), 'explicit-token');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runtime state tolerates UTF-8 BOM', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-runtime-bom-'));
  const file = path.join(dir, 'runtime.json');
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ guiSessionId: 'sid-bom', memoryToken: 'tok-bom' }));
  try {
    assert.equal(resolveTarget({ runtimeFile: file }), 'sid-bom');
    assert.equal(resolveMemoryToken({ runtimeFile: file }), 'tok-bom');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scopeOfChatId preserves WeChat defaults and isolates QQ by platform', () => {
  assert.equal(scopeOfChatId('123@chatroom'), 'wechat:g:123@chatroom');
  assert.equal(scopeOfChatId('wxid_abc'), 'wechat:u:wxid_abc');
  assert.equal(scopeOfChatId('123', 'wechat', 'group'), 'wechat:g:123');
  assert.equal(scopeOfChatId('123', 'qq', 'group'), 'qq:g:123');
  assert.equal(scopeOfChatId('456', 'qq', 'private'), 'qq:u:456');
});

test('scopeForSession uses adapter-written platform/chatType metadata', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-scope-'));
  const file = path.join(dir, 'chat-sessions.json');
  fs.writeFileSync(file, JSON.stringify({
    byChat: {
      '123@chatroom': 'sid-wx-group',
      wxid_abc: 'sid-wx-private',
      '456': 'sid-qq-group',
      '789': 'sid-qq-private',
    },
    meta: {
      '123@chatroom': { platform: 'wechat', chatType: 'group' },
      wxid_abc: { platform: 'wechat', chatType: 'private' },
      '456': { platform: 'qq', chatType: 'group' },
      '789': { platform: 'qq', chatType: 'private' },
    },
  }), 'utf8');
  try {
    const cfg = { chatSessionsFile: file };
    assert.equal(scopeForSession('sid-wx-group', cfg), 'wechat:g:123@chatroom');
    assert.equal(scopeForSession('sid-wx-private', cfg), 'wechat:u:wxid_abc');
    assert.equal(scopeForSession('sid-qq-group', cfg), 'qq:g:456');
    assert.equal(scopeForSession('sid-qq-private', cfg), 'qq:u:789');
    assert.equal(scopeForSession('unknown', cfg), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
