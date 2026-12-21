/** 隔离验收：异步入站 + broker 失败后幂等释放 + correction 注入。不碰生产 data。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { clearInboundTokens } from '../../scripts/test-environment.mjs';
import { apply as applyAdapter } from '../../plugins/platform-adapter/index.js';
import { apply as applyContext } from '../../plugins/whale-system-context/index.js';

const require = createRequire(import.meta.url);
const { startMemoryServer } = require('../memory-server.js');

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => resolve(server.address().port));
  });
}

async function postJson(url, body, token = '') {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
    body: JSON.stringify(body),
  });
  let data = null;
  try { data = await r.json(); } catch { /* non-json */ }
  return { status: r.status, data };
}

async function checkAsyncRetry() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-accept-async-'));
  const whale = path.join(dir, 'config.json');
  const runtimeFile = path.join(dir, 'runtime.json');
  fs.writeFileSync(whale, JSON.stringify({
    persona: { master: { wxids: ['wxid_master'] } },
    gateway: { wechat: { inboundToken: 't' } },
    wechat: { listen: { enabled: false, groups: [], privates: [] } },
  }));
  fs.writeFileSync(runtimeFile, JSON.stringify({ guiSessionId: 'main' }));
  fs.writeFileSync(path.join(dir, 'bot-online.json'), JSON.stringify({
    wechat: true, at: Date.now(), atByPlatform: { wechat: Date.now() },
  }));
  const cleanups = [];
  const server = applyAdapter({
    agents: {}, systemPrompt: { section: () => {} }, effect: (fn) => cleanups.push(fn),
  }, {
    host: '127.0.0.1', port: 0, token: 't',
    whaleConfigPath: whale,
    runtimeFile,
    chatSessionsFile: path.join(dir, 'chat-sessions.json'),
    sessionKindsFile: path.join(dir, 'session-kinds.json'),
    seenFile: path.join(dir, 'inbound-seen.json'),
    outboxFile: path.join(dir, 'outbox.json'),
    dataDir: dir,
    logFile: path.join(dir, 'adapter.log'),
    // 本地验收绝不能用生产 data/cycles.json。
    cycle: {
      file: path.join(dir, 'cycles.json'),
      dedupeFile: path.join(dir, 'cycle-inbound-seen.json'),
      settleMs: 0,
      maxCollectMs: 0,
      retryBaseMs: 60000,
    },
    guiBroker: { enabled: true, url: 'http://127.0.0.1:1', token: 't', routes: ['master'], timeoutMs: 300 },
  });
  try {
    const port = await listen(server);
    const base = 'http://127.0.0.1:' + port;
    const statusUrl = base + '/api/bridge/status';
    const denied = await fetch(statusUrl);
    if (denied.status !== 401) throw new Error('bridge observations require adapter token');
    await postJson(base + '/api/bridge/heartbeat', {
      platform: 'wechat', pid: 123, listener: true, uia: true, account_ok: true, account: 'private-fixture',
    }, 't');
    const headers = { 'x-bot-token': 't' };
    await fetch(base + '/api/bridge/outbox?platform=qq&limit=1', { headers });
    const signals = await (await fetch(statusUrl, { headers })).json();
    if (signals.wechat?.pid !== 123 || !signals.wechat.authenticated || !signals.qqPollAt ||
        JSON.stringify(signals).includes('private-fixture')) throw new Error('invalid bridge observations');
    const payload = {
      chat_id: 'wxid_master', chat_type: 'private', sender_id: 'wxid_master',
      msg_id: 'accept-retry-1', text: '测试',
    };
    // 新异步契约：入站成功立刻 200 queued；GUI broker 失败在后台发生。
    const first = await postJson(base + '/webhook/wechat', payload, 't');
    if (first.status !== 200 || first.data?.queued !== true || first.data?.duplicate === true) {
      throw new Error('async accept contract failed: ' + JSON.stringify(first));
    }
    // broker 不可达 → 后台生成失败 → 释放 cycle dedupe + 旧 seen 幂等键；
    // bridge 重投必须再次被接收，而不是被当成 duplicate。
    let retried = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !retried) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const next = await postJson(base + '/webhook/wechat', payload, 't');
      if (next.status === 200 && next.data?.queued === true && next.data?.duplicate !== true) {
        retried = next;
        break;
      }
      if (!(next.status === 200 && next.data?.duplicate === true)) {
        throw new Error('unexpected retry response: ' + JSON.stringify(next));
      }
    }
    if (!retried) throw new Error('dedupe key was never released after GUI broker failure');
    return 'PASS async broker failure releases idempotency for bridge retry';
  } finally {
    for (const fn of cleanups.reverse()) {
      try { fn(); } catch { /* ignore */ }
    }
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function checkCorrection() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-accept-corr-'));
  const token = 'memory-test';
  const server = startMemoryServer({ port: 0, dataDir: dir, token });
  try {
    const port = await listen(server);
    const base = 'http://127.0.0.1:' + port;
    const r = await postJson(base + '/correct', {
      scope: 'test:accept', oldHint: '旧说法', newFact: '新说法：咖啡不加糖',
    }, token);
    if (r.status !== 200) throw new Error('correct endpoint failed: ' + JSON.stringify(r));

    const correctionsFile = path.join(dir, 'memory-corrections.json');
    const raw = JSON.parse(fs.readFileSync(correctionsFile, 'utf8'));
    if (!raw.some((x) => x.scope === 'test:accept' && /咖啡不加糖/.test(x.text))) {
      throw new Error('correction was not persisted');
    }

    const handlers = [];
    const sections = [];
    applyContext({
      systemPrompt: { section: () => {} },
      on: (name, cb) => { if (name === 'agent/created') handlers.push(cb); },
    }, {
      targetSessionId: 'target', scope: 'test:accept', correctionsFile,
      env: { WHALE_PREFS_BLOCK: '规则' },
    });
    handlers[0]({ agent: { session: { id: 'target' }, ctx: { systemPrompt: { section: (s) => sections.push(s) } } } });
    const text = sections.map((s) => s.text).join('\n');
    if (!/近期已纠正/.test(text) || !/咖啡不加糖/.test(text)) {
      throw new Error('correction was not injected');
    }
    return 'PASS correction persists and is injected';
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}


const checks = [
  ['async-retry', checkAsyncRetry],
  ['correction', checkCorrection],
];
clearInboundTokens(process.env);
let failed = 0;
for (const [name, fn] of checks) {
  try {
    console.log(await fn());
  } catch (error) {
    failed += 1;
    console.error('FAIL ' + name + ': ' + String((error && error.message) || error));
  }
}
process.exitCode = failed ? 1 : 0;
