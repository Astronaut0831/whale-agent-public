#!/usr/bin/env node
'use strict';

/** Read-only health check for the local whale stack. */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const token = String(process.env.WHALE_WECHAT_INBOUND_TOKEN || (((cfg.gateway || {}).wechat || {}).inboundToken) || '');
const checks = [
  { name: 'adapter', url: 'http://127.0.0.1:8788/api/health', token: true },
  { name: 'memory', url: 'http://127.0.0.1:8791/health', token: true },
  { name: 'console', url: 'http://127.0.0.1:3100/health', token: false },
];

async function check(c) {
  try {
    const r = await fetch(c.url, { headers: c.token && token ? { 'x-bot-token': token } : {}, signal: AbortSignal.timeout(3000) });
    const body = await r.json().catch(() => ({}));
    return { name: c.name, ok: r.ok, status: r.status, body };
  } catch (e) {
    return { name: c.name, ok: false, status: 0, error: String(e && e.message || e) };
  }
}

(async () => {
  const results = await Promise.all(checks.map(check));
  const ok = results.every((x) => x.ok);
  console.log(JSON.stringify({ ok, at: new Date().toISOString(), results }, null, 2));
  process.exitCode = ok ? 0 : 1;
})();
