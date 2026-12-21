#!/usr/bin/env node
/**
 * Whale platform console.
 * Binds 127.0.0.1:3100, serves the Vue build and a small status/access API.
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getServices, startService, stopService } from './services.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..', '..');
const DIST = path.join(DIR, 'dist');
const HOST = process.env.CONSOLE_HOST || '127.0.0.1';
const PORT = Number(process.env.CONSOLE_PORT) || 3100;
const QQ_ROOT = process.env.QQ_BRIDGE_ROOT || path.resolve(ROOT, '..', '..', 'research', 'qq-bridge');
const WEB_LOG = process.env.DSH_WEB_LOG || path.join(os.homedir(), 'AppData', 'Local', 'dsh', 'web.log');
const SNOWLUMA_URL = process.env.SNOWLUMA_URL || 'http://127.0.0.1:5099';
const ADAPTER_URL = (process.env.ADAPTER_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const MEMORY_URL = (process.env.MEMORY_URL || 'http://127.0.0.1:8791').replace(/\/+$/, '');

function adapterToken() {
  if (process.env.ADAPTER_TOKEN) return process.env.ADAPTER_TOKEN;
  if (process.env.WHALE_WECHAT_INBOUND_TOKEN) return process.env.WHALE_WECHAT_INBOUND_TOKEN;
  try {
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
    return String(c.gateway?.wechat?.inboundToken || '');
  } catch (e) {
    console.error('[console] adapter token read failed:', e && e.message);
    return '';
  }
}
const INBOUND_TOKEN = adapterToken();
console.log('[console] adapter token length=' + INBOUND_TOKEN.length);

async function adapterFetch(pathname, options = {}) {
  const r = await fetch(ADAPTER_URL + pathname, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(INBOUND_TOKEN ? { 'x-bot-token': INBOUND_TOKEN } : {}),
      ...(options.headers || {}),
    },
    signal: options.signal || AbortSignal.timeout(10000),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ignore */ }
  if (!r.ok && (pathname.startsWith('/api/style/') || pathname.startsWith('/api/model') || ['/api/persona','/api/diagnostics','/api/tasks/cancel','/api/platforms/access'].includes(pathname))) throw new Error(data?.error || '适配器请求失败（HTTP ' + r.status + '）');
  if (!r.ok) throw new Error('adapter HTTP ' + r.status + ': ' + text.slice(0, 200));
  return data;
}

async function memoryFetch(pathname, options = {}) {
  const r = await fetch(MEMORY_URL + pathname, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(INBOUND_TOKEN ? { 'x-bot-token': INBOUND_TOKEN } : {}),
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ignore */ }
  if (!r.ok) throw new Error('memory HTTP ' + r.status + ': ' + text.slice(0, 200));
  return data;
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (c) => {
      buf += c;
      if (buf.length > limit) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => resolve(buf));
    req.on('error', reject);
  });
}

const PORTS = [
  { name: 'DSH GUI', port: 3080 },
  { name: 'platform-adapter', port: 8788 },
  { name: 'memory-server', port: 8791 },
  { name: 'embedding', port: 8790 },
  { name: 'SnowLuma HTTP', port: 3000 },
  { name: 'SnowLuma WS', port: 3001 },
  { name: 'SnowLuma WebUI', port: 5099 },
];

function checkPort(port, host = '127.0.0.1', timeoutMs = 700) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { s.destroy(); } catch { /* ignore */ }
      resolve(ok);
    };
    s.setTimeout(timeoutMs);
    s.once('connect', () => finish(true));
    s.once('timeout', () => finish(false));
    s.once('error', () => finish(false));
  });
}

function tail(file, lines = 80) {
  try {
    const st = fs.statSync(file);
    const size = Math.min(st.size, 128 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, st.size - size);
    fs.closeSync(fd);
    return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-lines);
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.error('[console] tail read failed:', file, e.message);
    return [];
  }
}

async function readSignals() {
  try {
    return await adapterFetch('/api/bridge/status', { signal: AbortSignal.timeout(1500) });
  } catch (error) {
    // Older adapters have no observation endpoint. Never infer readiness.
    return { unavailable: true };
  }
}

