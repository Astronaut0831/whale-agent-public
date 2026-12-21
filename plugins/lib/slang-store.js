/**
 * 多端共享黑话库（platform-adapter 单一所有者）。
 *
 * - 数据：data/slang.json（数组，原子写；损坏时不覆盖）
 * - 归属：platform + scope。global 对全部端可见；qq/wechat 只对同端同会话可见。
 * - 状态：candidate / confirmed / rejected；只有控制台/API 能确认，学习器不能自动确认。
 * - 注入：只读 confirmed，且不带 evidence/群号/人名。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SLANG_STATUS = Object.freeze({
  CANDIDATE: 'candidate',
  CONFIRMED: 'confirmed',
  REJECTED: 'rejected',
});

export const SLANG_PLATFORMS = Object.freeze(['global', 'qq', 'wechat']);
export const SLANG_MAX_ENTRIES = 2000;
const FIELD_MAX = 300;
const CONTENT_MAX = 50;
const EVIDENCE_MAX = 12;
const EVIDENCE_TEXT_MAX = 80;

function clip(value, max) {
  const text = String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + '…';
}

function clean(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

export function normalizeSlangScope(value) {
  const scope = clean(value);
  if (!scope || scope === 'global') return 'global';
  // QQ 群号是数字；微信群/私聊是数字+@chatroom 或 wxid，不能只认纯数字。
  if (/^(?:group|private):[A-Za-z0-9_@.-]{1,100}$/.test(scope)) return scope;
  return 'global';
}

export function normalizeSlangPlatform(value) {
  const platform = clean(value).toLowerCase();
  return SLANG_PLATFORMS.includes(platform) ? platform : 'global';
}

function contentKey(value) {
  return clean(value)
    .replace(/[\s，。！？、；：""''（）()【】\[\]·…—~～!?.,]/g, '')
    .toLowerCase();
}

function mergeEvidence(existing, incoming) {
  const seen = new Set(existing.map((e) => JSON.stringify(e)));
  const out = existing.slice();
  for (const item of incoming || []) {
    if (!item || typeof item !== 'object') continue;
    const key = JSON.stringify(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.slice(-EVIDENCE_MAX);
}

export function normalizeSlangEntry(raw) {
  const entry = raw && typeof raw === 'object' ? raw : {};
  const platform = normalizeSlangPlatform(entry.platform);
  const scope = platform === 'global' ? 'global' : normalizeSlangScope(entry.scope);
  const status = [SLANG_STATUS.CANDIDATE, SLANG_STATUS.CONFIRMED, SLANG_STATUS.REJECTED].includes(entry.status)
    ? entry.status
    : SLANG_STATUS.CANDIDATE;
  const sources = Array.isArray(entry.sources)
    ? entry.sources.map((s) => clip(s, FIELD_MAX)).filter(Boolean).slice(-10)
    : [];
  const evidence = Array.isArray(entry.evidence)
    ? entry.evidence.slice(-EVIDENCE_MAX).map((ev) => {
      if (!ev || typeof ev !== 'object') return null;
      return {
        sender: clip(ev.sender, 80),
        text: clip(ev.text, EVIDENCE_TEXT_MAX),
        time: Number(ev.time) || 0,
        platform,
      };
    }).filter(Boolean)
    : [];
  return {
    id: String(entry.id || crypto.randomUUID()),
    platform,
    scope,
    content: clip(entry.content, CONTENT_MAX),
    meaning: clip(entry.meaning, FIELD_MAX),
    usage: clip(entry.usage, FIELD_MAX),
    example: clip(entry.example, FIELD_MAX),
    risk: clip(entry.risk, FIELD_MAX),
    sources,
    evidence,
    status,
    source: entry.source === 'manual' ? 'manual' : 'ai',
    count: Math.max(0, Number(entry.count) || 0),
    createdAt: String(entry.createdAt || new Date().toISOString()),
    updatedAt: String(entry.updatedAt || new Date().toISOString()),
  };
}

function loadEntries(file, { onCorrupt } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw new Error(`黑话库读取失败（${error?.code || 'unknown'}）：${error?.message ?? error}`);
  }
  if (!text.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const quarantine = `${file}.corrupt-${Date.now()}`;
    try { fs.writeFileSync(quarantine, text, 'utf8'); } catch { /* best effort */ }
    onCorrupt?.(quarantine);
    throw new Error(`黑话库 JSON 损坏，原文件已保存到 ${quarantine}`);
  }
  if (!Array.isArray(parsed)) {
    const quarantine = `${file}.corrupt-${Date.now()}`;
    try { fs.writeFileSync(quarantine, text, 'utf8'); } catch { /* best effort */ }
    onCorrupt?.(quarantine);
    throw new Error(`黑话库顶层不是数组，原文件已保存到 ${quarantine}`);
  }
  return parsed.map(normalizeSlangEntry).filter((e) => e.content);
}

function capEntries(entries, max = SLANG_MAX_ENTRIES) {
  const limit = Math.max(1, Number(max) || SLANG_MAX_ENTRIES);
  if (entries.length <= limit) return { entries, dropped: 0 };
  const rank = (e) => (e.status === SLANG_STATUS.CONFIRMED ? 2 : e.status === SLANG_STATUS.CANDIDATE ? 1 : 0);
  const kept = [...entries].sort((a, b) => rank(b) - rank(a)
    || (b.count || 0) - (a.count || 0)
    || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, limit);
  return { entries: kept, dropped: entries.length - kept.length };
}

export function slangVisible(entry, { platform, scope } = {}) {
  const p = normalizeSlangPlatform(platform);
  const s = normalizeSlangScope(scope);
  if (entry.platform === 'global') return true;
  if (entry.platform !== p) return false;
  return entry.scope === 'global' || entry.scope === s;
}

