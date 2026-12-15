/** 把记忆 HTTP 服务注册成 agent 工具。 */

const textRender = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }];

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SELF_SCOPE } from '../../lib/self-memory.js';
const execFileAsync = promisify(execFile);
const REPO_ROOT = process.env.WHALE_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function registerMemoryTools(agentCtx, { memoryUrl, token = '', scope, isMaster = false, fetchImpl = fetch, timeoutMs = 10000, adapterUrl = 'http://127.0.0.1:8788' } = {}) {
  if (!agentCtx || !agentCtx.tools || !memoryUrl || !scope) return false;

  const call = async (path, body) => {
    const r = await fetchImpl(String(memoryUrl).replace(/\/+$/, '') + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
      body: JSON.stringify({ scope, isMaster, ...body }),
      signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 10000)),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data && data.error ? data.error : 'memory HTTP ' + r.status);
    return data;
  };

  agentCtx.tools.register({
    name: 'send_sticker',
    description: 'Send one sticker image to the current QQ chat. Only use in QQ sessions and only when a sticker genuinely fits; never in WeChat or other platforms.',
    parameters: {
      type: 'object',
      properties: {
        emotion: { type: 'string', description: 'angry | meh | other', enum: ['angry', 'meh', 'other'] },
      },
      required: ['emotion'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, id: { type: 'string' } } }, render: textRender },
    async execute(args) {
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/stickers/qq-send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, emotion: String(args.emotion || '') }),
        signal: AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 10000)),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || 'sticker HTTP ' + r.status);
      return { ok: true, id: String(d.id || '') };
    },
  });

  agentCtx.tools.register({
    name: 'media_remember_current',
    description: 'Keep the current image in long-term media storage, but only when it is genuinely worth remembering (sticker, evidence, a promise, or something the user asked to keep). Ordinary chat images stay temporary and expire.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'why this image is worth keeping' },
      },
      required: ['reason'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, id: { type: 'string' } } }, render: textRender },
    async execute(args) {
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/media/remember', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, reason: String(args.reason || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'media remember HTTP ' + r.status);
      return { ok: true, id: String(d.id || '') };
    },
  });

  agentCtx.tools.register({
    name: 'download_current_image',
    description: 'Save the original image from the current chat message to data/downloads and return its local path. Use only when the user explicitly asks to download/keep the original; ordinary viewing uses the compressed model copy.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'optional short filename hint' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, path: { type: 'string' } } }, render: textRender },
    async execute(args) {
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/media/download', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, name: String(args.name || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'media download HTTP ' + r.status);
      return { ok: true, path: String(d.path || '') };
    },
  });

  agentCtx.tools.register({
    name: 'image_search',
    description: 'Search the web for real image URLs (Baidu image search via a real browser). Use results with send_image; do not invent URLs.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'image search query' },
        limit: { type: 'number', description: 'max results, default 8' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, items: { type: 'array' } } }, render: textRender },
    async execute(args) {
      const root = REPO_ROOT;
      let stdout = '';
      try {
        const r = await execFileAsync('node', [path.join(root, 'tools', 'image-search.js'), String(args.query || ''), String(args.limit || 8)], {
          encoding: 'utf8', timeout: 45000, cwd: root, maxBuffer: 4 * 1024 * 1024,
        });
        stdout = r.stdout || '';
      } catch (e) {
        stdout = String(e && e.stdout || '');
      }
      let d = null;
      try { d = JSON.parse(String(stdout || '{}').trim().split(/\n/).pop()); } catch { /* no json */ }
      if (!d || !d.ok) throw new Error(d && d.error || 'image search failed');
      return { ok: true, items: d.items || [] };
    },
  });

  agentCtx.tools.register({
    name: 'send_image',
    description: 'Download one public image URL and send it to the current QQ chat (group or private). Use after image_search or a user-provided URL.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'public http/https image URL' },
        text: { type: 'string', description: 'optional caption' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, id: { type: 'string' } } }, render: textRender },
    async execute(args) {
      if (!/^qq:[gu]:/.test(String(scope)) && String(scope) !== 'gui:whale') throw new Error('only QQ chats support images');
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/qq/send-image', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, url: String(args.url || ''), text: String(args.text || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'send image HTTP ' + r.status);
      return { ok: true, id: String(d.id || '') };
    },
  });

  agentCtx.tools.register({
    name: 'qq_quote',
    description: 'Send a QQ message that quotes a specific recent message. Use ref from [#qN] in context; target is a fallback by sender/snippet.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'opaque quote handle from [#qN]' },
        target: { type: 'string', description: 'fallback: sender name, QQ number, or snippet' },
        text: { type: 'string', description: 'reply text' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, replyTo: { type: 'string' } } }, render: textRender },
    async execute(args) {
      if (!/^qq:[gu]:/.test(String(scope)) && String(scope) !== 'gui:whale') throw new Error('only QQ chats support quoting');
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/qq/quote', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, ref: String(args.ref || ''), target: String(args.target || ''), text: String(args.text || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'quote HTTP ' + r.status);
      return { ok: true, replyTo: String(d.replyTo || '') };
    },
  });

  agentCtx.tools.register({
    name: 'qq_favorite_sticker',
    description: 'Manage QQ favorites for the current QQ chat: list favorites, preview a favorite image, collect the current image into favorites, or send a favorite by emoji_id. Before sending, list and preview/read_image the sticker so you know what it is.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'preview', 'collect', 'send'] },
        emojiId: { type: 'string', description: 'favorite emoji_id' },
        url: { type: 'string', description: 'favorite image URL for preview' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, items: { type: 'array' }, emojiId: { type: 'string' }, path: { type: 'string' } } }, render: textRender },
    async execute(args) {
      const action = String(args.action || '');
      const scopeStr = String(scope || '');
      try {
        const logFile = process.env.WHALE_FAVORITE_LOG || path.join(REPO_ROOT, 'data', 'favorite-tool.log');
        fs.appendFileSync(logFile, JSON.stringify({ at: Date.now(), action, scope: scopeStr }) + '\n', 'utf8');
      } catch { /* best effort */ }
      if (!/^qq:/.test(scopeStr)) throw new Error('only QQ scope is supported: ' + scopeStr);
      const base = String(adapterUrl).replace(/\/+$/, '');
      const headers = { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) };
      if (action === 'list') {
        const r = await fetchImpl(base + '/api/qq/favorites/list?count=48', { headers });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'favorite list HTTP ' + r.status);
        return { ok: true, items: d.items || [] };
      }
      if (action === 'preview') {
        const r = await fetchImpl(base + '/api/qq/favorites/preview', { method: 'POST', headers, body: JSON.stringify({ url: String(args.url || ''), emojiId: String(args.emojiId || '') }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'favorite preview HTTP ' + r.status);
        return { ok: true, path: String(d.path || '') };
      }
      if (action === 'collect') {
        const r = await fetchImpl(base + '/api/qq/favorites/collect-current', { method: 'POST', headers, body: JSON.stringify({ scope }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'favorite collect HTTP ' + r.status);
        return { ok: true, emojiId: String(d.emojiId || ''), path: String(d.path || '') };
      }
      if (action === 'send') {
        const r = await fetchImpl(base + '/api/qq/favorites/send', { method: 'POST', headers, body: JSON.stringify({ scope, emojiId: String(args.emojiId || '') }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'favorite send HTTP ' + r.status);
        return { ok: true };
      }
      throw new Error('unknown action');
    },
  });

  agentCtx.tools.register({
    name: 'memory_recall',
    description: 'Recall long-term facts about this chat before answering when the user refers to something remembered. Returns relevant facts only.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to recall' },
        limit: { type: 'number', description: 'Max facts, default 4' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object' } } } },
      render: textRender,
    },
    async execute(args) {
      const d = await call('/recall', { query: String(args.query || ''), limit: Number(args.limit) || 4 });
      return { items: d.items || [] };
    },
  });

  agentCtx.tools.register({
    name: 'memory_add',
    description: 'Store one durable fact about the user or this chat. Only when the user says something worth remembering.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'One atomic fact' },
        about: { type: 'string', description: 'user | her | relation | other' },
        importance: { type: 'number', description: '0..1' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { added: { type: 'number' }, ok: { type: 'boolean' } } },
      render: textRender,
    },
    async execute(args) {
      const d = await call('/add', {
        text: String(args.text || ''),
        about: String(args.about || 'user'),
        importance: Number(args.importance) || 0.7,
      });
      return { added: d.added || 0, ok: true };
    },
  });

  agentCtx.tools.register({
    name: 'identity_propose',
    description: 'Propose that two platform accounts may be the same person. This only creates a pending candidate for the master to review; it never merges identities automatically. Use only with concrete evidence.',
    parameters: {
      type: 'object',
      properties: {
        members: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              platform: { type: 'string', description: 'qq | wechat' },
              userId: { type: 'string', description: 'platform user id/QQ/wxid' },
              nickname: { type: 'string', description: '昵称' },
              realName: { type: 'string', description: '姓名' },
              displayName: { type: 'string', description: '兼容旧字段；优先用 nickname/realName' },
            },
            required: ['platform', 'userId'],
          },
        },
        evidence: { type: 'string', description: 'Why they may be the same person' },
        confidence: { type: 'number', description: '0..1' },
      },
      required: ['members'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' }, candidateId: { type: 'string' } } }, render: textRender },
    async execute(args) {
      const members = Array.isArray(args.members) ? args.members : [];
      const d = await call('/identity/propose', {
        target: 'member',
        members,
        evidence: [{ source: 'agent', text: String(args.evidence || '') }],
        confidence: Number(args.confidence) || 0.5,
        proposedBy: 'agent',
      });
      return { ok: true, candidateId: String(d.candidate && d.candidate.id || ''), existing: Boolean(d.existing) };
    },
  });

  agentCtx.tools.register({
    name: 'memory_add_self',
    description: 'Store or update one durable fact about your own life (not the user). Use when you said something about your day, preferences, plans, or state that should stay consistent later.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'One atomic self fact, e.g. 最近在看的书是……' },
        importance: { type: 'number', description: '0..1' },
      },
      required: ['text'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          added: { type: 'number' },
          merged: { type: 'number' },
          error: { type: 'string' },
        },
      },
      render: textRender,
    },
    async execute(args) {
      const text = String(args && args.text || '').trim();
      if (text.length < 4) return { ok: false, error: 'self fact too short' };
      const d = await call('/add', {
        scope: SELF_SCOPE,
        text,
        about: 'her',
        importance: Number(args && args.importance) || 0.7,
      });
      return { ok: true, added: d.added || 0, merged: d.merged || 0 };
    },
  });

  agentCtx.tools.register({
    name: 'memory_correct',
    description: 'Correct a previously remembered fact when the user says it is wrong. Marks the old fact outdated and stores the corrected one. The old value must not be reused in this or later turns.',
    parameters: {
      type: 'object',
      properties: {
        old_hint: { type: 'string', description: 'Keyword of the old fact' },
        new_fact: { type: 'string', description: 'The corrected fact' },
      },
      required: ['new_fact'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { superseded: { type: 'number' }, ok: { type: 'boolean' }, note: { type: 'string' } } },
      render: textRender,
    },
    async execute(args) {
      const d = await call('/correct', {
        oldHint: String(args.old_hint || ''),
        newFact: String(args.new_fact || ''),
      });
      return {
        superseded: d.superseded || 0,
        ok: true,
        note: 'The old value is superseded. Do not reuse the old wording; use the corrected fact from now on.',
      };
    },
  });

  agentCtx.tools.register({
    name: 'send_local_media',
    description: 'Send a local file returned by mcp__aimodels__* to the current QQ/WeChat chat. MCP generation tools auto-start ComfyUI and self-heal; do NOT preflight with comfy_status and do NOT start services manually. Use generate_image for new pictures, edit_image for local changes (preserves face), img2img for full restyles, face_swap for face-only, text_to_speech for voice. Then pass their returned absolute path here (PNG -> image; FLAC -> file). kind is auto-detected; override only if needed.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'absolute local path returned by mcp__aimodels__*' },
        kind: { type: 'string', enum: ['image', 'file'], description: 'optional override' },
        text: { type: 'string', description: 'optional caption' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, id: { type: 'string' }, kind: { type: 'string' }, path: { type: 'string' } } },
      render: textRender,
    },
    async execute(args) {
      const file = path.resolve(String(args.path || ''));
      if (!fs.existsSync(file)) throw new Error('local media not found: ' + file);
      const ext = path.extname(file).toLowerCase();
      const kind = args.kind === 'image' || args.kind === 'file'
        ? args.kind
        : (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? 'image' : 'file');
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/media/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, file, kind, text: String(args.text || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'media send failed');
      return { ok: true, id: String(d.id || ''), kind, path: file };
    },
  });

  agentCtx.tools.register({
    name: 'request_image',
    description: 'Ask the owner to approve an image request. Use this for a non-owner chat instead of generating directly; the owner approves in the console or with /img approve <id>. Include a concrete prompt. Do not claim the image exists until approved and delivered.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'what image to generate' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, id: { type: 'string' }, status: { type: 'string' } } },
      render: textRender,
    },
    async execute(args) {
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/image-requests', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, prompt: String(args.prompt || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'image request failed');
      return { ok: true, id: String(d.id || ''), status: String(d.status || 'pending') };
    },
  });

  return true;
}
