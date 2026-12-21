import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enqueueLocalMedia } from './local-media.js';

test('local media accepts a file inside the allowed root', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const file = path.join(dir, 'x.png');
    fs.writeFileSync(file, 'x');
    const calls = [];
    const r = enqueueLocalMedia({ body: { scope: 'wechat:g:g1', file, kind: 'image', text: 'hi' }, enqueue: (x) => calls.push(x), allowedRoot: dir });
    assert.equal(r.status, 200);
    assert.equal(calls[0].platform, 'wechat');
    assert.equal(calls[0].chatType, 'group');
    assert.equal(calls[0].kind, 'image');
    const rec = enqueueLocalMedia({ body: { scope: 'qq:u:1', file, kind: 'record' }, enqueue: (x) => calls.push(x), allowedRoot: dir });
    assert.equal(rec.status, 200);
    assert.equal(calls[1].kind, 'record');
    const audio = path.join(dir, 'voice.flac');
    fs.writeFileSync(audio, 'fLaC');
    const voice = enqueueLocalMedia({ body: { scope: 'qq:u:1', file: audio, kind: 'file' }, enqueue: (x) => calls.push(x), allowedRoot: dir });
    assert.equal(voice.status, 200);
    assert.equal(calls[2].kind, 'record');
    const wx = enqueueLocalMedia({ body: { scope: 'wechat:u:1', file: audio, kind: 'file' }, enqueue: (x) => calls.push(x), allowedRoot: dir });
    assert.equal(wx.status, 200);
    assert.equal(calls[3].kind, 'file');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('local media rejects path traversal and bad scope', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-media-'));
  try {
    const calls = [];
    const badPath = enqueueLocalMedia({ body: { scope: 'qq:u:1', file: path.join(dir, '..', 'x.png') }, enqueue: (x) => calls.push(x), allowedRoot: dir });
    assert.equal(badPath.status, 400);
    const badScope = enqueueLocalMedia({ body: { scope: 'gui:whale', file: path.join(dir, 'x') }, enqueue: (x) => calls.push(x), allowedRoot: dir });
    assert.equal(badScope.status, 400);
    assert.equal(calls.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
