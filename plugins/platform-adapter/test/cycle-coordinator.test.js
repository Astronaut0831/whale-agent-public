import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCycleCoordinator, cycleKey } from '../lib/cycle-coordinator.js';
import { createCycleStore } from '../lib/cycle-store.js';

let seq = 0;

function msg(text, over = {}) {
  seq += 1;
  return {
    platform: 'wechat',
    chatId: 'u1',
    chatType: 'private',
    senderId: 's1',
    senderName: 'A',
    messageId: `m${seq}`,
    text,
    ts: 1700000000000 + seq,
    images: [],
    atMe: false,
    replyToBot: false,
    ...over,
  };
}

const K = 'wechat:u1';

/**
 * In-memory CycleStore lookalike that actually persists between loads and
 * asserts the coordinator never saves a keyless cycle. Values are cloned on
 * both sides so a caller cannot accidentally mutate persisted state.
 */
function memoryStore() {
  const cycles = new Map();
  return {
    cycles,
    load(key) {
      const found = cycles.get(String(key));
      return found ? structuredClone(found) : null;
    },
    save(cycle) {
      assert.ok(cycle && typeof cycle === 'object', 'save requires a cycle object');
      assert.ok(String(cycle.key || '').length > 0, 'cycle.key must be non-empty');
      cycles.set(String(cycle.key), structuredClone(cycle));
      return String(cycle.key);
    },
    list() {
      return [...cycles.values()].map((cycle) => structuredClone(cycle));
    },
    remove(key) {
      return cycles.delete(String(key));
    },
  };
}

function makeCoordinator({ store = memoryStore(), ...over } = {}) {
  return {
    store,
    c: createCycleCoordinator({ store, settleMs: 0, now: () => 100, ...over }),
  };
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cycle-coordinator-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

test('cycleKey is platform + chatId and normalizes the platform', () => {
  assert.equal(cycleKey(msg('A')), K);
  assert.equal(cycleKey({ platform: 'QQ', chatId: 42 }), 'qq:42');
  assert.equal(cycleKey({ chatId: 'u2' }), 'wechat:u2');
});

test('new message during generation discards output and requeues the snapshot', () => {
  const { c, store } = makeCoordinator();

  const first = c.ingest(msg('A'));
  assert.deepEqual(first, { key: K, version: 1, shouldArmTimer: true });

  const cycle = c.start(K);
  assert.equal(cycle.key, K);
  assert.equal(cycle.status, 'generating');
  assert.equal(cycle.startedVersion, 1);
  assert.equal(c.start(K), null, 'a second start while generating is refused');

  const second = c.ingest(msg('B'));
  assert.equal(second.version, 2);
  assert.equal(second.shouldArmTimer, false, 'an in-flight generation must not arm another timer');

  const result = c.complete(K, cycle.cycleId, { bubbles: ['old'] });
  assert.equal(result.action, 'discard');
  assert.equal(result.cycle.status, 'collecting');

  const status = c.status(K);
  assert.equal(status.version, 2);
  assert.deepEqual(status.snapshot.map((x) => x.text), ['A', 'B']);
  assert.ok(store.cycles.has(K), 'the coordinator persists the requeued snapshot');

  const next = c.start(K);
  assert.equal(next.status, 'generating');
  assert.deepEqual(next.snapshot.map((x) => x.text), ['A', 'B']);
  assert.equal(next.startedVersion, 2);
});

test('partial delivery keeps only messages that arrived after the published output', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  const cycle = c.start(K);

  const done = c.complete(K, cycle.cycleId, { bubbles: ['b1', 'b2'] });
  assert.equal(done.action, 'publish');
  assert.equal(done.cycle.status, 'publishing');

  assert.deepEqual(c.ackBubbles(K, ['b1']), { delivered: 1, remaining: 1 });
  assert.equal(c.status(K).status, 'publishing');

  c.ingest(msg('B'));
  const status = c.status(K);
  assert.equal(status.snapshot.map((x) => x.text).join(','), 'B');
  assert.equal(status.status, 'collecting');
  assert.equal(status.version, 2);
});

