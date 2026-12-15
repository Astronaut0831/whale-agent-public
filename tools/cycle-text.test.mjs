import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildCyclePromptText, buildGroupHistoryBlock, buildQuoteRefsBlock, buildCleanGroupTranscript } from '../plugins/platform-adapter/lib/cycle-text.js';

test('adapter imports the cycle envelope formatter used by hidden prompt bursts', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'plugins', 'platform-adapter', 'index.js'), 'utf8');
  assert.match(src, /formatCycleEnvelopeLine/);
  assert.match(src, /from '\.\/lib\/cycle-text\.js'/);
});

test('group history is sent in the visible session prompt, not only hidden context', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'plugins', 'platform-adapter', 'index.js'), 'utf8');
  assert.doesNotMatch(src, /hiddenParts\.unshift\(_historyBlock\)/);
  assert.match(src, /chatType === 'group' \? \(cleanGroupText \|\| promptText\)/);
});

test('clean group transcript drops time/id/system text and puts newest last', () => {
  const rows = [
    { role: 'user', name: '甲', text: 'wxid_old: 旧消息', ts: 100 },
    { role: 'assistant', name: '她', text: '中间回复', ts: 200 },
  ];
  const text = buildCleanGroupTranscript(rows, { currentName: '乙', currentText: '最新消息' });
  assert.equal(text, '甲：旧消息\n\n鲸鲸：中间回复\n\n乙：最新消息');
});

test('single-message cycle leaves the prompt unchanged', () => {
  assert.equal(buildCyclePromptText({ snapshot: [{ text: 'A' }] }, 'answer A'), 'answer A');
});

test('multi-message cycle prepends earlier envelopes without losing latest text', () => {
  const status = { snapshot: [
    { platform: 'qq', chatType: 'group', chatId: 'g1', senderName: '甲', text: 'A', ts: Date.now() - 2000 },
    { platform: 'qq', chatType: 'group', chatId: 'g1', senderName: '乙', text: 'B', ts: Date.now() - 1000 },
  ] };
  const text = buildCyclePromptText(status, 'latest clean text');
  assert.match(text, /连续发送了 2 条消息/);
  assert.match(text, /甲：A/);
  assert.doesNotMatch(text, /乙：B/);
  assert.match(text, /latest clean text$/);
});

test('group history block keeps stamp and continuity rules', () => {
  const text = buildGroupHistoryBlock(['20:01 甲：A'], '20:02');
  assert.match(text, /现在是 20:02/);
  assert.match(text, /甲：A/);
  assert.match(text, /只回复当前这条/);
});

test('quote refs block is empty when no refs and lists qN otherwise', () => {
  assert.equal(buildQuoteRefsBlock([]), '');
  assert.match(buildQuoteRefsBlock([{ ref: 'q1', name: '甲', text: 'A' }]), /\[#q1\] 甲：A/);
});
