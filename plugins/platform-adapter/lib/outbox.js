/** adapter 内置下行队列：兼容旧 bot 的 outbox.json 结构。 */

import fs from 'node:fs';
import path from 'node:path';
import atomic from '../../../src/atomic-write.js';
import { repoRoot } from '../../lib/runtime.js';

const MAX_ITEMS = 200;
const MAX_DEAD = 500;
let FILE = path.join(repoRoot, 'data', 'outbox.json');
let DEAD_FILE = path.join(repoRoot, 'data', 'outbox-dead.json');

export function setOutboxFile(file) {
  if (!file) return;
  FILE = String(file);
  const base = path.basename(FILE).replace(/\.json$/i, '');
  DEAD_FILE = path.join(path.dirname(FILE), base + '-dead.json');
}

export class OutboxStorageError extends Error {
  constructor(operation, file, cause) {
    super(`outbox ${operation} failed for ${path.basename(file)}`, { cause });
    this.code = cause.code || 'OUTBOX_INVALID_DATA';
  }
}

function readQueue(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data?.items) || (data.dead !== undefined && !Array.isArray(data.dead))) {
      throw new TypeError('invalid outbox shape');
    }
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return { items: [] };
    throw new OutboxStorageError('read', file, error);
  }
}

function load() {
  const data = readQueue(FILE);
  // A legacy dead-letter file remains a read-only source until the first write.
  data.dead ??= readQueue(DEAD_FILE).items;
  return data;
}

function save(data) {
  try {
    atomic.writeFileAtomic(FILE, JSON.stringify(data));
  } catch (error) {
    throw new OutboxStorageError('write', FILE, error);
  }
}

/** ack 只需要回传 cycle 相关字段；旧条目没有这些字段时给安全默认值。 */
function cycleMeta(item) {
  return {
    id: String(item && item.id || ''),
    cycleId: String(item && item.cycleId || ''),
    chatKey: String(item && item.chatKey || ''),
    bubbleIndex: Number.isInteger(item && item.bubbleIndex) ? item.bubbleIndex : -1,
  };
}

const waiters = new Set();

function notifyWaiters() {
  if (!waiters.size) return;
  const pending = [...waiters];
  waiters.clear();
  for (const w of pending) {
    clearTimeout(w.timer);
    try {
      w.resolve(take(w.limit, w.platform));
    } catch (error) {
      w.reject(error);
    }
  }
}

function appendDead(data, items, reason) {
  const deadAt = Date.now();
  const entries = items.map((item) => ({ ...item, deadAt, deadReason: reason }));
  data.dead = data.dead.concat(entries).slice(-MAX_DEAD);
}

function createItem({
  platform = 'wechat', chatId, chatType = 'group', kind = 'text', text = '', file = '', meta = {},
  cycleId = '', cycleVersion = 0, chatKey = '', bubbleIndex = -1, replyTo = '',
}) {
  return {
    id: 'o_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
    platform: String(platform || 'wechat'), chatId: String(chatId || ''), chatType, kind, text: String(text || ''),
    file: String(file || ''), meta, createdAt: Date.now(), status: 'pending', attempts: 0,
    replyTo: String(replyTo || ''),
    cycleId: String(cycleId || ''),
    cycleVersion: Number.isFinite(Number(cycleVersion)) ? Number(cycleVersion) : 0,
    chatKey: String(chatKey || ''),
    bubbleIndex: Number.isInteger(bubbleIndex) ? bubbleIndex : -1,
  };
}

export function enqueueMany(messages) {
  if (!messages.length) return [];
  const items = messages.map(createItem);
  const data = load();
  if (data.items.length + items.length > MAX_ITEMS) {
    const cause = Object.assign(new Error('outbox capacity reached'), { code: 'OUTBOX_FULL' });
    throw new OutboxStorageError('enqueue', FILE, cause);
  }
  data.items = data.items.concat(items);
  save(data);
  notifyWaiters();
  return items.map((item) => item.id);
}

export function enqueue(message = {}) {
  return enqueueMany([message])[0];
}

export function take(limit = 10, platform = 'wechat') {
  const d = load();
  const now = Date.now();
  const out = [];
  for (const it of d.items) {
    if (out.length >= limit) break;
    if (String(it.platform || 'wechat') !== String(platform || 'wechat')) continue;
    if (it.status === 'pending' || (it.status === 'sending' && now - Number(it.takenAt || 0) > 60000)) {
      it.status = 'sending';
      it.takenAt = now;
      it.attempts = Number(it.attempts || 0) + 1;
      out.push({ ...it });
    }
  }
  if (out.length) save(d);
  return out;
}