test('acking every bubble closes the cycle and clears the answered snapshot', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  const cycle = c.start(K);
  c.complete(K, cycle.cycleId, { bubbles: ['b1', 'b2'] });

  assert.deepEqual(c.ackBubbles(K, ['b1']), { delivered: 1, remaining: 1 });
  assert.deepEqual(c.ackBubbles(K, ['b2']), { delivered: 2, remaining: 0 });

  const status = c.status(K);
  assert.equal(status.status, 'idle');
  assert.deepEqual(status.snapshot, []);
  assert.equal(status.remainingBubbles, 0);
});

test('rejected admissions do not change version, arm a timer, or create a cycle', () => {
  const { c, store } = makeCoordinator();

  const rejected = c.ingest(msg('闲聊'), { admitted: false });
  assert.deepEqual(rejected, { key: K, version: 0, shouldArmTimer: false });
  assert.equal(store.cycles.has(K), false);
  assert.equal(c.status(K).version, 0);

  c.ingest(msg('鲸鲸在吗'));
  const rejectedAgain = c.ingest(msg('闲聊2'), { admitted: false });
  assert.deepEqual(rejectedAgain, { key: K, version: 1, shouldArmTimer: false });
  assert.equal(c.status(K).version, 1);
});

test('start refuses when blocked or when a generation/publish is in flight', () => {
  const { c } = makeCoordinator();
  assert.equal(c.start(K), null, 'no pending cycle');

  c.ingest(msg('A'));
  assert.equal(c.start(K, { canStart: false }), null);

  const cycle = c.start(K);
  assert.ok(cycle);
  assert.equal(c.start(K), null, 'generation in flight');

  c.complete(K, cycle.cycleId, { bubbles: ['b1'] });
  assert.equal(c.status(K).status, 'publishing');
  assert.equal(c.start(K), null, 'publishing in flight');

  c.ackBubbles(K, ['b1']);
  assert.equal(c.start(K), null, 'nothing pending after the answer was delivered');
});

test('anchorMessageId tracks the latest admitted message and stays quotable at publish', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A', { messageId: 'mA' }));
  c.ingest(msg('B', { messageId: 'mB' }));

  const cycle = c.start(K);
  assert.equal(cycle.anchorMessageId, 'mB');

  const published = c.complete(K, cycle.cycleId, { bubbles: ['ok'] }).cycle;
  assert.equal(published.anchorMessageId, 'mB');
  const anchor = published.snapshot.find((x) => x.messageId === published.anchorMessageId);
  assert.equal(anchor.text, 'B');
});

test('an empty output publishes and leaves an idle cycle instead of getting stuck', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  const cycle = c.start(K);

  const done = c.complete(K, cycle.cycleId, { bubbles: [] });
  assert.equal(done.action, 'publish');
  assert.equal(c.status(K).status, 'idle');
  assert.deepEqual(c.status(K).snapshot, []);
});

test('a second complete for a published cycle is discarded instead of publishing twice', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  const cycle = c.start(K);
  assert.equal(c.complete(K, cycle.cycleId, { bubbles: ['first'] }).action, 'publish');

  const late = c.complete(K, cycle.cycleId, { bubbles: ['second'] });
  assert.equal(late.action, 'discard');
  assert.equal(c.status(K).status, 'publishing');

  c.ackBubbles(K, ['first']);
  assert.equal(c.status(K).status, 'idle');
});

test('a late complete from an older cycle cannot publish over a newer cycle', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  const first = c.start(K);
  c.ingest(msg('B'));
  assert.equal(c.complete(K, first.cycleId, { bubbles: ['old'] }).action, 'discard');

  const second = c.start(K);
  assert.ok(second);

  const late = c.complete(K, first.cycleId, { bubbles: ['old'] });
  assert.equal(late.action, 'discard');
  assert.equal(late.cycle.cycleId, second.cycleId);
  assert.equal(c.status(K).status, 'generating');

  const done = c.complete(K, second.cycleId, { bubbles: ['new'] });
  assert.equal(done.action, 'publish');
});

