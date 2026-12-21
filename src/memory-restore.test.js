'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const backup = require('./memoryBackup');
const { hashOf } = require('./tombstones');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'data');
  fs.mkdirSync(dir);
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const store = items => ({ sessions: { a: { items } } });
  write('memories.json', store([{ id: '1', text: 'unchanged' }]));
  write('settings.json', { name: 'old' });
  const bundle = backup.collect(root);
  bundle.files.settings.name = 'new';
  bundle.files.memories.sessions.a.items.push({ id: '2', text: 'added' });
  return { root, dir, write, store, bundle };
}

test('preview has no side effects and restore rejects deletion rollback and orphan revival', t => {
  const { root, dir, write, store, bundle } = fixture(t);
  write('memories.json', store([{ id: '1', text: '', state: 'deleted', purgedAt: 1 }]));
  write('tombstones.json', { items: [{ s: 'a', h: hashOf('unchanged'), by: 'master' }] });
  write('memory-claims.jsonl', { id: 'clm_2', originScope: 'a', extractorVersion: 'v0-shadow', status: 'active' });
  write('fact-ledger.jsonl', { factId: '2', scope: 'a', state: 'superseded' });
  bundle.files.tombstones = { items: [] };
  const report = backup.restoreFrom(root, bundle, { dryRun: true });
  assert.equal(report.safe, false);
  for (const k of ['lostTombstones', 'deletedContent', 'reactivated', 'claimRevival', 'ledgerConflict'])
    assert.equal(report.risks[k], 1);
  assert.doesNotMatch(JSON.stringify(report), /unchanged|clm_2/);
  assert.throws(() => backup.restoreFrom(root, bundle), /预检/);
  assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
  assert.equal(backup.collect(root).files.settings.name, 'old');
});

test('reject duplicate IDs, malformed episodes and broken current logs before any write', t => {
  const { root, dir, bundle } = fixture(t);
  bundle.files.episodes = 'bad';
  assert.throws(() => backup.restoreFrom(root, bundle), /事件流/);
  delete bundle.files.episodes;
  bundle.files.memories.sessions.b = { items: [{ id: '1', text: 'duplicate' }] };
  assert.throws(() => backup.restoreFrom(root, bundle), /ID/);
  delete bundle.files.memories.sessions.b;
  fs.writeFileSync(path.join(dir, 'memory-claims.jsonl'), 'bad');
  assert.throws(() => backup.restoreFrom(root, bundle), /无法校验/);
  assert.equal(backup.collect(root).files.settings.name, 'old');
});

test('partial restore failure rolls back new and existing files and can be retried', t => {
  const { root, dir, bundle } = fixture(t);
  bundle.files.store = { sessions: {} };
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.endsWith('memories.json.new')) throw new Error('fault');
    return rename(from, to);
  });
  assert.throws(() => backup.restoreFrom(root, bundle), /fault/);
  assert.equal(backup.collect(root).files.settings.name, 'old');
  assert.equal(fs.existsSync(path.join(dir, 'store.json')), false);
  mock.mock.restore();
  backup.restoreFrom(root, bundle);
  assert.equal(backup.collect(root).files.settings.name, 'new');
});

test('startup finishes interrupted rollback but refuses to overwrite unrelated edits', t => {
  const { root, dir, write, bundle } = fixture(t);
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.endsWith('memories.json.new') || from.endsWith('settings.json.old')) throw new Error('fault');
    return rename(from, to);
  });
  assert.throws(() => backup.restoreFrom(root, bundle), /fault/);
  mock.mock.restore();
  const file = path.join(dir, 'settings.json');
  const staged = fs.readFileSync(file);
  write('settings.json', { name: 'independent' });
  assert.throws(() => backup.recoverInterrupted(dir), /额外变更/);
  assert.equal(backup.collect(root).files.settings.name, 'independent');
  fs.writeFileSync(file, staged);
  assert.equal(backup.recoverInterrupted(dir), true);
  assert.equal(backup.recoverInterrupted(dir), false);
  assert.equal(backup.collect(root).files.settings.name, 'old');
});

test('a busy database blocks the entire bundle without removing WAL files', t => {
  const { root, dir, write, bundle } = fixture(t);
  write('memory-test.json', bundle);
  fs.writeFileSync(path.join(dir, 'memory-test.db'), 'SQLite format 3\0');
  write('bot.db-wal', {});
  const file = path.join(dir, 'memory-test.json');
  assert.throws(() => backup.restoreFromFile(root, file), /预检/);
  assert.equal(backup.collect(root).files.settings.name, 'old');
  assert.ok(fs.existsSync(path.join(dir, 'bot.db-wal')));
});

test('offline preview detects missing facts even without Claims and keeps every file unchanged', t => {
  const { root, dir, write, bundle } = fixture(t);
  const preview = require('../tools/memory-restore-preview').preview;
  fs.mkdirSync(path.join(dir, 'backups'));
  write('backups/memory-1.json', bundle);
  write('backups/memory-2.json', { ...bundle, files: { memories: { sessions: {} } } });
  write('backups/memory-3.json', { kind: 'bad' });
  const reports = preview(root);
  assert.equal(reports.find(x => x.name === 'memory-1.json').safe, true);
  assert.equal(reports.find(x => x.name === 'memory-2.json').risks.missingFacts, 1);
  assert.equal(reports.filter(x => x.invalid).length, 1);
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 3);
  assert.equal(backup.collect(root).files.settings.name, 'old');
});