export function takeOrWait(limit = 10, platform = 'wechat', waitMs = 0) {
  const items = take(limit, platform);
  if (items.length) return Promise.resolve(items);
  if (!(Number(waitMs) > 0)) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const waiter = { limit, platform, resolve, reject, timer: null };
    waiter.timer = setTimeout(() => {
      waiters.delete(waiter);
      resolve([]);
    }, Math.min(30000, Number(waitMs)));
    waiters.add(waiter);
  });
}

/**
 * 取消某个 cycle 尚未发送的气泡。
 * 只删 status=pending：sending 已经交给 bridge 手里，sent 已被 ack 删除；
 * chatKey / cycleId 为空时一律不匹配，避免误删旧版没有 cycle 字段的条目。
 */
export function cancelUnsent(chatKey, cycleId) {
  const key = String(chatKey ?? '');
  const cid = String(cycleId ?? '');
  if (!key || !cid) return { canceled: 0 };

  const d = load();
  const before = d.items.length;
  d.items = d.items.filter((it) => {
    if (it.status !== 'pending') return true;
    return !(String(it.chatKey || '') === key && String(it.cycleId || '') === cid);
  });
  const canceled = before - d.items.length;
  if (canceled) save(d);
  return { canceled };
}

export function ack(ids, ok = true) {
  const list = Array.isArray(ids) ? ids : [ids];
  const set = new Set(list
    .filter((id) => id !== undefined && id !== null && String(id) !== '')
    .map(String));
  const d = load();
  const before = d.items.length;
  const dead = [];
  const acked = [];
  const failed = [];
  d.items = d.items.filter((it) => {
    if (!set.has(String(it.id))) return true;
    if (ok) {
      // 只有 ok=true 的 ack 才算 delivered；同一条目可能属于旧 cycle，
      // 调用方必须再用 deliveredIdsForCycle 按当前 cycleId/chatKey 过滤。
      acked.push(cycleMeta(it));
      return false;
    }
    const attempts = Number(it.attempts || 0);
    failed.push({ ...cycleMeta(it), attempts, dead: attempts >= 3 });
    if (attempts >= 3) {
      dead.push({ ...it, deadReason: 'max_retries' });
      return false;
    }
    it.status = 'pending';
    return true;
  });
  const removed = before - d.items.length;
  if (dead.length) appendDead(d, dead, 'max_retries');
  if (removed || failed.length) save(d);
  return { removed, acked, failed };
}

/**
 * 从 ack 的详细结果里挑出属于「当前 cycle」的气泡 id。
 * 旧 bridge 可能延迟 ack 旧 cycle 的气泡；如果直接把这些 id 交给
 * coordinator.ackBubbles，会把新 cycle 误判为已送达，所以必须精确匹配
 * cycleId + chatKey，缺一不可。
 */
export function deliveredIdsForCycle(acked, { cycleId = '', chatKey = '' } = {}) {
  const cid = String(cycleId ?? '');
  const key = String(chatKey ?? '');
  if (!cid || !key || !Array.isArray(acked)) return [];
  return acked
    .filter((item) => item
      && String(item.cycleId || '') === cid
      && String(item.chatKey || '') === key)
    .map((item) => String(item.id || ''))
    .filter(Boolean);
}


/**
 * 桥接重启时调用，处理「取走了但没确认」的条目：
 * - 取出不到 15 秒的：多半还没发出去，放回 pending 重发（否则消息直接丢）；
 * - 更早的：大概率已发出，移入失败箱，避免整段重复。
 */
export function resetSending(platform = 'wechat') {
  const d = load();
  const now = Date.now();
  let revived = 0;
  let dropped = 0;
  const dead = [];
  d.items = d.items.filter((it) => {
    if (it.status !== 'sending' || String(it.platform || 'wechat') !== platform) return true;
    const age = now - Number(it.takenAt || 0);
    if (age < 15000) {
      it.status = 'pending';
      it.attempts = Number(it.attempts || 0);
      revived += 1;
      return true;
    }
    dead.push({ ...it, deadReason: 'stale_sending_on_reset' });
    dropped += 1;
    return false;
  });
  if (dead.length) appendDead(d, dead, 'stale_sending_on_reset');
  if (revived || dropped) save(d);
  return { revived, dropped, failed: dead.map((item) => ({ ...cycleMeta(item), dead: true })) };
}

export function deadItems(limit = 50) {
  return load().dead.slice(-Math.max(1, Number(limit) || 50)).reverse();
}

export function stats() {
  const d = load();
  return {
    total: d.items.length,
    pending: d.items.filter((x) => x.status === 'pending').length,
    sending: d.items.filter((x) => x.status === 'sending').length,
    dead: d.dead.length,
  };
}
