import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import atomic from '../../../src/atomic-write.js';
import {
  setOutboxFile,
  enqueue,
  enqueueMany,
  take,
  ack,
  deadItems,
  resetSending,
  cancelUnsent,
  deliveredIdsForCycle,
} from '../lib/outbox.js';

function tmpBox(prefix = 'whale-outbox-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  setOutboxFile(path.join(dir, 'outbox.json'));
  return dir;
}

function readItems(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'outbox.json'), 'utf8')).items;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

test('enqueue stores cycle metadata and take returns it', () => {
  const dir = tmpBox();
  try {
    const id = enqueue({
      chatId: 'u1',
      chatType: 'private',
      text: 'a',
      cycleId: 'c1',
      cycleVersion: 2,
      chatKey: 'wechat:u1',
      bubbleIndex: 0,
    });
    const items = take(10, 'wechat');
    assert.equal(items.length, 1);
    assert.equal(items[0].id, id);
    assert.equal(items[0].cycleId, 'c1');
    assert.equal(items[0].cycleVersion, 2);
    assert.equal(items[0].chatKey, 'wechat:u1');
    assert.equal(items[0].bubbleIndex, 0);
  } finally {
    cleanup(dir);
  }
});

test('cancelUnsent only removes pending cycle bubbles', () => {
  const dir = tmpBox();
  try {
    const id1 = enqueue({ chatId: 'u', cycleId: 'c1', cycleVersion: 1, chatKey: 'k', bubbleIndex: 0, text: 'a' });
    const id2 = enqueue({ chatId: 'u', cycleId: 'c2', cycleVersion: 1, chatKey: 'k', bubbleIndex: 0, text: 'b' });

    assert.deepEqual(cancelUnsent('k', 'c1'), { canceled: 1 });
    assert.equal(ack([id2]).removed, 1);
    assert.equal(ack([id1]).removed, 0);
  } finally {
    cleanup(dir);
  }
});

test('cancelUnsent never removes sending or legacy items', () => {
  const dir = tmpBox();
  try {
    const sendingId = enqueue({
      chatId: 'u',
      text: 'inflight',
      cycleId: 'c1',
      cycleVersion: 1,
      chatKey: 'k',
      bubbleIndex: 0,
    });
    assert.deepEqual(take(1, 'wechat').map((x) => x.id), [sendingId]);

    const legacyId = enqueue({ chatId: 'u', text: 'legacy' });
    assert.deepEqual(cancelUnsent('k', 'c1'), { canceled: 0 });
    assert.deepEqual(cancelUnsent('', ''), { canceled: 0 });

    const items = readItems(dir);
    assert.deepEqual(items.map((x) => x.id), [sendingId, legacyId]);
    assert.equal(items[0].status, 'sending');
    assert.equal(items[1].status, 'pending');
  } finally {
    cleanup(dir);
  }
});

test('ack returns cycle metadata with chatKey for each removed item', () => {
  const dir = tmpBox();
  try {
    const id0 = enqueue({
      chatId: 'u',
      cycleId: 'c1',
      cycleVersion: 1,
      chatKey: 'wechat:u',
      bubbleIndex: 0,
      text: 'a',
    });
    const id1 = enqueue({
      chatId: 'u',
      cycleId: 'c1',
      cycleVersion: 1,
      chatKey: 'wechat:u',
      bubbleIndex: 1,
      text: 'b',
    });

    const first = ack([id0]);
    assert.equal(first.removed, 1);
    assert.deepEqual(first.acked, [
      { id: id0, cycleId: 'c1', chatKey: 'wechat:u', bubbleIndex: 0 },
    ]);

    const second = ack([id1]);
    assert.equal(second.removed, 1);
    assert.deepEqual(second.acked, [
      { id: id1, cycleId: 'c1', chatKey: 'wechat:u', bubbleIndex: 1 },
    ]);
  } finally {
    cleanup(dir);
  }
});

test('ack keeps legacy items without cycle fields', () => {
  const dir = tmpBox();
  try {
    const id = enqueue({ chatId: 'u', text: 'legacy' });
    const result = ack([id]);
    assert.equal(result.removed, 1);
    assert.deepEqual(result.acked, [
      { id, cycleId: '', chatKey: '', bubbleIndex: -1 },
    ]);
  } finally {
    cleanup(dir);
  }
});

test('ack(ok=false) requeues and reports no delivered ids', () => {
  const dir = tmpBox();
  try {
    const id = enqueue({
      chatId: 'u',
      cycleId: 'c1',
      cycleVersion: 1,
      chatKey: 'wechat:u',
      bubbleIndex: 0,
      text: 'a',
    });
    take(1, 'wechat');

    const result = ack([id], false);
    assert.equal(result.removed, 0);
    assert.deepEqual(result.acked, []);

    const items = readItems(dir);
    assert.equal(items.length, 1);
    assert.equal(items[0].status, 'pending');
  } finally {
    cleanup(dir);
  }
});

