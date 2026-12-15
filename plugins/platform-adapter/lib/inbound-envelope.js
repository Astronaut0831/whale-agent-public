/**
 * 平台无关的入站消息归一化 + 持久去重（cycle coordinator 的 L1 入口）。
 *
 * 契约：
 * - adapter 只依赖 InboundEnvelope，不直接读微信/QQ 原始字段；
 * - 去重 key = platform + chatId + messageId，必须早于 judge / admission / version++；
 * - 落盘格式与 inbound-seen 对齐：{ items: { key: receivedAt } }，tmp + rename 原子写；
 * - 没有 messageId 的消息无法可靠去重，直接放行（重复也比丢消息安全）。
 */

import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_PLATFORM = 'wechat';
const MAX_KEYS = 5000;

function pick(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  }
  return undefined;
}

function normalizeChatType(raw, hasGroupId) {
  const t = String(pick(raw, ['chat_type', 'chatType', 'conversation_type']) ?? '').toLowerCase();
  if (t === 'group' || t === 'groupchat' || t === '群') return 'group';
  if (t === 'private' || t === 'friend' || t === '私聊' || t === '好友') return 'private';
  if (hasGroupId || raw.is_group || raw.isGroup) return 'group';
  return 'private';
}

function normalizeImages(raw) {
  const images = [];
  if (Array.isArray(raw.images)) {
    for (const item of raw.images) {
      if (item === undefined || item === null) continue;
      images.push(typeof item === 'object' ? { ...item } : { url: String(item) });
    }
  }
  const b64 = pick(raw, ['image', 'image_base64', 'imageBase64']);
  if (b64) {
    images.push({ b64: String(b64), mime: String(pick(raw, ['mime', 'image_mime']) ?? 'image/jpeg') });
  }
  return images;
}

function normalizeTs(raw) {
  const value = Number(pick(raw, ['ts', 'timestamp', 'create_time', 'createTime', 'time']) ?? Date.now());
  if (!Number.isFinite(value)) return Date.now();
  // 秒级时间戳统一成毫秒，和现有 normalize 行为一致。
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
}

/**
 * 把平台 payload 压成 InboundEnvelope。
 * platform 由调用方显式传入，避免同一 payload 被误判成别的平台。
 */
export function normalizeInbound(payload = {}, platform = DEFAULT_PLATFORM) {
  const raw = payload && typeof payload === 'object' ? payload : {};
  const plat = String(platform || DEFAULT_PLATFORM).toLowerCase() || DEFAULT_PLATFORM;

  const groupId = pick(raw, ['group_id', 'groupId']);
  const chatType = normalizeChatType(raw, groupId !== undefined);
  const chatId = String(pick(raw, [
    'chat_id', 'chatId', 'room_id', 'roomId', 'conversation_id', 'conversationId', 'group_id', 'groupId',
  ]) ?? '');

  const senderId = String(pick(raw, ['sender_id', 'senderId', 'user_id', 'userId', 'from', 'wxid']) ?? 'unknown');
  const senderName = String(pick(raw, ['sender_name', 'senderName', 'nickname', 'name', 'card']) ?? '');
  const messageId = String(pick(raw, ['msg_id', 'msgId', 'message_id', 'messageId', 'id']) ?? '');
  const text = String(pick(raw, ['text', 'content', 'message', 'msg']) ?? '').trim();
  const ts = normalizeTs(raw);

  return {
    platform: plat,
    chatId,
    chatType,
    senderId,
    senderName,
    messageId,
    text,
    ts,
    images: normalizeImages(raw),
    atMe: Boolean(raw.at_me ?? raw.atMe ?? raw.is_at ?? raw.isAt ?? false),
    replyToBot: Boolean(raw.reply_to_bot ?? raw.replyToBot ?? raw.reply_to ?? raw.replyTo ?? false),
    raw,
  };
}

/** 去重身份：platform:chatId:messageId。 */
export function inboundKey(envelope = {}) {
  const e = envelope && typeof envelope === 'object' ? envelope : {};
  const platform = String(e.platform || DEFAULT_PLATFORM).toLowerCase() || DEFAULT_PLATFORM;
  return [platform, String(e.chatId ?? ''), String(e.messageId ?? '')].join(':');
}

/**
 * 持久去重表。
 * @param {{ file?: string, max?: number }} [options]
 * @returns {{ accept(envelope): boolean, size: number }}
 */
export function createInboundDedupe({ file = '', max = MAX_KEYS } = {}) {
  const filePath = String(file || '');
  const cap = Math.max(1, Number(max) || MAX_KEYS);
  const seen = new Map();

  function trim() {
    if (seen.size <= cap) return;
    const order = [...seen.entries()].sort((a, b) => a[1] - b[1]);
    for (const [key] of order.slice(0, seen.size - cap)) seen.delete(key);
  }

  function load() {
    if (!filePath) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) || {};
      const items = parsed.items && typeof parsed.items === 'object' ? parsed.items : parsed;
      for (const [key, ts] of Object.entries(items || {})) {
        const at = Number(ts);
        if (key && Number.isFinite(at)) seen.set(String(key), at);
      }
    } catch { /* first run / corrupt file -> empty */ }
    trim();
  }

  function save() {
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = filePath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ items: Object.fromEntries(seen) }), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch { /* 去重失败不能阻塞 adapter */ }
  }

  load();

  return {
    accept(envelope) {
      const env = envelope && typeof envelope === 'object' ? envelope : {};
      if (!String(env.messageId ?? '')) return true; // 无 id 不去重，避免吞掉连续消息
      const key = inboundKey(env);
      if (seen.has(key)) return false;
      seen.set(key, Date.now());
      trim();
      save();
      return true;
    },
    /**
     * 释放一条幂等键：GUI broker / offline 这类 transient failure 发生在回复发布前时，
     * bridge 重投必须能再次处理，不能被永久当成 duplicate（S7.6）。
     * 返回是否真的存在该键。
     */
    release(envelopeOrKey) {
      const key = String(envelopeOrKey ?? '');
      if (!key) return false;
      // 允许传 envelope 或已经算好的 inboundKey，两种都常用。
      const candidates = [key];
      if (envelopeOrKey && typeof envelopeOrKey === 'object') candidates.unshift(inboundKey(envelopeOrKey));
      for (const candidate of candidates) {
        if (seen.delete(candidate)) {
          save();
          return true;
        }
      }
      return false;
    },
    get size() { return seen.size; },
  };
}
