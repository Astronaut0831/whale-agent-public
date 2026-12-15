import test from 'node:test';
import assert from 'node:assert/strict';
import { createJudgeBarrier } from '../lib/judge-barrier.js';

test('late judge cannot start a newer cycle', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 1);
  b.markPending('g', 2);
  assert.equal(b.resolve('g', 2, true).canStart, false);
  assert.equal(b.resolve('g', 1, true).canStart, true);
});

test('newer resolution reports the oldest still-pending seq', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 1);
  b.markPending('g', 2);
  b.markPending('g', 3);
  assert.deepEqual(b.resolve('g', 3, true), { canStart: false, blockedBy: 1 });
  assert.deepEqual(b.resolve('g', 2, true), { canStart: false, blockedBy: 1 });
  assert.deepEqual(b.resolve('g', 1, true), { canStart: true, blockedBy: null });
});

test('judge=false releases its seq but never admits', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 1);
  b.markPending('g', 2);
  // 2 是更新的消息：即使 judge=false，也仍有更早的 1 在 judge 中，不能启动。
  assert.deepEqual(b.resolve('g', 2, false), { canStart: false, blockedBy: 1 });
  assert.equal(b.blocked('g'), 1);
  // 1=false 释放自己，没有更早的 pending，但 false 本身不允许启动。
  assert.deepEqual(b.resolve('g', 1, false), { canStart: false, blockedBy: null });
  assert.equal(b.blocked('g'), null);
});

test('judge=false for the oldest seq unblocks the next admitted judge', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 1);
  b.markPending('g', 2);
  assert.equal(b.resolve('g', 1, false).canStart, false);
  assert.equal(b.blocked('g'), 2);
  assert.deepEqual(b.resolve('g', 2, true), { canStart: true, blockedBy: null });
});

test('resolving the oldest seq starts even if newer judges are pending', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 1);
  b.markPending('g', 2);
  assert.deepEqual(b.resolve('g', 1, true), { canStart: true, blockedBy: null });
  // 新 cycle 已可按 seq 1 启动；seq 2 之后 admitted 时按正常的新消息语义让它过期。
  assert.equal(b.blocked('g'), 2);
  assert.equal(b.resolve('g', 2, true).canStart, true);
});

test('pending state and blocked() are per key', () => {
  const b = createJudgeBarrier();
  b.markPending('wechat:g1', 1);
  b.markPending('wechat:g2', 1);
  assert.equal(b.blocked('wechat:g1'), 1);
  assert.equal(b.blocked('wechat:g2'), 1);
  assert.equal(b.resolve('wechat:g2', 1, true).canStart, true);
  assert.equal(b.blocked('wechat:g1'), 1);
  assert.equal(b.resolve('wechat:g1', 1, true).canStart, true);
  assert.equal(b.blocked('wechat:g1'), null);
});

test('blocked() returns the oldest pending seq and null when clear', () => {
  const b = createJudgeBarrier();
  assert.equal(b.blocked('g'), null);
  b.markPending('g', 7);
  b.markPending('g', 3);
  b.markPending('g', 5);
  assert.equal(b.blocked('g'), 3);
  b.resolve('g', 3, false);
  assert.equal(b.blocked('g'), 5);
  b.resolve('g', 5, false);
  assert.equal(b.blocked('g'), 7);
});

test('seq 0 is a valid pending sequence', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 0);
  assert.equal(b.blocked('g'), 0);
  assert.deepEqual(b.resolve('g', 0, true), { canStart: true, blockedBy: null });
  assert.equal(b.blocked('g'), null);
});

test('duplicate markPending is idempotent', () => {
  const b = createJudgeBarrier();
  b.markPending('g', 4);
  b.markPending('g', 4);
  assert.equal(b.blocked('g'), 4);
  assert.equal(b.resolve('g', 4, true).canStart, true);
  assert.equal(b.blocked('g'), null);
});

test('numeric string seq is coerced so platform message ids still order', () => {
  const b = createJudgeBarrier();
  b.markPending('g', '10');
  b.markPending('g', '2');
  assert.equal(b.blocked('g'), 2);
  assert.deepEqual(b.resolve('g', '10', true), { canStart: false, blockedBy: 2 });
  assert.deepEqual(b.resolve('g', '2', true), { canStart: true, blockedBy: null });
});
