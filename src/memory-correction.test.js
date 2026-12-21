'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const memories = require('./memories');
const writer = require('./contract-writer');
const { recallClaims } = require('./claim-recall');

const scope = 'test:g:demo';
const oldText = '小蓝之前约定星期二交书';
const newText = '小蓝之前约定星期三交书';

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'correction-'));
  const enabled = writer.enabled();
  memories.setDataDir(dir);
  writer.setEnabled(true);
  t.after(() => {
    writer.setEnabled(enabled);
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await memories.addMany(scope, [oldText], { evidences: [{ quote: oldText }], audiences: ['owner'] });
  return dir;
}

test('one correction links both facts and their evidence across consolidation and replay', async t => {
  const dir = await setup(t);
  const result = await memories.replaceFact(scope, { oldText, newText, evidence: { episodeId: 'e2', quote: newText } });
  assert.equal(result.applied, true);
  const [old, current] = memories.load().sessions[scope].items;
  assert.equal(old.invalidatedBy, current.id);
  assert.equal(current.corrects, old.id);
  assert.equal(current.episodeId, 'e2');
  assert.equal(current.audience, 'owner');
  assert.equal(old.validTo, current.validFrom);
  assert.equal(memories.validAt(old, current.validFrom), false);
  assert.equal(memories.validAt(current, current.validFrom), true);
  assert.equal(memories.markReviewed(old.id), null);
  assert.equal(memories.reinforce([old.id]), 0);
  assert.equal((await memories.addMany(scope, [oldText], { source: 'digest' })).added, 0);
  memories.consolidate(scope);
  assert.deepEqual(memories.salientForReplay(scope, { minImportance: 0 }).map(x => x.id), [current.id]);
  const claims = fs.readFileSync(path.join(dir, 'memory-claims.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const factsById = new Map(memories.load().sessions[scope].items.map(f => [f.id, f]));
  assert.deepEqual(recallClaims(claims, { scope, query: '约定', factsById }).map(c => c.text), [newText]);
});

test('blocked replacement, ambiguity and concurrent deletion never retire unrelated facts', async t => {
  await setup(t);
  require('./tombstones').add(newText, { scope });
  assert.equal((await memories.replaceFact(scope, { oldText, newText })).applied, false);
  assert.equal(memories.listFacts(scope).length, 1);
  await memories.addMany(scope, ['小白约定去公园']);
  const change = { oldText: '约定', newText: '约定已经取消了' };
  assert.equal((await memories.replaceFact(scope, change)).applied, false);
  const id = memories.listFacts(scope)[0].id;
  t.mock.method(require('./embed'), 'embedTexts', async () => { memories.removeAt(scope, id); return []; });
  assert.equal((await memories.replaceFact(scope, { ...change, oldText })).applied, false);
  assert.deepEqual(memories.listFacts(scope).map(f => f.text), ['小白约定去公园']);
});

test('ledger failure does not create a correction tombstone or replace the original fact', async t => {
  const dir = await setup(t);
  t.mock.method(require('./fact-ledger'), 'transition', () => null);
  await assert.rejects(memories.replaceFact(scope, { oldText, newText }), /ledger/);
  assert.deepEqual(memories.listFacts(scope).map(f => f.text), [oldText]);
  assert.equal(fs.existsSync(path.join(dir, 'tombstones.json')), false);
});

test('model-assisted corrections share the same scope and target checks', async t => {
  await setup(t);
  const llm = { complete: async () => JSON.stringify({ correct: true, old_hint: oldText, new_fact: newText }) };
  const auto = require('./reconsolidate').autoCorrect;
  const input = { key: scope, text: '记错了，改一下', msgId: 'msg1', llm };
  assert.equal((await auto(input)).applied, true);
  assert.equal((await auto(input)).applied, false);
  const [current] = memories.listFacts(scope);
  assert.equal(current.audience, 'owner');
  assert.deepEqual(current.msgIds, ['msg1']);
  assert.equal(current.text, newText);
});

test('a fresh snapshot restores a linked correction into an empty store without reviving the old fact', async t => {
  const dir = await setup(t);
  const result = await memories.replaceFact(scope, { oldText, newText, evidence: { quote: newText } });
  assert.equal(result.applied, true);
  const backup = require('./memoryBackup');
  const source = path.join(dir, 'fixture');
  const dest = path.join(dir, 'empty');
  fs.mkdirSync(path.join(source, 'data'), { recursive: true });
  for (const file of ['memories.json', 'tombstones.json', 'memory-claims.jsonl', 'memory-contract-events.jsonl', 'fact-ledger.jsonl'])
    fs.copyFileSync(path.join(dir, file), path.join(source, 'data', file));
  const file = backup.writeSnapshot(source);
  assert.equal(backup.restoreFromFile(dest, file, { dryRun: true }).safe, true);
  backup.restoreFromFile(dest, file);
  const restored = path.join(dest, 'data');
  memories.setDataDir(restored);
  assert.deepEqual(memories.listFacts(scope).map(f => f.text), [newText]);
  assert.equal((await memories.addMany(scope, [oldText])).added, 0);
  for (const name of ['memory-claims.jsonl', 'memory-contract-events.jsonl', 'fact-ledger.jsonl'])
    assert.deepEqual(fs.readFileSync(path.join(restored, name)), fs.readFileSync(path.join(dir, name)));
  assert.equal(backup.reviewConsistency(dest).counts.blockedClaims, 1);
  const broken = backup.collect(source);
  delete broken.files.memories.sessions[scope].items[1].corrects;
  assert.equal(backup.restoreFrom(path.join(dir, 'other'), broken, { dryRun: true }).safe, false);
});

const authoritative = ['fact-ledger.jsonl', 'memories.json', 'memory-contract-events.jsonl',
  'memory-claims.jsonl', 'tombstones.json', 'memory-corrections.json'];

function contents(dir) {
  return authoritative.map(name => {
    const file = path.join(dir, name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  });
}

for (const name of authoritative) {
  test('correction rollback restores every file after failure at ' + name, async t => {
    const dir = await setup(t);
    const before = contents(dir);
    const rename = fs.renameSync;
    const mocked = t.mock.method(fs, 'renameSync', (from, to) => {
      if (path.basename(from) === name + '.new') throw new Error('injected failure');
      return rename(from, to);
    });
    const change = { oldText, newText, evidence: { quote: newText, episodeId: 'e2' } };
    await assert.rejects(memories.replaceFact(scope, change), /injected failure/);
    assert.deepEqual(contents(dir), before);
    assert.equal(fs.existsSync(path.join(dir, '.memory-restore')), false);
    mocked.mock.restore();
    const result = await memories.replaceFact(scope, change);
    assert.equal(result.applied, true);
    const feedback = JSON.parse(contents(dir)[5]);
    assert.equal(feedback.length, 1);
    assert.equal(feedback[0].replacementId, result.replacementId);
    assert.equal(feedback[0].episodeId, 'e2');
    assert.equal(contents(dir)[3].trim().split('\n').length, 2);
  });
}

test('startup rolls back an interrupted correction, including newly created tombstones', async t => {
  const dir = await setup(t);
  const before = contents(dir);
  const rename = fs.renameSync;
  const mocked = t.mock.method(fs, 'renameSync', (from, to) => {
    if (['memory-corrections.json.new', 'memories.json.old'].includes(path.basename(from))) throw new Error('fault');
    return rename(from, to);
  });
  await assert.rejects(memories.replaceFact(scope, { oldText, newText }), /fault/);
  mocked.mock.restore();
  const backup = require('./memoryBackup');
  assert.equal(backup.recoverInterrupted(dir), true);
  assert.equal(backup.recoverInterrupted(dir), false);
  assert.deepEqual(contents(dir), before);
});

test('malformed feedback and Claim logs abort preparation without replacing original bytes', async t => {
  const dir = await setup(t);
  for (const name of ['memory-corrections.json', 'memory-claims.jsonl']) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '{');
    const before = contents(dir);
    await assert.rejects(memories.replaceFact(scope, { oldText, newText }), /校验|日志/);
    assert.deepEqual(contents(dir), before);
    fs.unlinkSync(file);
  }
});

test('candidate approval and correction roll back together, including failures at the last rename', async t => {
  const dir = await setup(t);
  const store = require('../tools/correction-store');
  const { candidate } = store.propose(dir, { scope, oldHint: oldText, newFact: newText });
  const before = contents(dir);
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(from) === 'correction-candidates.json.new') throw new Error('fault');
    return rename(from, to);
  });
  const change = { oldText, newText, candidateId: candidate.id, evidence: { quote: newText } };
  await assert.rejects(memories.replaceFact(scope, change), /fault/);
  assert.equal(store.list(dir)[0].status, 'pending');
  assert.deepEqual(contents(dir), before);
  mock.mock.restore();
  assert.equal((await memories.replaceFact(scope, change)).applied, true);
  assert.equal(store.list(dir)[0].status, 'approved');
});

