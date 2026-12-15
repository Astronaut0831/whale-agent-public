import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveQuoteHit } from '../plugins/platform-adapter/lib/quote-hit.js';

const rows = [
  { msgId: 'm1', name: '甲', text: 'A' },
  { msgId: 'm2', name: '乙', text: 'B' },
];

test('quote hit prefers ref over msgId and target', () => {
  const hit = resolveQuoteHit({ refHit: { msgId: 'ref', name: 'R', text: 'X' }, msgId: 'm1', target: '甲', rows });
  assert.equal(hit.msgId, 'ref');
});

test('quote hit falls back to msgId, then nickname/text target', () => {
  assert.equal(resolveQuoteHit({ msgId: 'm2', rows }).msgId, 'm2');
  assert.equal(resolveQuoteHit({ target: '乙', rows }).msgId, 'm2');
  assert.equal(resolveQuoteHit({ target: 'A', rows }).msgId, 'm1');
  assert.equal(resolveQuoteHit({ target: 'nobody', rows }), null);
});