export function buildSlangContext(entries, { platform, scope, max = 8 } = {}) {
  const confirmed = (entries || [])
    .filter((e) => e.status === SLANG_STATUS.CONFIRMED && e.content && e.meaning)
    .filter((e) => slangVisible(e, { platform, scope }))
    .sort((a, b) => (b.count || 0) - (a.count || 0))
    .slice(0, Math.max(1, Math.min(30, Number(max) || 8)));
  if (!confirmed.length) return '';
  const lines = confirmed.map((e) => {
    let line = `- ${clip(e.content, CONTENT_MAX)}：${clip(e.meaning, FIELD_MAX)}`;
    if (e.usage) line += `（用法：${clip(e.usage, FIELD_MAX)}）`;
    if (e.example) line += `（例：${clip(e.example, FIELD_MAX)}）`;
    return line;
  });
  return `【群聊黑话表 · 已审核】\n${lines.join('\n')}\n（知道即可，不要刻意堆砌；不要复述群号、人名或证据。）`;
}

export function createSlangStore({ dataDir, maxEntries = SLANG_MAX_ENTRIES, onCorrupt } = {}) {
  const dir = String(dataDir || '');
  if (!dir) throw new Error('createSlangStore: dataDir is required');
  const file = path.join(dir, 'slang.json');
  let entries = loadEntries(file, { onCorrupt });

  function save() {
    const capped = capEntries(entries, maxEntries);
    entries = capped.entries;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), { encoding: 'utf8', flush: true });
    fs.renameSync(tmp, file);
    return { dropped: capped.dropped };
  }

  function list({ platform, scope, status } = {}) {
    return entries
      .filter((e) => !status || e.status === status)
      .filter((e) => !platform || e.platform === normalizeSlangPlatform(platform))
      .filter((e) => !scope || e.scope === normalizeSlangScope(scope))
      .map((e) => ({ ...e, evidence: [...e.evidence], sources: [...e.sources] }));
  }

  function validateScope(input, entry) {
    if ((input.platform && input.platform !== entry.platform) || (input.scope && input.scope !== entry.scope))
      throw Error('词条的适用范围无效');
  }

  function upsert(input = {}) {
    const next = normalizeSlangEntry(input);
    validateScope(input, next);
    if (!next.content) throw new Error('黑话内容不能为空');
    const existing = entries.find((e) => contentKey(e.content) === contentKey(next.content)
      && e.platform === next.platform
      && e.scope === next.scope);
    if (existing) {
      if (input.source === 'manual') throw Error('此范围内已有同名词条，请直接编辑');
      const merged = normalizeSlangEntry({
        ...existing,
        ...(existing.status === SLANG_STATUS.CANDIDATE && existing.source !== 'manual' ? next : {}),
        id: existing.id,
        // 人工审核结果不能被后续候选提取覆盖。
        status: existing.status,
        source: existing.source,
        createdAt: existing.createdAt,
        count: existing.count + Math.max(1, Number(next.count) || 1),
        evidence: mergeEvidence(existing.evidence, next.evidence),
        sources: [...new Set([...existing.sources, ...next.sources])].slice(-10),
        updatedAt: new Date().toISOString(),
      });
      entries[entries.indexOf(existing)] = merged;
      save();
      return { entry: merged, created: false };
    }
    const created = normalizeSlangEntry({
      ...next,
      count: Math.max(1, Number(next.count) || 1),
      evidence: mergeEvidence([], next.evidence),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    entries.push(created);
    save();
    return { entry: created, created: true };
  }

  function update(id, patch = {}) {
    const index = entries.findIndex((e) => e.id === id);
    if (index < 0) return null;
    if (patch.updatedAt && patch.updatedAt !== entries[index].updatedAt)
      throw Error('词条已变化，请刷新后重新核对');
    const next = normalizeSlangEntry({
      ...entries[index],
      ...patch,
      id: entries[index].id,
      platform: patch.platform === undefined ? entries[index].platform : patch.platform,
      scope: patch.scope === undefined ? entries[index].scope : patch.scope,
      content: patch.content === undefined ? entries[index].content : patch.content,
      updatedAt: new Date().toISOString(),
    });
    validateScope(patch, next);
    if (!next.content || (next.status === SLANG_STATUS.CONFIRMED && !next.meaning)) throw Error('请填写词条和含义');
    if (entries.some((e, i) => i !== index && e.platform === next.platform && e.scope === next.scope &&
      contentKey(e.content) === contentKey(next.content))) throw Error('此范围内已有同名词条');
    entries[index] = next;
    save();
    return next;
  }

  function setStatus(id, status) {
    if (![SLANG_STATUS.CONFIRMED, SLANG_STATUS.REJECTED].includes(status)) {
      throw new Error('status 只认 confirmed / rejected');
    }
    return update(id, { status });
  }

  function remove(id) {
    const index = entries.findIndex((e) => e.id === id);
    if (index < 0) return false;
    entries.splice(index, 1);
    save();
    return true;
  }

  function clear() {
    entries = [];
    save();
  }

  function context(opts = {}) {
    return buildSlangContext(entries, opts);
  }

  function stats() {
    const byStatus = { candidate: 0, confirmed: 0, rejected: 0 };
    const byPlatform = { global: 0, qq: 0, wechat: 0 };
    for (const e of entries) {
      byStatus[e.status] = (byStatus[e.status] || 0) + 1;
      byPlatform[e.platform] = (byPlatform[e.platform] || 0) + 1;
    }
    return { total: entries.length, byStatus, byPlatform };
  }

  return { file, list, upsert, update, setStatus, remove, clear, context, stats };
}
