import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readBody, sendJson } from './http-utils.js';

const MAX_ITEMS = 50;

export function installImageApproval({
  file, token = '', enqueue, log = () => {}, aiDir = process.env.WHALE_AI_DIR || 'D:/AI',
  comfyUrl = process.env.WHALE_COMFY_URL || 'http://127.0.0.1:8188',
  isMaster = () => false,
} = {}) {
  const comfyPy = path.join(aiDir, 'ComfyUI', '.venv', 'Scripts', 'python.exe');
  const load = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
      if (e && e.code !== 'ENOENT') log({ kind: 'image-approval-load-fail', error: String(e.message || e).slice(0, 200) });
      return { version: 1, items: [] };
    }
  };
  const save = (data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(data, null, 2), 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  };
  const auth = (req) => {
    const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String((req.socket && req.socket.remoteAddress) || ''));
    return loopback || !token || String(req.headers['x-bot-token'] || '') === String(token);
  };
  const update = (id, patch) => {
    const data = load();
    const item = (data.items || []).find((x) => x.id === String(id));
    if (!item) return null;
    Object.assign(item, patch, { updatedAt: Date.now() });
    save(data);
    return item;
  };
  const list = () => (load().items || []).slice(0, MAX_ITEMS);

  const create = ({ scope, prompt } = {}) => {
    const m = String(scope || '').match(/^(wechat|qq):([gu]):(.+)$/);
    if (!m) throw new Error('image request needs a chat scope');
    const item = {
      id: 'img_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex'),
      scope: String(scope), platform: m[1], chatType: m[2] === 'g' ? 'group' : 'private',
      chatId: m[3], prompt: String(prompt || '').trim().slice(0, 1000),
      status: 'pending', createdAt: Date.now(), decidedAt: 0, result: '', error: '',
    };
    if (!item.prompt) throw new Error('image request needs a prompt');
    const data = load();
    data.items = [item, ...(data.items || [])].slice(0, MAX_ITEMS);
    save(data);
    log({ kind: 'image-approval-created', id: item.id, scope: item.scope, prompt: item.prompt.slice(0, 80) });
    return item;
  };

  const run = async (item) => {
    try {
      const r = await fetch(String(comfyUrl).replace(/\/+$/, '') + '/system_stats', { signal: AbortSignal.timeout(1800) });
      if (!r.ok) throw new Error('status ' + r.status);
    } catch {
      update(item.id, { status: 'service-down', error: 'ComfyUI 服务没起' });
      return;
    }
    update(item.id, { status: 'generating' });
    const child = spawn(comfyPy, [path.join(aiDir, 'gen.py'), item.prompt, '--w', '512', '--h', '512', '--steps', '8'], {
      cwd: aiDir, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    let out = '';
    child.stdout.on('data', (b) => { out += String(b); });
    child.stderr.on('data', (b) => { out += String(b); });
    child.on('error', (e) => update(item.id, { status: 'error', error: String(e.message || e).slice(0, 300) }));
    child.on('close', (code) => {
      const m = out.match(/(?:->|输出:)\s*([A-Za-z]:\\[^\r\n]+?\.png)/i);
      const filePath = m ? m[1] : '';
      if (code !== 0 || !filePath || !fs.existsSync(filePath)) {
        update(item.id, { status: 'error', error: 'generation failed: ' + out.slice(-300) });
        return;
      }
      enqueue({
        platform: item.platform, chatId: item.chatId, chatType: item.chatType,
        kind: 'image', file: filePath, text: '',
      });
      update(item.id, { status: 'done', result: filePath, decidedAt: Date.now() });
      log({ kind: 'image-approval-done', id: item.id, path: filePath });
    });
  };

  const decide = (id, decision) => {
    const item = update(id, { status: decision === 'approve' ? 'approved' : 'rejected', decidedAt: Date.now() });
    if (!item) return null;
    if (decision === 'approve') run(item);
    return item;
  };

  const command = (payload) => {
    const text = String(payload.text || payload.content || '').trim();
    const m = text.match(/^\/img(?:\s+(pending|list|approve|reject))?(?:\s+(\S+))?$/i);
    if (!m) return null;
    if (!isMaster(payload)) return { ok: false, bubbles: ['只有主人可以审批生图请求。'] };
    if (!m[1] || m[1] === 'pending' || m[1] === 'list') {
      const items = list().filter((x) => x.status === 'pending');
      return { ok: true, bubbles: items.length ? items.map((x) => `${x.id} | ${x.scope} | ${x.prompt}`) : ['没有待审批的生图请求。'] };
    }
    const item = list().find((x) => x.id === String(m[2] || ''));
    if (!item) return { ok: false, bubbles: ['找不到这个生图请求。'] };
    if (item.status !== 'pending') return { ok: false, bubbles: [`请求 ${item.id} 已经是 ${item.status}。`] };
    decide(item.id, m[1]);
    return { ok: true, bubbles: [m[1] === 'approve' ? `已批准 ${item.id}，生成中。` : `已拒绝 ${item.id}。`] };
  };

  async function handle(req, res, url) {
    if (url.pathname === '/api/image-requests' && req.method === 'GET') {
      if (!auth(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' }), true;
      return sendJson(res, 200, { ok: true, items: list() }), true;
    }
    if (url.pathname === '/api/image-requests' && req.method === 'POST') {
      if (!auth(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' }), true;
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        const item = create(body);
        return sendJson(res, 200, { ok: true, id: item.id, status: item.status }), true;
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e.message || e) }), true;
      }
    }
    const dm = url.pathname.match(/^\/api\/image-requests\/([^/]+)\/decision$/);
    if (dm && req.method === 'POST') {
      if (!auth(req)) return sendJson(res, 401, { ok: false, error: 'unauthorized' }), true;
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        const item = decide(dm[1], body.decision === 'approve' ? 'approve' : 'reject');
        if (!item) return sendJson(res, 404, { ok: false, error: 'not found' }), true;
        return sendJson(res, 200, { ok: true, item }), true;
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e.message || e) }), true;
      }
    }
    return false;
  }

  return { handle, command, list, create, decide };
}