test('interrupt invalidates an in-flight generation so its output is discarded', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  const cycle = c.start(K);

  const result = c.interrupt(K, msg('external', { platform: 'gui' }));
  assert.equal(result.action, 'discard');
  assert.equal(result.version, 1);

  const done = c.complete(K, cycle.cycleId, { bubbles: ['old'] });
  assert.equal(done.action, 'discard');
  assert.equal(c.status(K).status, 'collecting');
  assert.equal(c.status(K).snapshot.length, 1);
});

test('interrupt during publishing requeues when nothing was sent and finishes when part was sent', () => {
  const nothingSent = makeCoordinator();
  nothingSent.c.ingest(msg('A'));
  let cycle = nothingSent.c.start(K);
  nothingSent.c.complete(K, cycle.cycleId, { bubbles: ['b1', 'b2'] });

  assert.equal(nothingSent.c.interrupt(K, msg('external', { platform: 'gui' })).action, 'discard');
  assert.equal(nothingSent.c.status(K).status, 'collecting');
  assert.deepEqual(nothingSent.c.status(K).snapshot.map((x) => x.text), ['A']);

  const partlySent = makeCoordinator();
  partlySent.c.ingest(msg('A'));
  cycle = partlySent.c.start(K);
  partlySent.c.complete(K, cycle.cycleId, { bubbles: ['b1', 'b2'] });
  partlySent.c.ackBubbles(K, ['b1']);

  assert.equal(partlySent.c.interrupt(K, msg('external', { platform: 'gui' })).action, 'discard');
  assert.equal(partlySent.c.status(K).status, 'idle');
  assert.deepEqual(partlySent.c.status(K).snapshot, []);
});

test('interrupt on an idle cycle is a no-op', () => {
  const { c } = makeCoordinator();
  assert.deepEqual(c.interrupt(K, msg('external')), { version: 0, action: 'keep' });
  c.ingest(msg('A'));
  assert.deepEqual(c.interrupt(K, msg('external')), { version: 1, action: 'keep' });
});

test('successive acks accumulate instead of overwriting newer delivered ids', () => {
  const { c, store } = makeCoordinator();
  c.ingest(msg('A'));
  const cycle = c.start(K);
  c.complete(K, cycle.cycleId, { bubbles: ['b1', 'b2', 'b3'] });

  c.ackBubbles(K, ['b1']);
  c.ackBubbles(K, ['b2']);
  c.ackBubbles(K, ['b3']);

  const saved = store.load(K);
  assert.equal(saved.deliveredBubbleIds instanceof Set, true);
  assert.deepEqual([...saved.deliveredBubbleIds].sort(), ['b1', 'b2', 'b3']);
  assert.equal(c.status(K).status, 'idle');
});

test('delivered ids survive a real CycleStore reload and hydrate as a Set', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const first = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 1000 });
    first.ingest(msg('A', { messageId: 'm1' }));
    const cycle = first.start(K);
    assert.equal(first.complete(K, cycle.cycleId, { bubbles: ['b1', 'b2'] }).action, 'publish');

    const second = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 2000 });
    assert.deepEqual(second.ackBubbles(K, ['b1']), { delivered: 1, remaining: 1 });
    const afterAck = second.status(K);
    assert.equal(afterAck.deliveredBubbleIds instanceof Set, true);
    assert.equal(afterAck.deliveredBubbleIds.has('b1'), true);

    const third = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 3000 });
    const reloaded = third.status(K);
    assert.equal(reloaded.version, 1);
    assert.equal(reloaded.status, 'publishing');
    assert.equal(reloaded.deliveredBubbleIds instanceof Set, true);
    assert.equal(reloaded.deliveredBubbleIds.has('b1'), true);
    assert.equal(reloaded.deliveredBubbleIds.has('b2'), false);
    assert.equal(reloaded.remainingBubbles, 1);

    assert.deepEqual(third.ackBubbles(K, ['b2']), { delivered: 2, remaining: 0 });
    assert.equal(third.status(K).status, 'idle');
    assert.deepEqual(third.status(K).snapshot, []);

    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(raw.cycles[K].deliveredBubbleIds.sort(), ['b1', 'b2']);
  } finally {
    cleanup(dir);
  }
});

