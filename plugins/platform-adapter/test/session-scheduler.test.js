import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionScheduler } from '../lib/session-scheduler.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('one prompt at a time per session', async () => {
  const scheduler = createSessionScheduler();
  const order = [];
  const first = scheduler.run('chat', 'sid', async () => {
    order.push('a');
    await delay(20);
    order.push('done-a');
  });
  const second = scheduler.run('system', 'sid', async () => {
    order.push('b');
  });
  await Promise.all([first, second]);
  assert.deepEqual(order, ['a', 'done-a', 'b']);
});

test('queued work does not start until the running job settles', async () => {
  const scheduler = createSessionScheduler();
  const order = [];
  let release;
  const first = scheduler.run('chat', 'sid', async () => {
    order.push('start');
    await new Promise((resolve) => { release = resolve; });
    order.push('end');
  });
  let secondStarted = false;
  const second = scheduler.run('system', 'sid', () => {
    secondStarted = true;
    order.push('second');
  });

  await Promise.resolve();
  assert.equal(secondStarted, false);
  assert.deepEqual(order, ['start']);

  release();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['start', 'end', 'second']);
});

test('lower priority number runs first, FIFO within the same priority', async () => {
  const scheduler = createSessionScheduler();
  const order = [];
  let release;
  const running = scheduler.run('chat', 'sid', () => new Promise((resolve) => { release = resolve; }));

  // 入队顺序刻意与优先级顺序不同，验证出队按 priority 而不是入队顺序。
  const queuedLow = scheduler.run('system', 'sid', () => { order.push('priority-0'); });
  const queuedHigh = scheduler.run('chat', 'sid', () => { order.push('priority--1'); }, { priority: -1 });
  const queuedFifoA = scheduler.run('system', 'sid', () => { order.push('fifo-a'); }, { priority: 5 });
  const queuedFifoB = scheduler.run('system', 'sid', () => { order.push('fifo-b'); }, { priority: 5 });

  release();
  await Promise.all([running, queuedLow, queuedHigh, queuedFifoA, queuedFifoB]);
  assert.deepEqual(order, ['priority--1', 'priority-0', 'fifo-a', 'fifo-b']);
});

test('a rejected job does not block queued jobs', async () => {
  const scheduler = createSessionScheduler();
  const order = [];
  const bad = scheduler.run('chat', 'sid', async () => {
    order.push('bad');
    await delay(5);
    throw new Error('model down');
  });
  const good = scheduler.run('system', 'sid', async () => {
    order.push('good');
    return 'ok';
  });

  await assert.rejects(bad, /model down/);
  assert.equal(await good, 'ok');
  assert.deepEqual(order, ['bad', 'good']);
  assert.equal(scheduler.isBusy('sid'), false);
});

test('a synchronous throw rejects only its own job', async () => {
  const scheduler = createSessionScheduler();
  const bad = scheduler.run('chat', 'sid', () => {
    throw new Error('sync boom');
  });
  const good = scheduler.run('chat', 'sid', () => 'after');

  await assert.rejects(bad, /sync boom/);
  assert.equal(await good, 'after');
  assert.equal(scheduler.isBusy('sid'), false);
});

test('isBusy tracks the running job per session', async () => {
  const scheduler = createSessionScheduler();
  assert.equal(scheduler.isBusy('sid'), false);

  let release;
  const running = scheduler.run('chat', 'sid', () => new Promise((resolve) => { release = resolve; }));
  assert.equal(scheduler.isBusy('sid'), true);
  assert.equal(scheduler.isBusy('other'), false);

  release();
  await running;
  assert.equal(scheduler.isBusy('sid'), false);
});

test('different sessions run concurrently', async () => {
  const scheduler = createSessionScheduler();
  let releaseA;
  const a = scheduler.run('chat', 'a', () => new Promise((resolve) => { releaseA = resolve; }));

  let bStarted = false;
  const b = scheduler.run('chat', 'b', async () => {
    bStarted = true;
  });

  await b;
  assert.equal(bStarted, true);
  assert.equal(scheduler.isBusy('a'), true);
  assert.equal(scheduler.isBusy('b'), false);

  releaseA();
  await a;
  assert.equal(scheduler.isBusy('a'), false);
});

test('run resolves with the job return value', async () => {
  const scheduler = createSessionScheduler();
  const value = await scheduler.run('chat', 'sid', async () => ({ ok: true, n: 1 }));
  assert.deepEqual(value, { ok: true, n: 1 });
});
