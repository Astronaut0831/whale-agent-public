import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveScope } from './scope.js';

function fixture(byChat = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-scope-'));
  const file = path.join(dir, 'chat-sessions.json');
  fs.writeFileSync(file, JSON.stringify({ byChat }), 'utf8');
  return { dir, config: { chatSessionsFile: file } };
}

test('target main session -> gui:whale', () => {
  const { dir, config } = fixture();
  try {
    assert.equal(resolveScope({
      sessionId: 'main', targetSessionId: 'main', scope: 'gui:whale',
    }, config), 'gui:whale');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('owner private fallback uses gui:whale', () => {
  const { dir, config } = fixture();
  try {
    assert.equal(resolveScope({
      platform: 'wechat', chatType: 'private', chatId: 'wxid_master', isMaster: true,
      scope: 'gui:whale',
    }, config), 'gui:whale');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('group session keeps platform group scope', () => {
  const { dir, config } = fixture({ 'g1@chatroom': 'session-group' });
  try {
    assert.equal(resolveScope({
      sessionId: 'session-group', targetSessionId: 'main', platform: 'wechat',
      chatType: 'group', chatId: 'g1@chatroom',
    }, config), 'wechat:g:g1@chatroom');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('master in a group still belongs to the group', () => {
  const { dir, config } = fixture();
  try {
    assert.equal(resolveScope({
      platform: 'qq', chatType: 'group', chatId: '123', isMaster: true,
    }, config), 'qq:g:123');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('non-master private keeps platform private scope', () => {
  const { dir, config } = fixture();
  try {
    assert.equal(resolveScope({
      platform: 'wechat', chatType: 'private', chatId: 'wxid_other', isMaster: false,
    }, config), 'wechat:u:wxid_other');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unmapped task/coding session has no long-term scope', () => {
  const { dir, config } = fixture();
  try {
    assert.equal(resolveScope({ sessionId: 'task-session', targetSessionId: 'main' }, config), '');
    assert.equal(resolveScope({ sessionId: 'task-session', targetSessionId: 'main', kind: 'task' }, config), '');
    assert.equal(resolveScope({ sessionId: 'main', targetSessionId: 'main', kind: 'coding', scope: 'gui:whale' }, config), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