test('pending snapshot and version survive restart so a discarded generation can re-run', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const first = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 1000 });
    first.ingest(msg('A', { messageId: 'm1' }));
    const cycle = first.start(K);
    first.ingest(msg('B', { messageId: 'm2' }));
    assert.equal(first.complete(K, cycle.cycleId, { bubbles: ['old'] }).action, 'discard');

    const second = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 2000 });
    const status = second.status(K);
    assert.equal(status.version, 2);
    assert.equal(status.status, 'collecting');
    assert.deepEqual(status.snapshot.map((x) => x.text), ['A', 'B']);

    const restarted = second.start(K);
    assert.ok(restarted);
    assert.equal(restarted.startedVersion, 2);
    assert.deepEqual(restarted.snapshot.map((x) => x.text), ['A', 'B']);
  } finally {
    cleanup(dir);
  }
});

test('a generation persisted by a crashed adapter can be explicitly discarded and re-run', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'cycles.json');
  try {
    const beforeCrash = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 1000 });
    beforeCrash.ingest(msg('A', { messageId: 'm1' }));
    const cycle = beforeCrash.start(K);
    assert.equal(cycle.status, 'generating');

    // 重启后没有 generation 在跑，但状态仍是 generating；start 拒绝再开一份。
    const afterRestart = createCycleCoordinator({ store: createCycleStore({ file }), settleMs: 0, now: () => 2000 });
    assert.equal(afterRestart.status(K).status, 'generating');
    assert.equal(afterRestart.start(K), null);

    // 显式恢复路径：先打断，再让迟到的 complete 走 discard（保留 snapshot），随后可重跑。
    assert.equal(afterRestart.interrupt(K, {}).action, 'discard');
    const discarded = afterRestart.complete(K, cycle.cycleId, { bubbles: ['lost'] });
    assert.equal(discarded.action, 'discard');
    assert.equal(afterRestart.status(K).status, 'collecting');
    assert.deepEqual(afterRestart.status(K).snapshot.map((x) => x.text), ['A']);

    const rerun = afterRestart.start(K);
    assert.ok(rerun);
    assert.equal(rerun.startedVersion, 1);
  } finally {
    cleanup(dir);
  }
});

test('cycles are isolated by platform even with the same chatId', () => {
  const { c } = makeCoordinator();
  c.ingest(msg('A'));
  c.ingest(msg('QQ A', { platform: 'qq', chatId: 'u1', chatType: 'private' }));

  assert.equal(c.status(K).version, 1);
  assert.equal(c.status('qq:u1').version, 1);
  assert.equal(c.start(K).snapshot[0].text, 'A');
  assert.equal(c.start('qq:u1').snapshot[0].text, 'QQ A');
});

test('status exposes settle and max-collect deadlines without running a timer', () => {
  let clock = 1000;
  const { c } = makeCoordinator({ settleMs: 50, maxCollectMs: 200, now: () => clock });

  clock = 1000;
  c.ingest(msg('A'));
  clock = 1040;
  c.ingest(msg('B'));

  const status = c.status(K);
  assert.equal(status.collectStartedAt, 1000);
  assert.equal(status.lastIngestAt, 1040);
  assert.equal(status.settleAt, 1090);
  assert.equal(status.collectDeadline, 1200);

  clock = 1250;
  assert.equal(c.status(K).status, 'collecting');
  assert.equal(c.start(K).snapshot.length, 2);
});

test('constructor requires a store and exposes normalized timing options', () => {
  assert.throws(() => createCycleCoordinator(), /store/);
  assert.throws(() => createCycleCoordinator({}), /store/);

  const c = createCycleCoordinator({ store: memoryStore() });
  assert.equal(c.settleMs, 300);
  assert.equal(c.maxCollectMs, 2000);

  const custom = createCycleCoordinator({ store: memoryStore(), settleMs: 0, maxCollectMs: 50 });
  assert.equal(custom.settleMs, 0);
  assert.equal(custom.maxCollectMs, 50);
});