test('candidate rejection during embedding wins without partial correction', async t => {
  const dir = await setup(t);
  const store = require('../tools/correction-store');
  const { candidate } = store.propose(dir, { scope, oldHint: oldText, newFact: newText });
  const before = contents(dir);
  t.mock.method(require('./embed'), 'embedTexts', async () => {
    store.decide(dir, candidate.id, 'rejected');
    return [];
  });
  await assert.rejects(memories.replaceFact(scope, { oldText, newText, candidateId: candidate.id }),
    { code: 'CORRECTION_CHANGED' });
  assert.equal(store.list(dir)[0].status, 'rejected');
  assert.deepEqual(contents(dir), before);
});

test('reusing an active replacement preserves its original evidence and does not append a duplicate Claim', async t => {
  const dir = await setup(t);
  await memories.addMany(scope, [newText], {
    audiences: ['owner'], evidences: [{ quote: 'original evidence', episodeId: 'source' }],
  });
  const before = contents(dir);
  const result = await memories.replaceFact(scope, {
    oldText, newText, evidence: { quote: 'later correction', episodeId: 'update' },
  });
  assert.equal(result.applied, true);
  const [current] = memories.listFacts(scope);
  assert.equal(current.quote, 'original evidence');
  assert.equal(current.episodeId, 'source');
  assert.equal(current.corrects, result.previousId);
  assert.equal(contents(dir)[3], before[3]);
  assert.equal(JSON.parse(contents(dir)[5])[0].episodeId, 'update');
});
