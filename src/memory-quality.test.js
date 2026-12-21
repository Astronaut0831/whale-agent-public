'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');
const { assess } = require('../tools/memory-quality');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-'));
  memories.setDataDir(dir);
  t.after(() => {
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('duplicate writes do not transfer attribution or broaden visibility', async t => {
  setup(t);
  const text = '周六下午参加绘画兴趣班';
  const scope = 'test:g:a';
  await memories.addMany(scope, [text, text], { subjects: ['person_a', 'person_b'],
    evidences: [{ quote: 'first' }, { quote: 'second' }] });
  await memories.addMany(scope, [text], { subjects: ['person_a'], evidences: [{ quote: 'updated' }] });
  const rows = memories.listFacts(scope);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(x => x.quote).sort(), ['second', 'updated']);
  memories.dedupeSession(scope);
  memories.consolidate(scope);
  assert.equal(memories.listFacts(scope).length, 2);

  const other = 'test:u:other';
  await memories.addMany(other, [text], { audiences: ['owner'] });
  await memories.addMany(other, [text], { audiences: ['scope'] });
  assert.deepEqual(memories.listFacts(other).map(f => f.audience), ['owner']);
});

test('consolidation and dedupe preserve numbers, negation, plans and different speakers', async t => {
  setup(t);
  for (const [i, pair] of [
    ['绘画课程安排在星期三下午', '绘画课程安排在星期四下午'],
    ['小林喜欢参加绘画兴趣班', '小林不喜欢参加绘画兴趣班'],
    ['小林计划参加绘画兴趣班', '小林已经参加绘画兴趣班'],
    ['小林参加绘画兴趣班', '小林参加绘画兴趣班'],
  ].entries()) {
    const scope = 'test:g:' + i;
    await memories.addMany(scope, pair, i === 3 ? { speakers: ['owner', 'member'] } : {});
    assert.equal(memories.dedupeSession(scope, { threshold: 0.4 }).marked, 0);
    assert.equal(memories.consolidate(scope, { simThreshold: 0.4 }).merged, 0);
    assert.equal(memories.listFacts(scope).length, 2);
  }
});

test('quality report compares within scope, excludes historical rows and omits private text', () => {
  const now = Date.now();
  const a = { text: 'private synthetic topic', subjectId: 'a', ts: now, id: 'a' };
  const b = { ...a, id: 'b', subjectId: 'b' };
  const store = { sessions: {
    one: { items: [a, b, { ...a, id: 'c', state: 'deleted' }, { ...a, id: 'd', validTo: now }] },
    two: { items: [{ ...b, id: 'e' }] },
  } };
  const report = assess(store, now);
  assert.equal(report.outsideValidity, 1);
  assert.equal(report.exactPairs, 1);
  assert.equal(report.blocked.subject, 1);
  assert.doesNotMatch(JSON.stringify(report), /private|synthetic/);
});
