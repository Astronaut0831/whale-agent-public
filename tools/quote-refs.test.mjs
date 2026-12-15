import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createQuoteRefStore } from '../plugins/platform-adapter/lib/quote-refs.js';

test('quote refs map qN, normalize #, alias and persist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-refs-'));
  try {
    const file = path.join(dir, 'quote-refs.json');
    const store = createQuoteRefStore({ file, now: () => 1000 });
    const rows = store.remember('qq:g:g1', [{ msgId: 'm1', name: '甲', text: 'A' }], 'm2');
    assert.deepEqual(rows.map((x) => x.ref), ['q1', 'q2']);
    assert.equal(store.resolve('qq:g:g1', '#q2').msgId, 'm2');
    store.alias('gui:whale', 'qq:g:g1');
    assert.equal(store.resolve('gui:whale', 'q1').msgId, 'm1');

    const reloaded = createQuoteRefStore({ file, now: () => 1001 });
    assert.equal(reloaded.resolve('qq:g:g1', 'q1').msgId, 'm1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('quote refs expire after TTL', () => {
  const store = createQuoteRefStore({ now: () => 1000 });
  store.remember('s', [{ msgId: 'm1' }], 'm2');
  assert.equal(store.resolve('s', 'q1').msgId, 'm1');
  const later = createQuoteRefStore({ now: () => 1000 + 31 * 60 * 1000 });
  assert.equal(later.resolve('s', 'q1'), null);
});
