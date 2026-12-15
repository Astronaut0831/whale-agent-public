import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEpisodeSpool } from '../lib/episode-spool.js';

function temp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whale-spool-'));
}

function item(id = 'scope:s1:1') {
  return { episodeId: id, scope: 'gui:whale', user: '你好', assistant: '在', ts: 1 };
}

test('spool enqueue is durable and stable-id deduped', async () => {
  const dir = temp();
  const spool = createEpisodeSpool({ dir: path.join(dir, 'spool'), deadDir: path.join(dir, 'dead'), memoryUrl: 'http://mem', fetchImpl: async () => ({ ok: true }) });
  try {
    assert.equal(spool.enqueue(item()), true);
    assert.equal(spool.enqueue(item()), false, 'same episodeId must not enqueue twice');
    assert.equal(spool.stats().pending, 1);
    assert.ok(fs.readdirSync(spool.dir).some((x) => x.endsWith('.json')));
  } finally {
    spool.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('spool keeps on 5xx and removes after success', async () => {
  const dir = temp();
  let fail = true;
  const spool = createEpisodeSpool({ dir: path.join(dir, 'spool'), deadDir: path.join(dir, 'dead'), memoryUrl: 'http://mem', retryBaseMs: 1, retryMaxMs: 2, fetchImpl: async () => (fail ? { ok: false, status: 503 } : { ok: true }) });
  try {
    spool.enqueue(item(), { immediate: false });
    await spool.drain();
    assert.equal(spool.stats().pending, 1, '5xx must keep spool');
    const saved = JSON.parse(fs.readFileSync(path.join(spool.dir, fs.readdirSync(spool.dir)[0]), 'utf8'));
    assert.ok(saved.attempts >= 1);
    fail = false;
    await spool.drain();
    assert.equal(spool.stats().pending, 0, '2xx must remove spool');
  } finally {
    spool.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('spool dead-letters permanent 4xx instead of retrying', async () => {
  const dir = temp();
  const spool = createEpisodeSpool({ dir: path.join(dir, 'spool'), deadDir: path.join(dir, 'dead'), memoryUrl: 'http://mem', fetchImpl: async () => ({ ok: false, status: 400 }) });
  try {
    spool.enqueue(item());
    await spool.drain();
    assert.equal(spool.stats().pending, 0);
    assert.equal(spool.stats().dead, 1);
  } finally {
    spool.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('spool replays existing files on start', async () => {
  const dir = temp();
  const first = createEpisodeSpool({ dir: path.join(dir, 'spool'), deadDir: path.join(dir, 'dead'), memoryUrl: 'http://mem', fetchImpl: async () => ({ ok: false, status: 503 }) });
  try {
    first.enqueue(item());
    first.stop();
    const replay = createEpisodeSpool({ dir: path.join(dir, 'spool'), deadDir: path.join(dir, 'dead'), memoryUrl: 'http://mem', fetchImpl: async () => ({ ok: true }) });
    replay.start();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(replay.stats().pending, 0);
    replay.stop();
  } finally {
    first.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('spool caps queue into dead-letter', () => {
  const dir = temp();
  const spool = createEpisodeSpool({ dir: path.join(dir, 'spool'), deadDir: path.join(dir, 'dead'), memoryUrl: 'http://mem', maxFiles: 1, fetchImpl: async () => ({ ok: true }) });
  try {
    spool.enqueue(item('a'));
    spool.enqueue(item('b'));
    assert.equal(spool.stats().pending, 1);
    assert.equal(spool.stats().dead, 1);
  } finally {
    spool.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
