'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runDigestPass } = require('../src/digestCore');
const memories = require('../src/memories');

test('digest.writeFacts=false does not mutate facts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-digest-only-'));
  const scope = 'wechat:g:test@chatroom';
  const messages = [
    { role: 'user', name: '群友', text: '今天聊了吃饭', ts: 1000, msgId: '1u' },
    { role: 'assistant', name: '她', text: '嗯', ts: 1001, msgId: '1a' },
    { role: 'user', name: '群友', text: '还聊了作业', ts: 1002, msgId: '2u' },
    { role: 'assistant', name: '她', text: '加油', ts: 1003, msgId: '2a' },
    { role: 'user', name: '群友', text: '晚上再聊', ts: 1004, msgId: '3u' },
    { role: 'assistant', name: '她', text: '好', ts: 1005, msgId: '3a' },
  ];
  const runtime = {
    llm: {
      isMock: false,
      async complete({ system }) {
        if (String(system).includes('把这段聊天')) {
          return JSON.stringify([{ fact: '群友今天聊了吃饭和作业', importance: 7, about: 'user', msg: 1 }]);
        }
        return '无';
      },
    },
    store: {
      sessionKeys: () => [scope],
      sessions: new Map([[scope, { digestUpTo: 0, digestAt: 0, title: '测试群' }]]),
      messages: () => messages,
      digestOf: () => [],
      setDigest: () => {},
      markDirty: () => {},
    },
    config: {
      digest: { writeFacts: false, minGapMinutes: 0, pendingMin: 1, pendingTokens: 1 },
      memory: { splitWithModel: false },
      group: {},
      paths: { dataDir: dir },
    },
    logger: { info: () => {}, warn: () => {}, debug: () => {} },
  };

  let dedupe = 0;
  let prune = 0;
  const origDedupe = memories.dedupeSession;
  const origPrune = memories.pruneSuperseded;
  memories.dedupeSession = () => { dedupe += 1; return { marked: 0 }; };
  memories.pruneSuperseded = () => { prune += 1; return 0; };
  try {
    await runDigestPass(runtime, { force: true });
    assert.equal(dedupe, 0, 'digest-only must not call dedupeSession');
    assert.equal(prune, 0, 'digest-only must not call pruneSuperseded');
  } finally {
    memories.dedupeSession = origDedupe;
    memories.pruneSuperseded = origPrune;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
