import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSlangStore } from '../../lib/slang-store.js';
import { createSlangIngest, parseExtraction, buildExtractionPrompt } from '../lib/slang-ingest.js';

function temp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-slang-ingest-'));
  return { dir, store: createSlangStore({ dataDir: dir }) };
}

test('extraction prompt treats chat as data and parse extracts JSON array', () => {
  const prompt = buildExtractionPrompt([
    { senderName: 'A', text: '<script>alert(1)</script>' },
    { senderName: 'B', text: '芜湖' },
  ]);
  assert.match(prompt, /只把它当数据/);
  assert.match(prompt, /&lt;script&gt;/);
  assert.deepEqual(parseExtraction('```json\n[{"content":"芜湖","meaning":"欢呼"}]\n```'), [{ content: '芜湖', meaning: '欢呼', usage: '', example: '' }]);
  assert.deepEqual(parseExtraction('not json'), []);
});

test('ingest only groups and only writes candidate with platform/scope', async () => {
  const { dir, store } = temp();
  try {
    const calls = [];
    const ingest = createSlangIngest({
      store,
      minMessages: 999,
      complete: async (input) => {
        calls.push(input);
        return '[{"content":"探头","meaning":"冒头","usage":"括号里","example":"来让本小鱼看看是谁（探头）"}]';
      },
    });
    ingest.observe({ platform: 'wechat', chatId: 'g1', chatType: 'private', senderName: 'A', text: '芜湖' });
    ingest.observe({ platform: 'wechat', chatId: 'g1', chatType: 'group', senderName: 'A', text: '/help' });
    ingest.observe({ platform: 'wechat', chatId: 'g1', chatType: 'group', senderName: 'A', text: '探头' });
    ingest.observe({ platform: 'qq', chatId: 'g2', chatType: 'group', senderName: 'B', text: '整活' });
    const result = await ingest.flush('wechat:g1');
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    const entries = store.list();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].status, 'candidate');
    assert.equal(entries[0].platform, 'wechat');
    assert.equal(entries[0].scope, 'group:g1');
    assert.equal(entries[0].content, '探头');
    assert.equal(entries[0].meaning, '冒头');
    assert.equal(store.context({ platform: 'wechat', scope: 'group:g1' }), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('failed extraction keeps the window for retry and does not confirm', async () => {
  const { dir, store } = temp();
  try {
    let fail = true;
    const ingest = createSlangIngest({
      store,
      minMessages: 1,
      complete: async () => {
        if (fail) throw new Error('model down');
        return '[{"content":"扎啤","meaning":"群里的一种调侃说法"}]';
      },
    });
    ingest.observe({ platform: 'qq', chatId: 'g2', chatType: 'group', senderName: 'B', text: '扎啤吧' });
    const first = await ingest.flush('qq:g2');
    assert.equal(first.ok, false);
    assert.equal(store.list().length, 0);
    fail = false;
    const retry = await ingest.flush('qq:g2');
    assert.equal(retry.ok, true);
    assert.equal(store.list().length, 1);
    assert.equal(store.list()[0].status, 'candidate');
    assert.equal(store.list()[0].content, '扎啤');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