async function adapterHealth() {
  try {
    const r = await fetch(ADAPTER_URL + '/healthz', { signal: AbortSignal.timeout(1500) });
    const text = await r.text();
    return { ok: r.ok, status: r.status, consoleProtocol: JSON.parse(text).consoleProtocol || 0 };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

async function dataSizes() {
  const files=['memory-episodes.jsonl','memories.json','group-history.jsonl','adapter.log','tasks.json','memory-reply-feedback.json'];
  return Promise.all(files.map(async name=>{
    try {
      const stat = await fs.promises.lstat(path.join(ROOT,'data',name));
      return {name,bytes:stat.isFile()?stat.size:null};
    } catch(e) {return {name,bytes:null,missing:e.code==='ENOENT'};}
  }));
}

async function getStatus() {
  const probes = new Map(PORTS.map(({ port }) => [port, checkPort(port)]));
  const [ports, adapter, services] = await Promise.all([
    Promise.all(PORTS.map(async (p) => ({ ...p, ok: await probes.get(p.port) }))),
    adapterHealth(),
    getServices({ root: ROOT, qqRoot: QQ_ROOT, checkPort: port => probes.get(port), readSignals })
      .catch(error => ({ error: error.message })),
  ]);
  const { error, wechatBridge, qqTransport } = services;
  return {
    sizes:await dataSizes(), consoleProtocol: 2, at: Date.now(), ports, adapter, services: error ? null : services,
    serviceError: error, wechat: wechatBridge ?? null, qqTransport: qqTransport ?? null,
    snowluma: {
      url: SNOWLUMA_URL,
      webui: ports.find((p) => p.port === 5099)?.ok || false,
      onebot: ports.find((p) => p.port === 3000)?.ok && ports.find((p) => p.port === 3001)?.ok,
    },
    links: {
      gui: 'http://127.0.0.1:3080',
      snowluma: SNOWLUMA_URL,
    },
  };
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const full = path.resolve(DIST, '.' + rel);
  if (!full.startsWith(DIST) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Whale console: run `npm run build` first (and `npm start`).');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
}

const AUTH_FILE = path.join(ROOT, 'data', 'console-auth.json');
const AUTH_PASSWORD_FILE = path.join(ROOT, 'data', 'console-password.txt');
const SESSION_SECRET_FILE = path.join(ROOT, 'data', 'console-session.secret');
const AUTH_COOKIE = 'whale_console';
const AUTH_TTL_MS = 12 * 3600 * 1000;

function ensureAuth() {
  try {
    if (fs.existsSync(AUTH_FILE)) return JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
  } catch (e) { console.error('[console] auth file unreadable, regenerating:', e && e.message); }
  const password = String(process.env.CONSOLE_PASSWORD || '').trim()
    || crypto.randomBytes(15).toString('base64url');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  fs.writeFileSync(AUTH_FILE, JSON.stringify({ v: 1, salt, hash }, null, 1), 'utf8');
  if (!process.env.CONSOLE_PASSWORD) {
    fs.writeFileSync(AUTH_PASSWORD_FILE, password + '\n', 'utf8');
    console.log('[console] generated password: ' + AUTH_PASSWORD_FILE);
  }
  return { v: 1, salt, hash };
}

function ensureSessionSecret() {
  try {
    const s = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
    if (s.length >= 32) return s;
    console.error('[console] session secret too short, regenerating');
  } catch (e) {
    if (e && e.code !== 'ENOENT') console.error('[console] session secret unreadable, regenerating:', e.message);
  }
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(SESSION_SECRET_FILE), { recursive: true });
  fs.writeFileSync(SESSION_SECRET_FILE, s + '\n', 'utf8');
  return s;
}

const AUTH = ensureAuth();
const SESSION_SECRET = ensureSessionSecret();
const loginFailures = new Map();

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function verifyPassword(password) {
  try {
    const got = crypto.scryptSync(String(password || ''), AUTH.salt, 32).toString('hex');
    return safeEqual(got, AUTH.hash);
  } catch { return false; }
}

function signSession(ts) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(ts).digest('hex');
}

function makeSession() {
  const ts = String(Date.now());
  return ts + '.' + signSession(ts);
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function hasSession(req) {
  const raw = parseCookies(req)[AUTH_COOKIE];
  if (!raw) return false;
  const i = raw.indexOf('.');
  if (i < 0) return false;
  const ts = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  if (!/^\d+$/.test(ts) || Date.now() - Number(ts) > AUTH_TTL_MS) return false;
  return safeEqual(sig, signSession(ts));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
}

function loginPage(error = '') {
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>Whale Console</title><style>body{font-family:system-ui,sans-serif;background:#101820;color:#e8eef3;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}'
    + 'form{background:#1b2732;padding:28px;border-radius:12px;min-width:280px}input{width:100%;padding:10px;margin:12px 0;border-radius:8px;border:1px solid #385064;background:#0d151c;color:#fff;box-sizing:border-box}'
    + 'button{width:100%;padding:11px;border:0;border-radius:8px;background:#2f8f68;color:#fff;font-size:16px;cursor:pointer}.err{color:#ff9b9b;min-height:18px}</style></head>'
    + '<body><form method="post" action="/api/login"><h2>Whale 控制台</h2><p>首次登录密码在 data/console-password.txt。</p>'
    + '<input name="password" type="password" autocomplete="current-password" placeholder="密码" autofocus>'
    + '<button type="submit">登录</button><p class="err">' + String(error || '') + '</p></form></body></html>';
}

const LOG_FILES = {
  adapter: path.join(ROOT, 'data', 'adapter.log'),
  wechatBridge: path.join(ROOT, 'data', 'wechat-bridge-4x.log'),
  web: WEB_LOG,
  qqTransport: path.join(QQ_ROOT, 'adapter-transport.log'),
  qqSnowluma: path.join(QQ_ROOT, 'adapter-transport.log'),
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || HOST}`);
    if (url.pathname === '/login' && req.method === 'GET') {
      return sendHtml(res, 200, loginPage());
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const ip = String(req.socket && req.socket.remoteAddress || 'unknown');
      const now = Date.now();
      const state = loginFailures.get(ip) || { count: 0, at: 0 };
      if (now - state.at > 5 * 60 * 1000) { state.count = 0; state.at = now; }
      if (state.count >= 8) return sendHtml(res, 429, loginPage('尝试过多，5 分钟后再试。'));
      let password = '';
      try {
        const body = await readBody(req, 8 * 1024);
        password = new URLSearchParams(body).get('password') || '';
      } catch { /* empty */ }
      if (!verifyPassword(password)) {
        state.count += 1;
        state.at = now;
        loginFailures.set(ip, state);
        return sendHtml(res, 401, loginPage('密码不对。'));
      }
      loginFailures.delete(ip);
      res.setHeader('set-cookie', AUTH_COOKIE + '=' + encodeURIComponent(makeSession()) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + Math.floor(AUTH_TTL_MS / 1000));
      res.writeHead(302, { location: '/' });
      return res.end();
    }
    if (url.pathname === '/logout') {
      res.setHeader('set-cookie', AUTH_COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
      res.writeHead(302, { location: '/login' });
      return res.end();
    }
    if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true });
    if (!hasSession(req)) {
      if (url.pathname.startsWith('/api/')) return sendJson(res, 401, { ok: false, error: 'login required' });
      res.writeHead(302, { location: '/login' });
      return res.end();
    }
    if (url.pathname === '/api/tasks/cancel' && req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return sendJson(res,415,{ok:false,error:'JSON required'});
      return sendJson(res,200,await adapterFetch('/api/tasks/cancel',{method:'POST',body:await readBody(req)}));
    }
    if (url.pathname === '/api/diagnostics' && req.method === 'GET') {
      res.setHeader('Cache-Control','no-store');
      return sendJson(res,200,await adapterFetch('/api/diagnostics'));
    }
    if (url.pathname === '/api/status') {
      return sendJson(res, 200, await getStatus());
    }
    if (url.pathname === '/api/services' && req.method === 'GET') {
      return sendJson(res, 200, await getServices({ root: ROOT, qqRoot: QQ_ROOT, checkPort, readSignals }));
    }
    const serviceStop = url.pathname.match(/^\/api\/services\/([a-z-]+)\/stop$/);
    if (serviceStop && req.method === 'POST') {
      const result = await stopService(serviceStop[1], { root: ROOT, qqRoot: QQ_ROOT, checkPort });
      return sendJson(res, result.status, result);
    }
    const serviceStart = url.pathname.match(/^\/api\/services\/([a-z-]+)\/start$/);
    if (serviceStart && req.method === 'POST') {
      const raw = await readBody(req);
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      const result = await startService(serviceStart[1], { root: ROOT, qqRoot: QQ_ROOT, checkPort }, body);
      return sendJson(res, result.status, result);
    }
    if (url.pathname === '/api/logs') {
      const source = String(url.searchParams.get('source') || 'adapter');
      const file = LOG_FILES[source];
      if (!file) return sendJson(res, 404, { ok: false, error: 'unknown log source' });
      const lines = Math.min(300, Math.max(10, Number(url.searchParams.get('tail')) || 80));
      return sendJson(res, 200, { ok: true, source, file: path.basename(file), lines: tail(file, lines) });
    }
    if (url.pathname === '/api/platforms') {
      return sendJson(res, 200, {
        ok: true,
        platforms: [
          { id: 'wechat', name: '微信', transport: 'wechat bridge' },
          { id: 'qq', name: 'QQ', transport: 'SnowLuma OneBot → transport-only' },
        ],
        snowlumaUrl: SNOWLUMA_URL,
      });
    }
    if (url.pathname === '/api/persona' && req.method === 'GET') {
      return sendJson(res, 200, await adapterFetch('/api/persona'));
    }
    if (url.pathname === '/api/persona' && req.method === 'PUT') {
      const raw = await readBody(req, 1024 * 1024);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await adapterFetch('/api/persona', {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
    if (url.pathname === '/api/model/probe' && req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return sendJson(res,415,{ok:false,error:'JSON required'});
      return sendJson(res,200,await adapterFetch('/api/model/probe',{method:'POST',body:await readBody(req),signal:AbortSignal.timeout(130000)}));
    }
    if (url.pathname === '/api/model/judge' && req.method === 'PUT') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await adapterFetch('/api/model/judge', {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
    if (url.pathname === '/api/model' && req.method === 'GET') {
      return sendJson(res, 200, await adapterFetch('/api/model'));
    }
    if (url.pathname === '/api/model' && req.method === 'PUT') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await adapterFetch('/api/model', {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
    const styleAction = url.pathname.match(/^\/api\/style\/(status|data|feedback|corpus|learn|apply|undo)$/);
    if (styleAction) {
      if (req.method === 'GET' && (styleAction[1] === 'status' || styleAction[1] === 'data')) {
        return sendJson(res, 200, await adapterFetch('/api/style/' + styleAction[1]));
      }
      if (req.method === 'POST') {
        const raw = await readBody(req);
        let body;
        try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
        return sendJson(res, 200, await adapterFetch('/api/style/' + styleAction[1], {
          ...(styleAction[1] === 'learn' ? { signal:AbortSignal.timeout(130000) } : {}),
          method: 'POST',
          body: JSON.stringify(body),
        }));
      }
    }
    if (url.pathname === '/api/online' && req.method === 'GET') {
      return sendJson(res, 200, await adapterFetch('/api/platforms/online'));
    }
    if (url.pathname === '/api/online' && req.method === 'PUT') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await adapterFetch('/api/platforms/online', {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
    if (url.pathname === '/api/access' && req.method === 'GET') {
      const platform = String(url.searchParams.get('platform') || '');
      const suffix = platform ? '?platform=' + encodeURIComponent(platform) : '';
      return sendJson(res, 200, await adapterFetch('/api/platforms/access' + suffix));
    }
    if (url.pathname === '/api/seen' && req.method === 'GET') {
      const platform = String(url.searchParams.get('platform') || '');
      const suffix = platform ? '?platform=' + encodeURIComponent(platform) : '';
      return sendJson(res, 200, await adapterFetch('/api/platforms/seen' + suffix));
    }
    if (url.pathname === '/api/access' && req.method === 'PUT') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await adapterFetch('/api/platforms/access', {
        method: 'PUT',
        body: JSON.stringify(body),
      }));
    }
    if (url.pathname === '/api/slang' && (req.method === 'GET' || req.method === 'POST')) {
      const raw = req.method === 'POST' ? await readBody(req) : '';
      return sendJson(res, 200, await adapterFetch(url.pathname + url.search, {
        method: req.method,
        body: req.method === 'POST' ? raw : undefined,
      }));
    }
    const slangMatch = url.pathname.match(/^\/api\/slang\/([^/]+)$/);
    if (slangMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      const raw = req.method === 'PUT' ? await readBody(req) : '';
      return sendJson(res, 200, await adapterFetch(url.pathname, {
        method: req.method,
        body: req.method === 'PUT' ? raw : undefined,
      }));
    }
    if (url.pathname === '/api/slang/clear' && req.method === 'POST') {
      return sendJson(res, 200, await adapterFetch(url.pathname, { method: 'POST', body: '{}' }));
    }
    if (url.pathname === '/api/identity/resolve' && req.method === 'GET') {
      const qs = new URLSearchParams({
        platform: url.searchParams.get('platform') || '',
        userId: url.searchParams.get('userId') || '',
        chatId: url.searchParams.get('chatId') || '',
      });
      return sendJson(res, 200, await memoryFetch('/identity/resolve?' + qs.toString()));
    }
    if (url.pathname === '/api/identity' && req.method === 'GET') {
      return sendJson(res, 200, await memoryFetch('/identity/list'));
    }
    if (url.pathname === '/api/facts' && req.method === 'POST') {
      const raw = await readBody(req, 1024 * 1024);
      return sendJson(res, 200, await memoryFetch('/facts', { method: 'POST', body: raw }));
    }
    if (url.pathname === '/api/provenance' && req.method === 'POST') {
      const raw = await readBody(req, 64 * 1024);
      return sendJson(res, 200, await memoryFetch('/provenance', { method: 'POST', body: raw }));
    }
    if (url.pathname === '/api/corrections' && req.method === 'GET') {
      return sendJson(res, 200, await memoryFetch('/correction/list'));
    }
    if (url.pathname === '/api/conflicts' && req.method === 'GET') {
      return sendJson(res, 200, await memoryFetch('/conflict/list'));
    }
    const conflictAction = url.pathname.match(/^\/api\/conflicts\/(approve|reject)$/);
    if (conflictAction && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await memoryFetch('/conflict/' + conflictAction[1], {
        method: 'POST',
        body: JSON.stringify(body),
      }));
    }
    const correctionAction = url.pathname.match(/^\/api\/corrections\/(approve|reject)$/);
    if (correctionAction && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await memoryFetch('/correction/' + correctionAction[1], {
        method: 'POST',
        body: JSON.stringify(body),
      }));
    }
    if ((url.pathname === '/api/identity/member' || url.pathname === '/api/identity/member/remove') && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await memoryFetch(url.pathname.replace('/api', ''), {
        method: 'POST',
        body: JSON.stringify(body),
      }));
    }
    const identityAction = url.pathname.match(/^\/api\/identity\/(approve|reject|split|reopen|update|propose)$/);
    if (identityAction && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await memoryFetch('/identity/' + identityAction[1], {
        method: 'POST',
        body: JSON.stringify(body),
      }));
    }
    if (url.pathname === '/api/image-requests' && req.method === 'GET') {
      return sendJson(res, 200, await adapterFetch('/api/image-requests'));
    }
    const imageDecision = url.pathname.match(/^\/api\/image-requests\/([^/]+)\/decision$/);
    if (imageDecision && req.method === 'POST') {
      const raw = await readBody(req);
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      return sendJson(res, 200, await adapterFetch('/api/image-requests/' + encodeURIComponent(imageDecision[1]) + '/decision', {
        method: 'POST',
        body: JSON.stringify(body),
      }));
    }
    if (url.pathname === '/image-approvals' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>生图审批</title>
<style>body{font:15px system-ui;margin:24px;background:#f7f7f5;color:#222}button{margin-right:8px;padding:6px 12px}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}.pending{color:#a60}.done{color:#087}.err{color:#b00}code{font-size:12px}</style>
<h1>生图审批</h1><p>非主人请求在这里批准/拒绝；批准后自动生成并回给请求者。</p><p><button onclick="load()">刷新</button></p><div id="msg"></div><table><thead><tr><th>ID / 请求者</th><th>Prompt</th><th>状态</th><th>操作</th></tr></thead><tbody id="rows"></tbody></table>
<script>async function load(){const r=await fetch('/api/image-requests');const d=await r.json();const rows=document.getElementById('rows');rows.innerHTML='';(d.items||[]).forEach(x=>{const tr=document.createElement('tr');const can=x.status==='pending';tr.innerHTML='<td><code>'+x.id+'</code><br>'+x.scope+'</td><td>'+esc(x.prompt)+'</td><td class="'+x.status+'">'+x.status+'</td><td>'+(can?'<button onclick="dec(\\''+x.id+'\\',\\'approve\\')">批准</button><button onclick="dec(\\''+x.id+'\\',\\'reject\\')">拒绝</button>':'')+'</td>';rows.appendChild(tr)})}
function esc(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
async function dec(id,decision){const r=await fetch('/api/image-requests/'+id+'/decision',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({decision})});const d=await r.json();document.getElementById('msg').textContent=d.ok?'已处理':'失败: '+(d.error||'');load()}
load();setInterval(load,5000)</script>`);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { ok: false, error: 'read-only console' });
    }
    return serveStatic(res, url.pathname);
  } catch (e) {
    return sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[console] http://${HOST}:${PORT} (local)`);
  console.log(`[console] adapter=${ADAPTER_URL} qq=${QQ_ROOT} snowluma=${SNOWLUMA_URL}`);
});
