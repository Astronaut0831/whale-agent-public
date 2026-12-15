import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isChatSession } from '../lib/is-chat.js';

test('runtime main session and mapped chat sessions are chat sessions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-chat-budget-'));
  const runtimeFile = path.join(dir, 'runtime.json');
  const chatSessionsFile = path.join(dir, 'chat-sessions.json');
  fs.writeFileSync(runtimeFile, JSON.stringify({ guiSessionId: 'main' }));
  fs.writeFileSync(chatSessionsFile, JSON.stringify({ byChat: { 'g@chatroom': 'group' } }));
  try {
    assert.equal(isChatSession('main', { runtimeFile, chatSessionsFile }), true);
    assert.equal(isChatSession('group', { runtimeFile, chatSessionsFile }), true);
    assert.equal(isChatSession('coding', { runtimeFile, chatSessionsFile }), false);
    assert.equal(isChatSession('', { runtimeFile, chatSessionsFile }), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing files never classify a session as chat', () => {
  assert.equal(isChatSession('main', {
    runtimeFile: path.join(os.tmpdir(), 'missing-runtime.json'),
    chatSessionsFile: path.join(os.tmpdir(), 'missing-chat-sessions.json'),
  }), false);
});

test('explicit kind overrides runtime/mapping inference', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-chat-budget-kind-'));
  const runtimeFile = path.join(dir, 'runtime.json');
  const chatSessionsFile = path.join(dir, 'chat-sessions.json');
  const sessionKindsFile = path.join(dir, 'session-kinds.json');
  fs.writeFileSync(runtimeFile, JSON.stringify({ guiSessionId: 'main' }));
  fs.writeFileSync(chatSessionsFile, JSON.stringify({ byChat: { 'g@chatroom': 'group' } }));
  fs.writeFileSync(sessionKindsFile, JSON.stringify({
    bySession: {
      main: { kind: 'chat' },
      group: { kind: 'chat' },
      'task-1': { kind: 'task' },
      'coding-1': { kind: 'coding' },
    },
  }));
  try {
    assert.equal(isChatSession('main', { runtimeFile, chatSessionsFile, sessionKindsFile }), true);
    assert.equal(isChatSession('task-1', { runtimeFile, chatSessionsFile, sessionKindsFile }), false);
    assert.equal(isChatSession('coding-1', { runtimeFile, chatSessionsFile, sessionKindsFile }), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
