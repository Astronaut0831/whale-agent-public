import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recentCorrections, correctionsBlock, digestBlock, filterProjectedRecall, projectionDelta } from './index.js';

test('D3 correction shadow removes old surface from digest block', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-d3-'));
  const file = path.join(dir, 'corrections.json');
  fs.writeFileSync(file, JSON.stringify([
    { scope: 'gui:whale', text: '主人喜欢蓝色', oldText: '主人喜欢红色', ts: Date.now() },
  ]), 'utf8');
  try {
    const corrections = recentCorrections(file, 'gui:whale');
    assert.equal(corrections.length, 1);
    assert.equal(corrections[0].oldText, '主人喜欢红色');
    const block = correctionsBlock(corrections);
    assert.match(block, /旧：主人喜欢红色/);
    assert.match(block, /新：主人喜欢蓝色/);
    const digest = digestBlock(['主人喜欢红色', '主人喜欢蓝色'], { exclude: ['主人喜欢红色'] });
    assert.ok(!digest.includes('主人喜欢红色'));
    assert.ok(digest.includes('主人喜欢蓝色'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('projected recall drops hard-deny and owner facts outside master', () => {
  const items = [
    { text: '普通', audience: 'scope', origin: { session: 'qq:g:1' } },
    { text: '秘密', sensitivity: 'secret', audience: 'scope' },
    { text: '主人私事', audience: 'owner' },
  ];
  assert.equal(filterProjectedRecall(items, { scope: 'qq:g:1', isMaster: false }).length, 1);
  assert.equal(filterProjectedRecall(items, { scope: 'qq:g:1', isMaster: true }).length, 2);
});

test('projection delta reports dropped reasons', () => {
  const d = projectionDelta([{ id: 'a', sensitivity: 'secret' }, { id: 'b', audience: 'owner' }, { id: 'c', audience: 'scope', origin: { session: 'qq:g:1' } }], { scope: 'qq:g:1', isMaster: false });
  assert.equal(d.before, 3);
  assert.equal(d.after, 1);
  assert.equal(d.dropped.length, 2);
  assert.equal(d.dropped[0].id, 'a');
});
