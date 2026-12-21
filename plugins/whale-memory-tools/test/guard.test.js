import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, isWhaleSession } from '../index.js';

function makeFiles({ kinds = {}, chats = {}, runtime = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-guard-'));
  const sessionKindsFile = path.join(dir, 'session-kinds.json');
  const chatSessionsFile = path.join(dir, 'chat-sessions.json');
  const runtimeFile = path.join(dir, 'runtime.json');
  const guardLogFile = path.join(dir, 'whale-guard.log');
  fs.writeFileSync(sessionKindsFile, JSON.stringify({ bySession: kinds }), 'utf8');
  fs.writeFileSync(chatSessionsFile, JSON.stringify({ byChat: chats }), 'utf8');
  fs.writeFileSync(runtimeFile, JSON.stringify(runtime), 'utf8');
  return { sessionKindsFile, chatSessionsFile, runtimeFile, guardLogFile };
}

test('detects chat sessions from session kind, chat map, and runtime target', () => {
  const files = makeFiles({
    kinds: {
      'main-chat': { kind: 'chat' },
      'task-1': { kind: 'task' },
    },
    chats: {
      'group-1@chatroom': 'group-chat',
    },
    runtime: { guiSessionId: 'main-chat' },
  });

  assert.equal(isWhaleSession({ session: { id: 'main-chat' } }, files), true);
  assert.equal(isWhaleSession({ session: { id: 'group-chat' } }, files), true);
  assert.equal(isWhaleSession({ session: { id: 'task-1' } }, files), false);
  assert.equal(isWhaleSession({ session: { id: 'dev-agent' } }, files), false);
});

test('chat agent gets global allowlist and Hermes prompt sections removed', () => {
  const files = makeFiles({ kinds: { 'main-chat': { kind: 'chat' } } });
  const handlers = {};
  const restricted = [];
  const sections = [];
  const agent = {
    session: { id: 'main-chat' },
    ctx: {
      tools: {
        restrict: (filter) => restricted.push(filter),
        register: () => {},
      },
      on: (name, cb) => { if (name === 'system-prompt/assemble') sections.push(cb); },
    },
  };
  apply({ on: (name, cb) => { handlers[name] = cb; } }, files);
  handlers['agent/created']({ agent });

  assert.deepEqual(restricted[0], {
    allow: [
      'web_search', 'web_fetch', 'present', 'read_image',
      'mcp__aimodels__comfy_status', 'mcp__aimodels__ensure_comfyui',
      'mcp__aimodels__generate_image', 'mcp__aimodels__edit_image',
      'mcp__aimodels__img2img', 'mcp__aimodels__face_swap',
      'mcp__aimodels__text_to_speech',
    ],
  });
  assert.match(fs.readFileSync(files.guardLogFile, 'utf8'), /chat session guarded/);
  assert.equal(sections.length, 1);

  return sections[0]({}, {}, async () => ({
    sections: [
      { name: 'memory:notes', text: 'MEMORY' },
      { name: 'whale-persona', text: 'persona' },
    ],
  })).then((assembly) => {
    assert.deepEqual(assembly.sections.map((x) => x.name), ['whale-persona']);
  });
});

test('ordinary agent is not restricted', () => {
  const files = makeFiles({ runtime: { guiSessionId: 'main-chat' } });
  const handlers = {};
  let restricted = 0;
  const agent = {
    session: { id: 'dev-agent' },
    ctx: {
      tools: { restrict: () => { restricted += 1; }, register: () => {} },
      on: () => {},
    },
  };
  apply({ on: (name, cb) => { handlers[name] = cb; } }, files);
  handlers['agent/created']({ agent });
  assert.equal(restricted, 0);
});

test('only the owner target gets local project inspection', () => {
  const files = makeFiles({ runtime: { guiSessionId: 'main-chat' }, chats: { 'g@chatroom': 'group-chat' } });
  const handlers = {};
  apply({ on: (name, cb) => { handlers[name] = cb; } }, { ...files, scope: 'gui:whale' });
  for (const id of ['main-chat', 'group-chat', 'dev']) {
    const names = [];
    const ctx = { tools: { restrict() {}, register: tool => names.push(tool.name) }, on() {} };
    handlers['agent/created']({ agent: { session: { id }, ctx } });
    assert.equal(names.includes('whale_project'), id === 'main-chat');
  }
});
