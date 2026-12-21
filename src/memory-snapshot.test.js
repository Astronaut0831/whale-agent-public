'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const backup = require('./memoryBackup');
const snapshot = require('./memory-snapshot');
const writer = require('./contract-writer');
const memories = require('./memories');
const { hashOf } = require('./tombstones');

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-'));
  const dir = path.join(root, 'data');
  const dest = path.join(root, 'clean');
  const original = writer.enabled();
  memories.setDataDir(dir);
  writer.setEnabled(true);
  t.after(() => {
    writer.setEnabled(original);
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const scope = 'test:g:a';
  const texts = ['synthetic alpha', 'synthetic beta'];
  await memories.addMany(scope, texts, { evidences: texts.map(quote => ({ quote })) });
  const file = path.join(dir, 'memory-claims.jsonl');
  const raw = fs.readFileSync(file, 'utf8');
  const truncate = () => fs.writeFileSync(file, raw.split('\n')[0] + '\n');
  return { root, dir, dest, file, raw, truncate, scope };
}

test('private v2 snapshot preserves event order and feedback but excludes authority and portable export stays v1', async t => {
  const { root, dir, dest } = await fixture(t);
  for (const [f, value] of Object.entries({
    'memory-corrections.json': [{ oldText: 'old' }], 'correction-candidates.json': { candidates: [] },
    'fact-conflicts.json': { candidates: [] }, 'memory-fact-state.json': { cursor: 4 },
    'settings.json': { apiKey: 'test-placeholder', name: 'local' },
    'identities.json': { map: { synthetic: 'owner' } },
  })) fs.writeFileSync(path.join(dir, f), JSON.stringify(value));
  const portable = backup.collect(root, { withSecrets: true });
  assert.equal(portable.version, 1);
  for (const item of snapshot.extra) assert.ok(!Object.hasOwn(portable.files, item.key));
  const local = backup.collectSnapshot(root);
  assert.equal(local.version, 2);
  assert.deepEqual(local.files.settings, { name: 'local' });
  assert.equal(backup.restoreFrom(dest, local, { dryRun: true }).safe, true);
  assert.equal(fs.existsSync(dest), false);
  backup.restoreFrom(dest, local);
  for (const item of snapshot.extra) {
    const target = fs.readFileSync(path.join(dest, 'data', item.name), 'utf8');
    const source = fs.readFileSync(path.join(dir, item.name), 'utf8');
    if (item.raw) assert.equal(target, source);
    else assert.deepEqual(JSON.parse(target), JSON.parse(source));
  }
  assert.equal(fs.existsSync(path.join(dest, 'data', 'identities.json')), false);
  assert.equal(backup.restoreFrom(dest, local, { dryRun: true }).safe, true);
});

test('reject altered or missing sections, unknown versions, malformed logs and diverged history before writing', async t => {
  const { root, dir, dest, file } = await fixture(t);
  const bundle = backup.collectSnapshot(root);
  for (const mutate of [b => { b.files.claims += '\n'; }, b => { delete b.files.ledger; },
    b => { b.version = 1; }, b => { b.version = 99; }]) {
    const copy = structuredClone(bundle);
    mutate(copy);
    assert.throws(() => backup.restoreFrom(dest, copy), /校验|版本/);
  }
  assert.equal(fs.existsSync(dest), false);
  fs.appendFileSync(file, '\n');
  assert.equal(backup.restoreFrom(root, bundle, { dryRun: true }).risks.logConflicts, 1);
  assert.throws(() => backup.restoreFrom(root, bundle), /预检/);
  fs.appendFileSync(file, '{"unfinished"');
  assert.throws(() => backup.writeSnapshot(root), /日志格式/);
  assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
});

test('repair only replays an exact event after interrupted Claim append, backs up first and is idempotent', async t => {
  const { root, raw, file, truncate } = await fixture(t);
  truncate();
  const before = fs.readFileSync(file, 'utf8');
  const plan = backup.reviewConsistency(root);
  assert.equal(plan.counts.repairable, 1);
  assert.equal(plan.counts.missingClaims, 1);
  assert.doesNotMatch(JSON.stringify(plan), /synthetic/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(backup.reviewConsistency(root, plan.digest).appended, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  const [saved] = backup.listBackups(root);
  assert.equal(JSON.parse(fs.readFileSync(saved.file)).files.claims, before);
  assert.equal(backup.reviewConsistency(root, plan.digest).conflict, true);
  const again = backup.reviewConsistency(root);
  assert.equal(backup.reviewConsistency(root, again.digest).appended, 0);
  assert.equal(backup.listBackups(root).length, 1);
});

test('foreign scope, tombstones, withdrawn facts, past versions and mismatched evidence veto repair', async t => {
  const { root, truncate, scope } = await fixture(t);
  const original = backup.collectSnapshot(root).files;
  truncate();
  const damaged = backup.collectSnapshot(root).files;
  const row = files => files.memories.sessions[scope].items[1];
  for (const mutate of [
    files => { row(files).origin.session = 'other'; },
    files => { row(files).quote = 'different'; },
    files => { row(files).state = 'deleted'; },
    files => { files.tombstones = { items: [{ s: scope, h: hashOf(row(files).text) }] }; },
    files => { files.corrections = [{ scope, oldText: row(files).text }]; },
    files => { files.contractEvents = ''; },
    files => { files.claims = ''; },
    files => { files.ledger = ''; },
    files => { files.claims = original.claims.replaceAll('"active"', '"retracted"'); },
  ]) {
    const copy = structuredClone(damaged);
    mutate(copy);
    assert.equal(backup.consistency(copy).counts.repairable, 0);
  }
});

test('a matching ledger and Claim orphan remains blocked and cannot generate a fact', async t => {
  const { root, dest, scope } = await fixture(t);
  const local = backup.collectSnapshot(root);
  local.files.memories.sessions[scope].items.pop();
  local.manifest = snapshot.manifest(local.files);
  const { counts } = backup.consistency(local.files);
  assert.equal(counts.orphanClaimOverlap, 1);
  assert.equal(counts.blockedClaims, 1);
  assert.equal(counts.repairable, 0);
  backup.restoreFrom(dest, local);
  assert.equal(backup.reviewConsistency(dest).counts.blockedClaims, 1);
});

test('only verified private bootstrap migrations preserve distinct storage and origin scopes', async t => {
  const { root, dest, scope } = await fixture(t);
  const bundle = backup.collectSnapshot(root);
  const files = bundle.files;
  files.memories.sessions['gui:whale'] = files.memories.sessions[scope];
  delete files.memories.sessions[scope];
  for (const f of files.memories.sessions['gui:whale'].items) {
    f.audience = 'owner';
    f.origin.chatType = 'private';
    f.origin.session = f.episode.session = 'test:u:old';
  }
  const change = (s, patch) => s.trim().split('\n').map(line => JSON.stringify({ ...JSON.parse(line), ...patch })).join('\n') + '\n';
  files.ledger = change(files.ledger, { scope: 'gui:whale', state: 'active', op: 'bootstrap' });
  files.claims = change(files.claims, { audience: 'owner', originScope: 'test:u:old' });
  const inspect = () => backup.restoreFrom(dest, { ...bundle, manifest: snapshot.manifest(files) }, { dryRun: true });
  assert.equal(inspect().safe, true);
  files.ledger = change(files.ledger, { op: 'add' });
  assert.equal(inspect().safe, false);
});

test('a v2 SQLite sidecar is required as a pair and verified before writes', async t => {
  const { root, dir, dest } = await fixture(t);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'bot.db'));
  db.exec('CREATE TABLE demo(id INTEGER PRIMARY KEY); INSERT INTO demo VALUES (1)');
  db.close();
  const file = backup.writeSnapshot(root);
  const side = file.slice(0, -5) + '.db';
  const data = fs.readFileSync(side);
  fs.unlinkSync(side);
  assert.throws(() => backup.restoreFromFile(dest, file), /配对/);
  fs.writeFileSync(side, Buffer.concat([data, Buffer.from('tampered')]));
  assert.throws(() => backup.restoreFromFile(dest, file), /校验/);
  assert.equal(fs.existsSync(dest), false);
  fs.writeFileSync(side, data);
  assert.equal(backup.restoreFromFile(dest, file).dbRestored, true);
  const restored = new DatabaseSync(path.join(dest, 'data', 'bot.db'), { readOnly: true });
  try { assert.equal(restored.prepare('SELECT id FROM demo').get().id, 1); }
  finally { restored.close(); }
});

test('a partial Claim log with no matching event cannot silently switch a restored store to incomplete recall', async t => {
  const { root, dest, truncate } = await fixture(t);
  truncate();
  const local = backup.collectSnapshot(root);
  local.files.contractEvents = '';
  local.manifest = snapshot.manifest(local.files);
  const report = backup.restoreFrom(dest, local, { dryRun: true });
  assert.equal(report.risks.incompleteClaimIndex, 1);
  assert.equal(report.safe, false);
  assert.equal(report.consistency.repairable, 0);
  assert.throws(() => backup.restoreFrom(dest, local), /预检/);
  assert.equal(fs.existsSync(dest), false);
});

test('restore rebuilds the exact missing tail in the same transaction only in an empty destination', async t => {
  const { root, dest, raw, truncate } = await fixture(t);
  truncate();
  const local = backup.collectSnapshot(root);
  assert.equal(backup.restoreFrom(root, local, { dryRun: true }).safe, false);
  const preview = backup.restoreFrom(dest, local, { dryRun: true });
  assert.equal(preview.rebuiltClaims, 1);
  assert.equal(fs.existsSync(dest), false);
  assert.equal(backup.restoreFrom(dest, local).rebuiltClaims, 1);
  assert.equal(fs.readFileSync(path.join(dest, 'data', 'memory-claims.jsonl'), 'utf8'), raw);
  assert.equal(backup.reviewConsistency(dest).counts.missingClaims, 0);
});
