'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');
const { ruleSignal, parseJson, judgePair, queueExistingConflicts } = require('./conflict-judge');

test('ruleSignal catches state/number/negation changes', () => {
  assert.equal(ruleSignal('主人在准备线代考试', '主人已经考完线代了').rule, 'state');
  assert.equal(ruleSignal('主人有3门课', '主人有4门课').rule, 'number');
  assert.equal(ruleSignal('主人喜欢红色', '主人不喜欢红色').rule, 'negation');
  assert.equal(ruleSignal('主人喜欢红色', '今天下雨了'), null);
});

test('judgePair parses model JSON and refuses complement', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: '{"relation":"conflict","reason":"旧新矛盾"}' } }] }),
  });
  const out = await judgePair({
    oldText: '主人在准备考试', newText: '主人已经考完试', config: {
      memory: { conflictJudge: { enabled: true, apiKey: 'k', model: 'glm-5.3-flash', maxTokens: 32 } },
    }, fetchImpl,
  });
  assert.equal(out.relation, 'conflict');
  assert.equal(parseJson('{"relation":"uncertain","reason":"x"}').relation, 'uncertain');
});

test('judge failure does not create rule-only conflict candidates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-reconcile-'));
  memories.setDataDir(dir);
  try {
    await memories.addMany('gui:whale', ['主人喜欢红色'], { embedUrl: '' });
    await memories.addMany('gui:whale', ['主人不喜欢红色'], { embedUrl: '' });
    const fetchImpl = async () => { throw new Error('judge offline'); };
    const n = await queueExistingConflicts({
      dataDir: dir, scope: 'gui:whale', fetchImpl,
      config: { memory: { conflictJudge: { enabled: true, apiKey: 'k', model: 'glm-5.3-flash', maxTokens: 32 } } },
    });
    assert.equal(n, 0);
    const file = path.join(dir, 'fact-conflicts.json');
    if (fs.existsSync(file)) {
      const rows = JSON.parse(fs.readFileSync(file, 'utf8')).candidates || [];
      assert.equal(rows.some((x) => x.status === 'pending'), false);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('offline queue creates review candidates without changing facts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-reconcile-'));
  memories.setDataDir(dir);
  try {
    await memories.addMany('gui:whale', ['主人喜欢红色'], { embedUrl: '' });
    await memories.addMany('gui:whale', ['主人不喜欢红色'], { embedUrl: '' });
    const fetchImpl = async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"relation":"conflict","reason":"否定相反"}' } }] }),
    });
    const n = await queueExistingConflicts({
      dataDir: dir, scope: 'gui:whale', fetchImpl,
      config: { memory: { conflictJudge: { enabled: true, apiKey: 'k', model: 'glm-5.3-flash', maxTokens: 32 } } },
    });
    assert.ok(n >= 1);
    assert.equal(memories.listFacts('gui:whale').filter((x) => x.state === 'active').length, 2);
    const rows = JSON.parse(fs.readFileSync(path.join(dir, 'fact-conflicts.json'), 'utf8')).candidates;
    assert.ok(rows.some((x) => x.status === 'pending' && x.relation === 'conflict'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