test('stale ack from an older cycle is not delivered to the newer cycle', () => {
  const dir = tmpBox();
  try {
    const oldId = enqueue({
      chatId: 'u',
      cycleId: 'c1',
      cycleVersion: 1,
      chatKey: 'wechat:u',
      bubbleIndex: 0,
      text: 'old',
    });
    const newId = enqueue({
      chatId: 'u',
      cycleId: 'c2',
      cycleVersion: 2,
      chatKey: 'wechat:u',
      bubbleIndex: 0,
      text: 'new',
    });

    // c2 has already started when the delayed ack for c1 arrives.
    const stale = ack([oldId]);
    assert.equal(stale.removed, 1);
    assert.deepEqual(
      deliveredIdsForCycle(stale.acked, { cycleId: 'c2', chatKey: 'wechat:u' }),
      [],
    );
    assert.deepEqual(
      deliveredIdsForCycle(stale.acked, { cycleId: 'c1', chatKey: 'wechat:u' }),
      [oldId],
    );

    // A matching ack still reaches its own cycle.
    const current = ack([newId]);
    assert.deepEqual(
      deliveredIdsForCycle(current.acked, { cycleId: 'c2', chatKey: 'wechat:u' }),
      [newId],
    );
  } finally {
    cleanup(dir);
  }
});

test('enqueue preserves replyTo for quoted sends', () => {
  const dir = tmpBox();
  try {
    enqueue({ chatId: 'u1', chatType: 'private', text: 'quote this', replyTo: 'msg-123' });
    assert.equal(readItems(dir)[0].replyTo, 'msg-123');
  } finally { cleanup(dir); }
});

test('legacy reset requeues only WeChat entries, including entries without platform', () => {
  const dir = tmpBox();
  try {
    const now = Date.now();
    const qq = { id: 'qq', platform: 'qq', status: 'sending', takenAt: now - 60000 };
    fs.writeFileSync(path.join(dir, 'outbox.json'), JSON.stringify({ items: [
      { id: 'legacy', status: 'sending', takenAt: now },
      { id: 'wx-expired', platform: 'wechat', status: 'sending', takenAt: now - 60000 },
      qq,
    ] }));
    const reset = resetSending();
    assert.equal(reset.revived, 1);
    assert.equal(reset.dropped, 1);
    assert.equal(reset.failed[0].id, 'wx-expired');
    assert.equal(readItems(dir)[0].status, 'pending');
    assert.deepEqual(readItems(dir)[1], qq);
    assert.equal(deadItems()[0].id, 'wx-expired');
    assert.equal(resetSending('qq').dropped, 1);
    assert.deepEqual(readItems(dir).map(({ id }) => id), ['legacy']);
  } finally {
    cleanup(dir);
  }
});

test('failed queue writes preserve both active items and legacy dead letters', (t) => {
  const dir = tmpBox();
  try {
    const file = path.join(dir, 'outbox.json');
    const legacyDead = path.join(dir, 'outbox-dead.json');
    const active = { id: 'active', status: 'sending', attempts: 3 };
    fs.writeFileSync(file, JSON.stringify({ items: [active] }));
    fs.writeFileSync(legacyDead, JSON.stringify({ items: [{ id: 'legacy-dead' }] }));
    assert.deepEqual(deadItems().map(({ id }) => id), ['legacy-dead']);

    const write = t.mock.method(atomic, 'writeFileAtomic', () => {
      throw Object.assign(new Error('test disk full'), { code: 'ENOSPC' });
    });
    assert.throws(() => enqueue({ chatId: 'u' }), { code: 'ENOSPC' });
    assert.throws(() => ack(['active'], false), { code: 'ENOSPC' });
    assert.deepEqual(readItems(dir), [active]);
    assert.deepEqual(deadItems().map(({ id }) => id), ['legacy-dead']);

    write.mock.restore();
    assert.equal(ack(['active'], false).removed, 1);
    assert.equal(readItems(dir).length, 0);
    assert.deepEqual(deadItems().map(({ id }) => id), ['active', 'legacy-dead']);
    assert.deepEqual(JSON.parse(fs.readFileSync(legacyDead, 'utf8')).items, [{ id: 'legacy-dead' }]);
  } finally {
    cleanup(dir);
  }
});

test('an invalid outbox is preserved and rejected for reads and writes', () => {
  const dir = tmpBox();
  try {
    const file = path.join(dir, 'outbox.json');
    const invalid = '{"items":';
    fs.writeFileSync(file, invalid);
    assert.throws(() => take(), /outbox read failed/);
    assert.throws(() => enqueue({ chatId: 'u' }), /outbox read failed/);
    assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  } finally {
    cleanup(dir);
  }
});

test('queue pressure rejects the entire new batch and preserves accepted work', () => {
  const dir = tmpBox();
  try {
    const batch = Array.from({ length: 199 }, () => ({ chatId: 'u' }));
    const accepted = enqueueMany(batch);
    assert.throws(() => enqueueMany([{ chatId: 'v' }, { chatId: 'v' }]), { code: 'OUTBOX_FULL' });
    assert.deepEqual(readItems(dir).map(({ id }) => id), accepted);
    assert.deepEqual(deadItems(), []);
  } finally {
    cleanup(dir);
  }
});
