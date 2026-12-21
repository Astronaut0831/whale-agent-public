'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runFactPass, initializeFactCursors } = require('../src/factCore');
const memories = require('../src/memories');

test('fact pass extracts KFC event with evidence and importance', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-pass-'));
  const scope = 'wechat:g:test@chatroom';
  const episode = {
    id: 'ep-kfc-1',
    scope,
    user: 'AliasA：都给你买过 KFC 了，前面有 121 单那次',
    assistant: 'KFC 是吧，这回记住了',
    ts: 1794123909306,
  };
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify(episode) + '\n', 'utf8');
  const llm = {
    isMock: false,
    async complete({ system }) {
      assert.ok(!String(system).includes('KFC'), 'extraction prompt must not contain fixture-specific examples');
      return JSON.stringify([{
        fact: 'AliasA多次请鲸鲸吃 KFC，提到前面有 121 单那次',
        importance: 9,
        about: 'relation',
        kind: 'gift',
        msg: 1,
        affect: { valence: -0.5, arousal: 0.8, selfRelevance: 0.7 },
      }]);
    },
  };
  try {
    const result = await runFactPass({
      dataDir: dir, llm, selectedEpisodes: [episode], updateCursor: false, maxBatches: 1,
    });
    assert.equal(result.added, 1);
    assert.equal(result.merged, 0);
    const facts = memories.listFacts(scope);
    const hit = facts.find((x) => /KFC/.test(x.text));
    assert.ok(hit, 'KFC fact should exist');
    assert.ok(Number(hit.importance) >= 0.6);
    assert.equal(hit.about, 'relation');
    assert.equal(hit.provenance.kind, 'fact-pass');
    assert.match(hit.quote, /KFC/);
    assert.equal(hit.sourceStatus, 'complete');
    assert.equal(hit.quoteVerified, true);
    assert.equal(hit.episodeId, 'ep-kfc-1');
    assert.ok(Array.isArray(hit.msgIds) && hit.msgIds.includes('ep-kfc-1'));
    assert.ok(hit.quoteSpan && Number.isInteger(hit.quoteSpan.start));
    assert.equal(hit.affect.valence, -0.5);
    assert.equal(hit.affect.arousal, 0.8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fact pass does not duplicate identical facts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-pass-'));
  const scope = 'wechat:g:test@chatroom';
  const episode = {
    id: 'ep-kfc-2', scope, user: 'AliasA：下次再给你们买 KFC', assistant: '', ts: 1794123909307,
  };
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify(episode) + '\n', 'utf8');
  let calls = 0;
  const llm = {
    isMock: false,
    async complete() {
      calls += 1;
      return JSON.stringify([{
        fact: 'AliasA会请鲸鲸吃 KFC', importance: 9, about: 'relation', kind: 'gift', msg: 1,
      }]);
    },
  };
  try {
    await runFactPass({ dataDir: dir, llm, selectedEpisodes: [episode], updateCursor: false });
    await runFactPass({ dataDir: dir, llm, selectedEpisodes: [episode], updateCursor: false });
    assert.equal(calls, 2);
    assert.equal(memories.listFacts(scope).filter((x) => /KFC/.test(x.text)).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cursor init starts from the latest episode, not the beginning', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-cursor-'));
  const scope = 'wechat:g:test@chatroom';
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), [
    JSON.stringify({ id: 'e1', scope, user: '早', ts: 1000 }),
    JSON.stringify({ id: 'e2', scope, user: '晚', ts: 2000 }),
  ].join('\n') + '\n', 'utf8');
  try {
    initializeFactCursors(dir);
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'memory-fact-state.json'), 'utf8'));
    assert.equal(state.byScope[scope].factUpTo, 2000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fact pass retries ECONNRESET and then writes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-retry-'));
  const scope = 'wechat:g:test@chatroom';
  const episode = { id: 'ep-retry', scope, user: '主人：记得吃饭', assistant: '', ts: 6000 };
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify(episode) + '\n', 'utf8');
  let calls = 0;
  const llm = {
    isMock: false,
    async complete() {
      calls += 1;
      if (calls < 3) throw new Error('ECONNRESET read ECONNRESET');
      return JSON.stringify([{ fact: '主人被提醒要记得吃饭', importance: 6, about: 'user', kind: 'event', msg: 1 }]);
    },
  };
  try {
    const result = await runFactPass({
      dataDir: dir, llm, selectedEpisodes: [episode], updateCursor: false,
      config: { memory: { factRetryBaseMs: 1, factMaxAttempts: 4 } },
    });
    assert.equal(calls, 3);
    assert.equal(result.added, 1);
    memories.setDataDir(dir);
    assert.equal(memories.listFacts(scope).filter((x) => /吃饭/.test(x.text)).length, 1);
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fact pass keeps near-distinct facts after P1 pattern separation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-dedupe-'));
  const scope = 'wechat:g:test@chatroom';
  const episode = { id: 'ep-dup', scope, user: '主人：余欣宜在厦门集美大学读书', assistant: '', ts: 7000 };
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), JSON.stringify(episode) + '\n', 'utf8');
  memories.setDataDir(dir);
  await memories.addMany(scope, ['余欣宜在集美大学读书'], { source: 'seed' });
  const llm = {
    isMock: false,
    async complete() {
      return JSON.stringify([{ fact: '余欣宜在厦门集美大学读书', importance: 6, about: 'other', kind: 'fact', msg: 1 }]);
    },
  };
  try {
    await runFactPass({ dataDir: dir, llm, selectedEpisodes: [episode], updateCursor: false, maxBatches: 1 });
    memories.setDataDir(dir);
    assert.equal(memories.listFacts(scope).filter((x) => /集美大学/.test(x.text)).length, 2);
  } finally {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fact pass reads the target dataDir before dedupe', async () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-fact-b-'));
  const scope = 'wechat:g:test@chatroom';
  const episode = { id: 'ep-b', scope, user: '重复事实', assistant: '', ts: 5000 };
  fs.writeFileSync(path.join(b, 'memory-episodes.jsonl'), JSON.stringify(episode) + '\n', 'utf8');
  try {
    memories.setDataDir(a);
    await memories.addMany(scope, ['重复事实'], { source: 'seed' });
    memories.setDataDir(a);
    const llm = { isMock: false, async complete() { return JSON.stringify([{ fact: '重复事实', importance: 7, about: 'other', kind: 'fact', msg: 1 }]); } };
    const result = await runFactPass({ dataDir: b, llm, selectedEpisodes: [episode], updateCursor: false, maxBatches: 1 });
    assert.equal(result.added, 1, 'same text in another dataDir must not suppress target write');
    memories.setDataDir(b);
    assert.equal(memories.listFacts(scope).filter((x) => x.text === '重复事实').length, 1);
    memories.setDataDir(path.join(__dirname, '..', 'data'));
  } finally {
    fs.rmSync(a, { recursive: true, force: true });
    fs.rmSync(b, { recursive: true, force: true });
  }
});

