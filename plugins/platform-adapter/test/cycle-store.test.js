import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCycleStore } from '../lib/cycle-store.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cycles-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

function sampleCycle(over = {}) {
  return {
    key: 'k',
    cycleId: 'c1',
    version: 2,
    status: 'generating',
    snapshot: [],
    deliveredBubbleIds: [],
    ...over,
  };
}

test('cycle store survives reload', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const store = createCycleStore({ file });
    store.save({ key: 'k', cycleId: 'c1', version: 2, status: 'generating', snapshot: [], deliveredBubbleIds: [] });
    const again = createCycleStore({ file });
    assert.equal(again.load('k').version, 2);
    assert.equal(again.list().length, 1);
  } finally {
    cleanup(dir);
  }
});

test('missing file loads as an empty store', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const store = createCycleStore({ file });
    assert.equal(store.load('k'), null);
    assert.deepEqual(store.list(), []);
    assert.equal(store.remove('k'), false);
  } finally {
    cleanup(dir);
  }
});

test('remove persists across reload and only removes the requested key', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const store = createCycleStore({ file });
    store.save(sampleCycle({ key: 'wechat:u1', cycleId: 'c1' }));
    store.save(sampleCycle({ key: 'wechat:u2', cycleId: 'c2' }));
    assert.equal(store.remove('wechat:u1'), true);
    assert.equal(store.remove('wechat:u1'), false);

    const again = createCycleStore({ file });
    assert.equal(again.load('wechat:u1'), null);
    assert.equal(again.load('wechat:u2').cycleId, 'c2');
    assert.deepEqual(again.list().map((c) => c.key), ['wechat:u2']);
  } finally {
    cleanup(dir);
  }
});

test('save overwrites one key without duplicating or dropping other cycles', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const store = createCycleStore({ file });
    store.save(sampleCycle({ key: 'g', version: 1 }));
    store.save(sampleCycle({ key: 'h', version: 7 }));
    store.save(sampleCycle({ key: 'g', version: 3 }));

    const loaded = createCycleStore({ file });
    assert.equal(loaded.list().length, 2);
    assert.equal(loaded.load('g').version, 3);
    assert.equal(loaded.load('h').version, 7);
  } finally {
    cleanup(dir);
  }
});

test('save is atomic, creates the directory, and leaves no tmp file', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'nested', 'deeper', 'cycles.json');
  try {
    const store = createCycleStore({ file });
    store.save(sampleCycle());

    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['cycles.json']);
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    assert.deepEqual(Object.keys(parsed), ['cycles']);
    assert.equal(parsed.cycles.k.cycleId, 'c1');
    assert.equal(fs.existsSync(file + '.tmp'), false);
  } finally {
    cleanup(dir);
  }
});

test('a corrupt file reads as empty and the next save repairs it', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    fs.writeFileSync(file, '{not json', 'utf8');
    const store = createCycleStore({ file });
    assert.equal(store.load('k'), null);
    assert.deepEqual(store.list(), []);

    store.save(sampleCycle());
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(parsed.cycles.k.version, 2);
  } finally {
    cleanup(dir);
  }
});

test('malformed shapes read as empty instead of throwing', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const store = createCycleStore({ file });
    for (const content of ['null', '[]', '{}', '{"cycles":[]}', '{"cycles":null}', '{"cycles":{"a":null}}']) {
      fs.writeFileSync(file, content, 'utf8');
      assert.deepEqual(store.list(), [], content);
      assert.equal(store.load('a'), null, content);
    }
  } finally {
    cleanup(dir);
  }
});

test('deliveredBubbleIds Set is persisted as an array without mutating the input', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const store = createCycleStore({ file });
    const cycle = sampleCycle({ deliveredBubbleIds: new Set(['b1', 'b2']) });
    store.save(cycle);

    assert.equal(cycle.deliveredBubbleIds instanceof Set, true);
    assert.equal(cycle.deliveredBubbleIds.size, 2);
    assert.deepEqual(store.load('k').deliveredBubbleIds, ['b1', 'b2']);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).cycles.k.deliveredBubbleIds, ['b1', 'b2']);
  } finally {
    cleanup(dir);
  }
});

test('full cycle payload round-trips and returned objects are not shared', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const cycle = sampleCycle({
      platform: 'wechat',
      chatId: 'u1',
      chatType: 'private',
      snapshot: [{ platform: 'wechat', chatId: 'u1', messageId: 'm1', text: 'hi', ts: 123, images: [], atMe: false }],
      anchorMessageId: 'm1',
      bubbles: [{ id: 'o1', cycleId: 'c1', bubbleIndex: 0 }],
      createdAt: 111,
      startedAt: 222,
    });
    const store = createCycleStore({ file });
    store.save(cycle);
    assert.deepEqual(store.load('k'), cycle);

    const first = store.load('k');
    first.version = 99;
    first.snapshot.push({ text: 'mutated' });
    assert.deepEqual(store.load('k'), cycle);
  } finally {
    cleanup(dir);
  }
});

test('two store instances see each other writes without a stale cache', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const storeA = createCycleStore({ file });
    const storeB = createCycleStore({ file });
    storeA.save(sampleCycle({ key: 'wechat:u1' }));
    assert.equal(storeB.load('wechat:u1').key, 'wechat:u1');
    storeB.save(sampleCycle({ key: 'qq:42' }));
    assert.deepEqual(storeA.list().map((c) => c.key).sort(), ['qq:42', 'wechat:u1']);
  } finally {
    cleanup(dir);
  }
});

test('save and construction reject invalid input', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    assert.throws(() => createCycleStore(), /file is required/);
    assert.throws(() => createCycleStore({}), /file is required/);
    const store = createCycleStore({ file });
    assert.throws(() => store.save(), /cycle must be an object/);
    assert.throws(() => store.save(null), /cycle must be an object/);
    assert.throws(() => store.save([]), /cycle must be an object/);
    assert.throws(() => store.save({ cycleId: 'c1' }), /cycle.key is required/);
    assert.equal(store.load(), null);
    assert.equal(store.load(''), null);
    assert.equal(store.remove(''), false);
  } finally {
    cleanup(dir);
  }
});

test('a write failure is swallowed so the adapter keeps running', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    fs.mkdirSync(file); // 让目标路径本身是目录，rename 必失败
    const store = createCycleStore({ file });
    assert.doesNotThrow(() => store.save(sampleCycle()));
    assert.equal(store.load('k'), null);
  } finally {
    cleanup(dir);
  }
});
