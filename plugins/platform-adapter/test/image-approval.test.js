import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installImageApproval } from '../lib/image-approval.js';

test('image approval: non-owner denied, owner approve reports service down', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-approval-'));
  const enqueued = [];
  const api = installImageApproval({
    file: path.join(dir, 'image-requests.json'),
    comfyUrl: 'http://127.0.0.1:9',
    aiDir: dir,
    enqueue: (x) => enqueued.push(x),
    isMaster: (p) => p.sender_id === 'owner',
  });
  const item = api.create({ scope: 'wechat:u:guest', prompt: '蓝发鲸鱼少女' });
  assert.equal(item.status, 'pending');

  const denied = api.command({ platform: 'wechat', sender_id: 'guest', text: '/img approve ' + item.id });
  assert.equal(denied.ok, false);
  assert.match(denied.bubbles.join('\n'), /只有主人/);

  const approved = api.command({ platform: 'wechat', sender_id: 'owner', text: '/img approve ' + item.id });
  assert.equal(approved.ok, true);
  await new Promise((r) => setTimeout(r, 50));
  const saved = api.list().find((x) => x.id === item.id);
  assert.equal(saved.status, 'service-down');
  assert.equal(enqueued.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
