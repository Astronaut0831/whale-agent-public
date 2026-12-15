import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readBody, sendJson } from '../plugins/platform-adapter/lib/http-utils.js';

test('readBody concatenates request chunks', async () => {
  const req = Readable.from([Buffer.from('ab'), Buffer.from('cd')]);
  assert.equal(await readBody(req, 10), 'abcd');
});

test('readBody rejects oversized bodies', async () => {
  const req = Readable.from([Buffer.alloc(11)]);
  req.destroy = () => {};
  await assert.rejects(() => readBody(req, 10), /body too large/);
});

test('sendJson writes status, content type and JSON', () => {
  let status = 0;
  let headers = null;
  let body = '';
  const res = { writeHead(s, h) { status = s; headers = h; }, end(x) { body = x; } };
  sendJson(res, 201, { ok: true });
  assert.equal(status, 201);
  assert.match(headers['content-type'], /application\/json/);
  assert.equal(body, '{"ok":true}');
});
