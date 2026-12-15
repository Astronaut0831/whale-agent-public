import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireSingleInstance } from '../plugins/platform-adapter/lib/single-instance.js';

test('single instance refuses a live holder and allows after release', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-lock-'));
  try {
    const file = path.join(dir, 'adapter.pid');
    const first = acquireSingleInstance(file, { pid: 101, isAlive: () => true });
    assert.equal(first.ok, true);
    const second = acquireSingleInstance(file, { pid: 202, isAlive: () => true });
    assert.equal(second.ok, false);
    assert.equal(second.holder, 101);
    first.release();
    const third = acquireSingleInstance(file, { pid: 303, isAlive: () => true });
    assert.equal(third.ok, true);
    third.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('single instance replaces a stale pid file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-lock-'));
  try {
    const file = path.join(dir, 'adapter.pid');
    fs.writeFileSync(file, JSON.stringify({ pid: 999 }), 'utf8');
    const got = acquireSingleInstance(file, { pid: 777, isAlive: () => false });
    assert.equal(got.ok, true);
    got.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