test('fact pass binds each source side and timestamp and never skips a failed or tied batch', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-anchors-'));
  t.after(() => {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const scope = 'gui:whale';
  const episodes = [
    { scope, id: 'a', user: '如果我喜欢咖啡', ts: 100 },
    { scope, id: 'b', user: '你喜欢什么', assistant: '我喜欢奶茶', ts: 200 },
    { scope, id: 'c', user: '我喜欢果汁', ts: 200 },
    { scope, id: 'd', user: '再见', ts: 300 },
  ];
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), episodes.map(e => JSON.stringify(e)).join('\n'));
  const cursor = () => JSON.parse(fs.readFileSync(path.join(dir, 'memory-fact-state.json'))).byScope[scope];
  let calls = 0;
  const llm = { complete: async () => ++calls === 1 ? JSON.stringify([
    { fact: '主人喜欢咖啡', speaker: 'owner', about: 'user', msg: 1 },
    { fact: '鲸鲸喜欢奶茶', speaker: 'whale', about: 'her', msg: 2 },
  ]) : '[{"fact":"主人喜欢果汁","msg":1}]' };
  const run = (batchSize, maxBatches) => runFactPass({ dataDir: dir, llm, updateCursor: true, batchSize, maxBatches });
  assert.equal((await run(2)).scopes[0].failed, 1);
  assert.equal(cursor().factUpTo, 200);
  assert.deepEqual(cursor().factAtIds, ['b']);
  const [a,b] = memories.load().sessions[scope].items;
  assert.deepEqual([a.validFrom, a.modality, a.evidenceSide], [100, 'hypothetical', 'user']);
  assert.deepEqual([b.validFrom, b.quote, b.evidenceSide], [200, '我喜欢奶茶', 'assistant']);
  llm.complete = async () => 'invalid';
  assert.equal((await run(1)).scopes[0].failed, 1);
  assert.equal(cursor().factUpTo, 200);
  llm.complete = async () => '[{"fact":"主人喜欢果汁","msg":1}]';
  assert.equal((await run(1, 1)).added, 1);
  assert.deepEqual(cursor().factAtIds, ['b', 'c']);
  llm.complete = async () => '[]';
  assert.equal((await run(1)).scopes[0].pending, 1);
  assert.equal(cursor().factUpTo, 300);
});

test('scheduled and manual passes cannot race cursors and failing scopes yield the next turn', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-pass-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const episodes = ['gui:whale', 'qq:g:demo'].map((scope, i) => ({ id: 'ep' + i, scope, user: '测试', ts: 100 }));
  fs.writeFileSync(path.join(dir, 'memory-episodes.jsonl'), episodes.map(e => JSON.stringify(e)).join('\n'));
  const llm = { complete: async () => 'invalid' };
  const run = () => runFactPass({ dataDir: dir, llm, updateCursor: true, maxBatches: 1 });
  const first = run();
  assert.equal((await run()).busy, true);
  assert.equal((await first).scopes[0].failed, 1);
  llm.complete = async () => '[]';
  assert.equal((await run()).scopes[0].scope, 'qq:g:demo');
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'memory-fact-state.json')));
  assert.equal(state.byScope['gui:whale'].factUpTo, 0);
  assert.equal(state.byScope['qq:g:demo'].factUpTo, 100);
  assert.equal(initializeFactCursors(dir).byScope['gui:whale'].factUpTo, 0);
});
