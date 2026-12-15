import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadChatSessions, saveChatSessions } from '../plugins/platform-adapter/lib/chat-sessions.js';

test('chat sessions round-trip and preserve meta', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-sessions-'));
  try {
    const file = path.join(dir, 'chat-sessions.json');
    assert.equal(saveChatSessions(file, { byChat: { g1: 's1' }, meta: { g1: { platform: 'qq', chatType: 'group' } } }), true);
    assert.deepEqual(loadChatSessions(file), { byChat: { g1: 's1' }, meta: { g1: { platform: 'qq', chatType: 'group' } } });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt chat sessions file is preserved instead of silently reset', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-sessions-'));
  try {
    const file = path.join(dir, 'chat-sessions.json');
    fs.writeFileSync(file, '{broken', 'utf8');
    assert.deepEqual(loadChatSessions(file), { byChat: {}, meta: {} });
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.readdirSync(dir).filter((x) => x.startsWith('chat-sessions.json.corrupt-')).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
