import test from 'node:test';
import assert from 'node:assert/strict';

import { createJudgeQueue } from '../lib/judge-queue.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('nextSeq is numeric and monotonic per key, independent across keys', () => {
  const queue = createJudgeQueue();
  assert.equal(queue.nextSeq('wechat:g1'), 1);
  assert.equal(queue.nextSeq('wechat:g1'), 2);
  assert.equal(queue.nextSeq('wechat:g1'), 3);
  assert.equal(queue.nextSeq('wechat:g2'), 1);
  assert.equal(queue.nextSeq('qq:g1'), 1);
  assert.equal(typeof queue.nextSeq('wechat:g1'), 'number');
  assert.equal(Number.isInteger(queue.nextSeq('wechat:g1')), true);
});

test('same key serializes judge work in run order', { timeout: 2000 }, async () => {
  const queue = createJudgeQueue();
  const order = [];
  let active = 0;
  let maxActive = 0;

  const runOne = (label, ms) => queue.run('wechat:g', async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    order.push('start:' + label);
    await delay(ms);
    active -= 1;
    order.push('end:' + label);
    return label;
  });

  const first = runOne('G1', 30);
  const second = runOne('G2', 0);
  const results = await Promise.all([first, second]);

  assert.deepEqual(results, ['G1', 'G2']);
  assert.deepEqual(order, ['start:G1', 'end:G1', 'start:G2', 'end:G2']);
  assert.equal(maxActive, 1, 'two judges for the same group must never overlap');
});

test('different keys do not block each other', { timeout: 2000 }, async () => {
  const queue = createJudgeQueue();
  let releaseFirst = null;
  let secondRan = false;

  const first = queue.run('wechat:g1', () => new Promise((resolve) => {
    releaseFirst = () => resolve('first');
  }));
  const second = queue.run('wechat:g2', async () => {
    secondRan = true;
    releaseFirst();
    return 'second';
  });

  assert.equal(await second, 'second');
  assert.equal(secondRan, true);
  assert.equal(await first, 'first');
});

test('a rejected judge does not poison the per-key queue', { timeout: 2000 }, async () => {
  const queue = createJudgeQueue();
  const first = queue.run('wechat:g', async () => {
    throw new Error('judge failed');
  });
  const second = queue.run('wechat:g', async () => 'ok');

  await assert.rejects(first, /judge failed/);
  assert.equal(await second, 'ok');
});

test('run returns the judge result', async () => {
  const queue = createJudgeQueue();
  const result = await queue.run('wechat:g', async () => ({ reply: true, reason: 'test' }));
  assert.deepEqual(result, { reply: true, reason: 'test' });
});
