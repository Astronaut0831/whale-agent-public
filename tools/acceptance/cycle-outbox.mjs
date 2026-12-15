#!/usr/bin/env node
/**
 * 验收：cycle-aware outbox（Task 4）。
 *
 * 用真实 adapter HTTP + 临时目录，不碰生产 outbox：
 * 1. 同一 cycle 的两个 pending 气泡必须分两次 limit=1 取走，不能一次拿 10 条；
 * 2. ack 必须回传每个气泡的 cycleId / chatKey，供 adapter 过滤陈旧 ack；
 * 3. cancelUnsent 只取消 pending，已取消的气泡不能再被 bridge 取走。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearInboundTokens } from '../../scripts/test-environment.mjs';
import { apply } from '../../plugins/platform-adapter/index.js';
import { setOutboxFile, enqueue, cancelUnsent } from '../../plugins/platform-adapter/lib/outbox.js';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => resolve(server.address().port));
  });
}

async function getJson(url) {
  const r = await fetch(url);
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

async function postJson(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  clearInboundTokens(process.env);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-accept-cycle-outbox-'));
  const outboxFile = path.join(dir, 'outbox.json');
  const whale = path.join(dir, 'config.json');
  fs.writeFileSync(whale, JSON.stringify({
    persona: { master: { wxids: ['wxid_master'] } },
    gateway: { wechat: { inboundToken: 't' } },
  }));

  const server = apply({
    agents: {},
    systemPrompt: { section: () => {} },
    effect: () => {},
  }, {
    host: '127.0.0.1', port: 0, token: 't',
    dataDir: dir,
    whaleConfigPath: whale,
    modeFile: path.join(dir, 'mode.json'),
    sessionsFile: path.join(dir, 'sessions.json'),
    logFile: path.join(dir, 'adapter.log'),
    personaFile: path.join(dir, 'persona.md'),
    outboxFile,
    memoryUrl: 'http://127.0.0.1:1',
  });

  try {
    const port = await listen(server);
    const base = 'http://127.0.0.1:' + port;
    // apply() 已设置同一路径；显式再设一次，确保和 adapter 共享同一个模块状态。
    setOutboxFile(outboxFile);

    const firstId = enqueue({
      platform: 'wechat', chatId: 'u1', chatType: 'private', text: '第一段',
      cycleId: 'c1', cycleVersion: 1, chatKey: 'wechat:u1', bubbleIndex: 0,
    });
    const secondId = enqueue({
      platform: 'wechat', chatId: 'u1', chatType: 'private', text: '第二段',
      cycleId: 'c1', cycleVersion: 1, chatKey: 'wechat:u1', bubbleIndex: 1,
    });

    const first = await getJson(base + '/api/bridge/outbox?platform=wechat&limit=1');
    assert(first.status === 200 && first.data.items.length === 1,
      'first take(1) must return exactly one bubble; got ' + JSON.stringify(first));
    assert(first.data.items[0].id === firstId, 'first take(1) must return bubble 0');

    const second = await getJson(base + '/api/bridge/outbox?platform=wechat&limit=1');
    assert(second.status === 200 && second.data.items.length === 1,
      'second take(1) must return exactly the second bubble; got ' + JSON.stringify(second));
    assert(second.data.items[0].id === secondId, 'second take(1) must return bubble 1');

    const third = await getJson(base + '/api/bridge/outbox?platform=wechat&limit=1');
    assert(third.data.items.length === 0, 'no pending bubble should remain after two take(1) calls');

    const ack = await postJson(base + '/api/bridge/outbox/ack', { ids: [firstId, secondId], ok: true });
    assert(ack.status === 200 && ack.data.removed === 2,
      'ack must remove both bubbles; got ' + JSON.stringify(ack));
    assert(Array.isArray(ack.data.acked) && ack.data.acked.length === 2,
      'ack must return detail for both bubbles');
    for (const item of ack.data.acked) {
      assert(item.cycleId === 'c1', 'acked item must carry cycleId; got ' + JSON.stringify(item));
      assert(item.chatKey === 'wechat:u1', 'acked item must carry chatKey; got ' + JSON.stringify(item));
    }

    enqueue({
      platform: 'wechat', chatId: 'u1', chatType: 'private', text: '要取消 1',
      cycleId: 'c2', cycleVersion: 2, chatKey: 'wechat:u1', bubbleIndex: 0,
    });
    enqueue({
      platform: 'wechat', chatId: 'u1', chatType: 'private', text: '要取消 2',
      cycleId: 'c2', cycleVersion: 2, chatKey: 'wechat:u1', bubbleIndex: 1,
    });
    assert(cancelUnsent('wechat:u1', 'c2').canceled === 2,
      'cancelUnsent must cancel both pending bubbles');
    const afterCancel = await getJson(base + '/api/bridge/outbox?platform=wechat&limit=1');
    assert(afterCancel.data.items.length === 0, 'cancelled bubbles must not be taken by bridge');

    console.log('PASS cycle-outbox: two take(1) calls + ack metadata + cancelUnsent');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch((error) => {
  console.error('FAIL cycle-outbox: ' + String(error && error.message || error));
  process.exitCode = 1;
});
