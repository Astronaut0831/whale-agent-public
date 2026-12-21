'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('./memories');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-delete-'));
}

test('soft delete sets a 7-day purge window and restore clears it', async () => {
  const dir = tmpDir();
  try {
    memories.setDataDir(dir);
    await memories.addMany('gui:whale', ['主人喜欢蓝色'], { source: 'manual' });
    const item = memories.listFacts('gui:whale').find((x) => x.text === '主人喜欢蓝色');
    const removed = memories.removeAt('gui:whale', item.id);
    assert.equal(removed.state, 'deleted');
    assert.ok(removed.purgeAt > removed.deletedAt);
    assert.equal(removed.purgeAt - removed.deletedAt, memories.DELETE_WINDOW_MS);
    const restored = memories.restore('gui:whale', item.id);
    assert.equal(restored.state, 'active');
    assert.equal(restored.purgeAt, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('expired delete scrubs text and cannot restore', async () => {
  const dir = tmpDir();
  try {
    memories.setDataDir(dir);
    await memories.addMany('gui:whale', ['主人喜欢深蓝色'], { source: 'manual' });
    const item = memories.listFacts('gui:whale').find((x) => x.text === '主人喜欢深蓝色');
    memories.removeAt('gui:whale', item.id);
    const n = memories.purgeExpiredDeletes({ now: Date.now() + memories.DELETE_WINDOW_MS + 1000 });
    assert.equal(n, 1);
    const purged = memories.detail('gui:whale', item.id);
    assert.equal(purged.text, '');
    assert.equal(purged.redactedText, true);
    assert.equal(purged.vector, null);
    assert.equal(memories.restore('gui:whale', item.id), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('capacity pressure preserves active rows and undo, and filtered inputs retain their own evidence', async (t) => {
  const dir = tmpDir();
  try {
    memories.setDataDir(dir);
    const scope = 'gui:whale';
    const items = Array.from({ length: 600 }, (_, i) => ({ id: String(i) + 'a', text: '样本记录' + i, state: 'active' }));
    fs.writeFileSync(path.join(dir, 'memories.json'), JSON.stringify({ sessions: { [scope]: { items } } }));
    memories.removeAt(scope, '0a');
    t.mock.method(require('./embed'), 'embedTexts', async () => []);
    await memories.addMany(scope, ['样本记录0', '短', '不同记录甲乙', '另一记录丙丁'], {
      evidences: [{ quote: 'blocked' }, {}, { quote: 'correct A' }, { quote: 'correct B' }],
      audiences: ['owner', 'owner', 'scope', 'scope'],
    });
    const list = memories.listFacts(scope);
    assert.equal(list.length, 601);
    assert.deepEqual(list.slice(-2).map(x => [x.quote, x.audience]), [['correct A', 'scope'], ['correct B', 'scope']]);
    assert.equal(memories.pruneSuperseded(scope, 0, 0), 0);
    assert.equal(memories.restore(scope, '0a').state, 'active');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an embedding await cannot overwrite a concurrent deletion or reinsert suppressed text', async (t) => {
  const dir = tmpDir();
  try {
    memories.setDataDir(dir);
    const scope = 'gui:whale';
    const text = '旧内容等待删除';
    const seed = () => fs.writeFileSync(path.join(dir, 'memories.json'),
      JSON.stringify({ sessions: { [scope]: { items: [{ id: 'a', text, state: 'active', origin: { session: scope } }] } } }));
    const removeDuringEmbed = async () => {
      memories.removeAt(scope, 'a');
      return [[1, 0]];
    };
    t.mock.method(require('./embed'), 'embedTexts', removeDuringEmbed);
    seed();
    assert.equal((await memories.addMany(scope, [text])).added, 0);
    assert.equal(memories.listFacts(scope).length, 0);
    seed();
    const result = await memories.backfillEmbeddings({ embedImpl: removeDuringEmbed });
    assert.equal(result.skipped, 1);
    assert.equal(memories.listFacts(scope).length, 0);
    seed();
    assert.deepEqual((await memories.blockForAudience(scope, text)).items, []);
    assert.equal(memories.listFacts(scope).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
