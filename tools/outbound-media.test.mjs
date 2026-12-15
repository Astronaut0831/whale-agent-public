import test from 'node:test';
import assert from 'node:assert/strict';
import { safeImageUrl } from '../plugins/platform-adapter/lib/outbound-media.js';

test('outbound image URL rejects private/local targets', () => {
  for (const url of ['http://localhost/a.jpg', 'http://127.0.0.1/a.jpg', 'http://10.0.0.1/a.jpg', 'http://192.168.1.2/a.jpg', 'http://169.254.1.1/a.jpg', 'ftp://example.com/a.jpg']) {
    assert.throws(() => safeImageUrl(url), /image URL|private image URL/);
  }
});

test('outbound image URL accepts public http(s)', () => {
  assert.equal(safeImageUrl('https://example.com/a.jpg').hostname, 'example.com');
  assert.equal(safeImageUrl('http://img.example.com/a.jpg').hostname, 'img.example.com');
});
