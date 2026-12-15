import test from 'node:test';
import assert from 'node:assert/strict';
import { collectHistoryImages } from '../plugins/platform-adapter/lib/history-images.js';

test('history images skip current/duplicate/missing and respect limit', () => {
  const files = new Set(['/a.png', '/b.png', '/c.png']);
  const ctx = [
    { imagePath: '/a.png', name: '甲', mime: 'image/png' },
    { imagePath: '/a.png', name: '甲' },
    { imagePath: '/missing.png', name: '乙' },
    { imagePath: '/b.png', name: '乙' },
    { imagePath: '/c.png', name: '丙' },
  ];
  const out = collectHistoryImages(ctx, {
    baseImages: [],
    currentImagePath: '/a.png',
    limit: 2,
    exists: (p) => files.has(p),
    readFile: () => Buffer.from('x'),
  });
  assert.equal(out.length, 2);
  assert.match(out[0].name, /丙/);
  assert.match(out[1].name, /乙/);
});
