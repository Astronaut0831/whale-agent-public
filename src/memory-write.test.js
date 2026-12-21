'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const memories = require('./memories');
const writer = require('./contract-writer');

test('ordinary writes roll back all materializations on a late rename failure', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-write-'));
  const enabled = writer.enabled();
  memories.setDataDir(dir);
  writer.setEnabled(true);
  t.after(() => {
    writer.setEnabled(enabled);
    memories.setDataDir(path.join(__dirname, '..', 'data'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const scope = 'gui:whale';
  const text = '主人喜欢喝咖啡';
  const add = () => memories.addMany(scope, [text], { evidences: [{ quote: text }] });
  const bytes = () => fs.readdirSync(dir).filter(f => /^(memories|fact-ledger|memory-|tombstones)/.test(f))
    .map(f => [f, fs.readFileSync(path.join(dir, f))]);
  const rename = fs.renameSync;
  let fail;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(from) === fail + '.new') throw Error('injected');
    return rename(from, to);
  });
  async function rollback(target, op) {
    fail = target;
    const before = bytes();
    await assert.rejects(async () => op(), /injected/);
    assert.deepEqual(bytes(), before);
    assert.equal(fs.existsSync(path.join(dir, '.memory-restore')), false);
    fail = '';
  }
  await rollback('memory-claims.jsonl', add);
  assert.equal((await add()).added, 1);
  const { id } = memories.listFacts(scope)[0];
  await rollback('memories.json', add);
  await rollback('tombstones.json', () => memories.removeByText(scope, text));
  await rollback('tombstones.json', () => memories.removeAt(scope, id, { hard: true }));
  const removed = memories.removeAt(scope, id);
  await rollback('memories.json', () => memories.restore(scope, id));
  await rollback('memories.json', () => memories.purgeExpiredDeletes({ now: removed.purgeAt + 1 }));
  assert.equal(memories.restore(scope, id).state, 'active');
  for (const name of ['tombstones.json', 'memory-corrections.json']) {
    const file = path.join(dir, name);
    const original = fs.existsSync(file) ? fs.readFileSync(file) : '[]';
    fs.writeFileSync(file, '{bad');
    const snapshot = bytes();
    await assert.rejects(add);
    assert.deepEqual(bytes(), snapshot);
    fs.writeFileSync(file, original);
  }
  fs.appendFileSync(path.join(dir, 'fact-ledger.jsonl'), '{bad');
  const before = bytes();
  assert.throws(() => memories.removeAt(scope, id));
  assert.deepEqual(bytes(), before);
});
