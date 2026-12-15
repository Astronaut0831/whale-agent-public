import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SELF_SCOPE, selfFactsBlock, loadSelfItems } from './self-memory.js';

test('self facts are read from the global self scope only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-self-'));
  const file = path.join(dir, 'memories.json');
  fs.writeFileSync(file, JSON.stringify({
    sessions: {
      [SELF_SCOPE]: { items: [
        { text: '最近在看的书是《设计中的设计》', state: 'active', importance: 0.8 },
        { text: '被替代的旧状态', state: 'superseded' },
      ] },
      'wechat:g:x': { items: [{ text: '这不是她的生活', state: 'active' }] },
    },
  }));
  try {
    const block = selfFactsBlock(file);
    assert.match(block, /自己的生活/);
    assert.match(block, /设计中的设计/);
    assert.doesNotMatch(block, /被替代的旧状态/);
    assert.doesNotMatch(block, /这不是她的生活/);
    assert.equal(loadSelfItems(file).length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('self facts respect max and char budget', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-self-'));
  const file = path.join(dir, 'memories.json');
  fs.writeFileSync(file, JSON.stringify({
    sessions: { [SELF_SCOPE]: { items: [
      { text: 'A'.repeat(20), state: 'active' },
      { text: 'B'.repeat(20), state: 'active' },
      { text: 'C'.repeat(20), state: 'active' },
    ] } },
  }));
  try {
    const block = selfFactsBlock(file, { max: 2, maxChars: 30 });
    assert.match(block, /A{20}/);
    assert.doesNotMatch(block, /B{20}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
