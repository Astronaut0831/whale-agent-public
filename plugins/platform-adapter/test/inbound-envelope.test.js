import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeInbound, inboundKey, createInboundDedupe } from '../lib/inbound-envelope.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-inbound-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

test('normalizeInbound maps wechat and qq without raw fields', () => {
  const w = normalizeInbound({ chat_id: 'u1', chat_type: 'private', sender_id: 's1', sender_name: 'A', msg_id: 'm1', text: ' hi ', timestamp: 123 }, 'wechat');
  assert.equal(w.chatId, 'u1');
  assert.equal(w.text, 'hi');
  assert.equal(w.platform, 'wechat');
  assert.equal(w.chatType, 'private');
  assert.equal(w.senderId, 's1');
  assert.equal(w.senderName, 'A');
  assert.equal(w.messageId, 'm1');
  assert.equal(w.ts, 123000);
  assert.deepEqual(w.images, []);
  assert.equal(w.atMe, false);
  assert.equal(w.replyToBot, false);
  // 平台原始字段只留在 raw 里，不得出现在 envelope 顶层。
  assert.equal('chat_id' in w, false);
  assert.equal('msg_id' in w, false);
  assert.equal(w.raw.chat_id, 'u1');

  const q = normalizeInbound({ group_id: 42, user_id: 7, message_id: 'q1', message: 'yo' }, 'qq');
  assert.equal(q.chatId, '42');
  assert.equal(q.chatType, 'group');
  assert.equal(q.senderId, '7');
  assert.equal(q.messageId, 'q1');
  assert.equal(q.text, 'yo');
  assert.equal(q.platform, 'qq');
});

test('normalizeInbound falls back to group when only group_id exists', () => {
  const g = normalizeInbound({ chat_type: '群', chat_id: 'g@chatroom', msg_id: 'm2', text: 'hi', images: [{ url: 'a.png' }], at_me: true }, 'wechat');
  assert.equal(g.chatType, 'group');
  assert.deepEqual(g.images, [{ url: 'a.png' }]);
  assert.equal(g.atMe, true);
  const privateOne = normalizeInbound({ chat_id: 'u2', msg_id: 'm3', text: 'x' }, 'wechat');
  assert.equal(privateOne.chatType, 'private');
});

test('inboundKey is platform + chatId + messageId', () => {
  assert.equal(inboundKey(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'wechat')), 'wechat:u1:m1');
  assert.equal(inboundKey(normalizeInbound({ group_id: 42, message_id: 'q1', message: 'a' }, 'qq')), 'qq:42:q1');
});

test('same platform + message id dedupes across reload', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'inbound.json');
  try {
    const dedupe = createInboundDedupe({ file });
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'wechat')), true);
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'wechat')), false);
    const again = createInboundDedupe({ file });
    assert.equal(again.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'wechat')), false);
    assert.equal(again.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm2', text: 'b' }, 'wechat')), true);
  } finally {
    cleanup(dir);
  }
});

test('dedupe isolates platforms with the same chat/message id', () => {
  const dir = tmpDir();
  try {
    const dedupe = createInboundDedupe({ file: path.join(dir, 'inbound.json') });
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'wechat')), true);
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'qq')), true);
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'qq')), false);
  } finally {
    cleanup(dir);
  }
});

test('dedupe accepts envelopes without messageId instead of collapsing them', () => {
  const dir = tmpDir();
  try {
    const dedupe = createInboundDedupe({ file: path.join(dir, 'inbound.json') });
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', text: 'A' }, 'wechat')), true);
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', text: 'B' }, 'wechat')), true);
  } finally {
    cleanup(dir);
  }
});

test('dedupe file is capped and keeps newest keys', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'inbound.json');
  try {
    const dedupe = createInboundDedupe({ file, max: 3 });
    for (const id of ['m1', 'm2', 'm3', 'm4']) {
      assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u', msg_id: id, text: id }, 'wechat')), true);
    }
    assert.equal(dedupe.size, 3);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(Object.keys(saved.items).length, 3);
    assert.equal('wechat:u:m4' in saved.items, true);
    assert.equal('wechat:u:m1' in saved.items, false);
  } finally {
    cleanup(dir);
  }
});

test('dedupe ignores a corrupt file instead of throwing', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'inbound.json');
  try {
    fs.writeFileSync(file, '{not json', 'utf8');
    const dedupe = createInboundDedupe({ file });
    assert.equal(dedupe.accept(normalizeInbound({ chat_id: 'u1', msg_id: 'm1', text: 'a' }, 'wechat')), true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).items['wechat:u1:m1'] > 0, true);
  } finally {
    cleanup(dir);
  }
});
