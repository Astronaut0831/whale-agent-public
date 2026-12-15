import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rememberSlangSession } from '../plugins/platform-adapter/lib/slang-session-map.js';

test('slang session map records platform and scope atomically', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-slang-'));
  try {
    const file = path.join(dir, 'slang-sessions.json');
    assert.equal(rememberSlangSession(file, { sessionId: 's1', platform: 'QQ', chatId: 'g1', chatType: 'group' }), true);
    const row = JSON.parse(fs.readFileSync(file, 'utf8')).s1;
    assert.equal(row.platform, 'qq');
    assert.equal(row.scope, 'group:g1');
    assert.ok(row.at > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('slang session map preserves a corrupt file for diagnosis', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-slang-'));
  try {
    const file = path.join(dir, 'slang-sessions.json');
    fs.writeFileSync(file, '{broken', 'utf8');
    assert.equal(rememberSlangSession(file, { sessionId: 's2', platform: 'wechat', chatId: 'u1' }), true);
    assert.equal(fs.readdirSync(dir).filter((x) => x.startsWith('slang-sessions.json.corrupt-')).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
