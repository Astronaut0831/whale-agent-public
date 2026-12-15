/**
 * CycleCoordinator：平台无关的聊天 cycle 纯状态机。
 *
 * 契约：
 * - 只有 admitted 消息会让 version++；judge=false / 重复消息不得进入本模块；
 * - 同一 key 同时最多一份 generation：generating / publishing 期间 start 返回 null；
 * - start 把当前 pending snapshot 交给这一轮生成，并记录 startedVersion；
 * - complete 以 (cycleId, startedVersion) 判定输出是否过期：
 *     过期 → 整份丢弃，snapshot 保留（含生成期间新到的消息），回到 collecting；
 *     未过期 → publish，snapshot 保留到气泡全部 ack，供引用 anchor 和重答使用；
 * - 发布后新 admitted 消息到达：
 *     一个气泡都没发出 → 旧消息 + 新消息一起重答；
 *     已有气泡发出     → 旧消息视为 answered，snapshot 只保留新消息，避免重答已发内容；
 * - deliveredBubbleIds 从 store load 后统一转成 Set；所有写操作都是
 *   load → mutate → save，不缓存 cycle 对象，避免旧快照覆盖期间写入的 ack；
 * - 本模块不建 timer、不碰 outbox。settleMs / maxCollectMs 只用于在 status 里
 *   给出 adapter 应当计时的 settleAt / collectDeadline，计时器归 adapter 所有。
 */

const DEFAULT_PLATFORM = 'wechat';
const DEFAULT_SETTLE_MS = 300;
const DEFAULT_MAX_COLLECT_MS = 2000;

const STATUS_IDLE = 'idle';
const STATUS_COLLECTING = 'collecting';
const STATUS_GENERATING = 'generating';
const STATUS_PUBLISHING = 'publishing';
const STATUSES = new Set([STATUS_IDLE, STATUS_COLLECTING, STATUS_GENERATING, STATUS_PUBLISHING]);
const IN_FLIGHT = new Set([STATUS_GENERATING, STATUS_PUBLISHING]);

/** 私聊 / 群聊统一 key：platform + chatId（一群一 cycle，不按 sender 拆分）。 */
export function cycleKey(envelope = {}) {
  const e = envelope && typeof envelope === 'object' ? envelope : {};
  const platform = String(e.platform || DEFAULT_PLATFORM).toLowerCase() || DEFAULT_PLATFORM;
  return `${platform}:${String(e.chatId ?? '')}`;
}

function toMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toTimestamp(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function normalizeIds(value) {
  if (value instanceof Set) return [...value].filter((id) => id !== undefined && id !== null && String(id) !== '').map(String);
  if (Array.isArray(value)) return value.filter((id) => id !== undefined && id !== null && String(id) !== '').map(String);
  if (value === undefined || value === null || value === '') return [];
  return [String(value)];
}

function cloneEnvelope(envelope) {
  const e = envelope && typeof envelope === 'object' ? envelope : {};
  return {
    ...e,
    images: Array.isArray(e.images) ? e.images.map((img) => (img && typeof img === 'object' ? { ...img } : img)) : [],
  };
}

function cloneBubble(bubble, bubbleIndex) {
  if (bubble && typeof bubble === 'object') {
    return {
      ...bubble,
      bubbleIndex: Number.isInteger(bubble.bubbleIndex) ? bubble.bubbleIndex : bubbleIndex,
    };
  }
  // 单测允许 bubbles: ['b1', 'b2']；真实 adapter 会传对象，ack 仍按 outbox id 统计。
  return { id: String(bubble ?? ''), text: String(bubble ?? ''), bubbleIndex };
}

function normalizeBubbles(output) {
  const raw = Array.isArray(output)
    ? output
    : (output && Array.isArray(output.bubbles) ? output.bubbles : []);
  return raw.map((bubble, index) => cloneBubble(bubble, index));
}

/**
 * 把 store 里的 JSON 形状补全成内存形状。
 * 关键：deliveredBubbleIds 落盘是数组，读回必须转 Set；这里绝不直接改 store 返回的对象引用。
 */
function hydrate(cycle, key) {
  if (!cycle || typeof cycle !== 'object' || Array.isArray(cycle)) return null;
  const c = { ...cycle };
  c.key = String(key ?? c.key ?? '');
  if (!c.key) return null;

  const version = Number(c.version);
  c.version = Number.isFinite(version) && version >= 0 ? Math.floor(version) : 0;

  c.platform = String(c.platform || '');
  c.chatId = String(c.chatId || '');
  if (!c.platform) {
    const split = c.key.indexOf(':');
    if (split > 0) {
      c.platform = c.key.slice(0, split);
      if (!c.chatId) c.chatId = c.key.slice(split + 1);
    }
  }
  c.chatType = c.chatType === 'group' ? 'group' : 'private';
  c.cycleId = String(c.cycleId || '');
  c.status = STATUSES.has(c.status) ? c.status : STATUS_IDLE;
  c.snapshot = Array.isArray(c.snapshot) ? c.snapshot.map(cloneEnvelope) : [];
  c.anchorMessageId = String(c.anchorMessageId || '');
  c.bubbles = Array.isArray(c.bubbles) ? c.bubbles.map(cloneBubble) : [];
  c.deliveredBubbleIds = new Set(normalizeIds(c.deliveredBubbleIds));
  c.undeliveredBubbleIds = new Set(normalizeIds(c.undeliveredBubbleIds).filter((id) => !c.deliveredBubbleIds.has(id)));
  c.createdAt = toTimestamp(c.createdAt);
  c.startedAt = toTimestamp(c.startedAt);
  c.startedVersion = Number.isFinite(Number(c.startedVersion)) ? Number(c.startedVersion) : c.version;
  c.collectStartedAt = toTimestamp(c.collectStartedAt);
  c.lastIngestAt = toTimestamp(c.lastIngestAt);
  c.updatedAt = toTimestamp(c.updatedAt);
  c.publishedAt = toTimestamp(c.publishedAt);
  c.invalidated = Boolean(c.invalidated);
  c.invalidatedAt = toTimestamp(c.invalidatedAt);
  c.invalidatedBy = String(c.invalidatedBy || '');
  return c;
}

function idleView(key) {
  return {
    exists: false,
    key: String(key ?? ''),
    platform: '',
    chatId: '',
    chatType: 'private',
    version: 0,
    cycleId: '',
    status: STATUS_IDLE,
    snapshot: [],
    anchorMessageId: '',
    bubbles: [],
    deliveredBubbleIds: new Set(),
    undeliveredBubbleIds: new Set(),
    deliveredCount: 0,
    totalBubbles: 0,
    remainingBubbles: 0,
    startedVersion: 0,
    collectStartedAt: 0,
    lastIngestAt: 0,
    settleAt: 0,
    collectDeadline: 0,
    createdAt: 0,
    startedAt: 0,
    publishedAt: 0,
    invalidated: false,
  };
}

function statusView(cycle, key, timing) {
  if (!cycle) return idleView(key);
  const deliveredBubbleIds = new Set(cycle.deliveredBubbleIds);
  const undeliveredBubbleIds = new Set(cycle.undeliveredBubbleIds);
  const bubbles = cycle.bubbles.map((bubble) => ({ ...bubble }));
  const deliveredCount = deliveredBubbleIds.size;
  const totalBubbles = bubbles.length;
  const remainingBubbles = Math.max(0, totalBubbles - deliveredCount - undeliveredBubbleIds.size);
  const collectStartedAt = toTimestamp(cycle.collectStartedAt);
  const lastIngestAt = toTimestamp(cycle.lastIngestAt);
  const collectDeadline = collectStartedAt ? collectStartedAt + timing.maxCollectMs : 0;
  const settleAt = collectStartedAt ? Math.min(lastIngestAt + timing.settleMs, collectDeadline) : 0;

  return {
    ...cycle,
    exists: true,
    key: cycle.key,
    snapshot: cycle.snapshot.map(cloneEnvelope),
    bubbles,
    deliveredBubbleIds,
    undeliveredBubbleIds,
    deliveredCount,
    totalBubbles,
    remainingBubbles,
    collectStartedAt,
    lastIngestAt,
    settleAt,
    collectDeadline,
  };
}

/**
 * @param {{
 *   store: { load(key): object|null, save(cycle): any, list?(): object[], remove?(key): any },
 *   settleMs?: number,
 *   maxCollectMs?: number,
 *   now?: () => number,
 * }} options
 * @returns {{
 *   settleMs: number,
 *   maxCollectMs: number,
 *   ingest(envelope, { admitted?: boolean }?): { key: string, version: number, shouldArmTimer: boolean },
 *   start(key, { canStart?: boolean }?): object|null,
 *   complete(key, cycleId, output): { action: 'publish'|'discard', cycle: object },
 *   ackBubbles(key, ids): { delivered: number, remaining: number },
 *   interrupt(key, envelope): { version: number, action: 'discard'|'keep' },
 *   status(key): object,
 * }}
 */
export function createCycleCoordinator({
  store,
  settleMs = DEFAULT_SETTLE_MS,
  maxCollectMs = DEFAULT_MAX_COLLECT_MS,
  now = Date.now,
} = {}) {
  if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') {
    throw new TypeError('createCycleCoordinator: store with load/save is required');
  }

  const settleMsValue = toMs(settleMs, DEFAULT_SETTLE_MS);
  const maxCollectMsValue = toMs(maxCollectMs, DEFAULT_MAX_COLLECT_MS);
  const clock = typeof now === 'function' ? now : Date.now;
  const timing = { settleMs: settleMsValue, maxCollectMs: maxCollectMsValue };
  let sequence = 0;

  function read(key) {
    return hydrate(store.load(String(key ?? '')), String(key ?? ''));
  }

  function save(cycle) {
    store.save(cycle);
    return cycle;
  }

  function nextCycleId() {
    sequence += 1;
    return `c_${clock().toString(36)}_${sequence.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function ingest(envelope, { admitted = true } = {}) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw new TypeError('ingest: envelope object is required');
    }
    const key = cycleKey(envelope);
    const existing = read(key);

    // judge=false：只进群上下文，不进 coordinator，不 version++，也不创建 cycle。
    if (!admitted) {
      return { key, version: existing ? existing.version : 0, shouldArmTimer: false };
    }

    const at = clock();
    let cycle = existing;
    if (!cycle) {
      cycle = hydrate({
        key,
        platform: String(envelope.platform || DEFAULT_PLATFORM).toLowerCase() || DEFAULT_PLATFORM,
        chatId: String(envelope.chatId ?? ''),
        chatType: envelope.chatType === 'group' ? 'group' : 'private',
        version: 0,
        cycleId: '',
        status: STATUS_COLLECTING,
        snapshot: [],
        anchorMessageId: '',
        bubbles: [],
        deliveredBubbleIds: [],
        undeliveredBubbleIds: [],
        createdAt: at,
        startedAt: 0,
        startedVersion: 0,
        collectStartedAt: at,
        lastIngestAt: at,
        updatedAt: at,
        invalidated: false,
      }, key);
    }

    const wasEmpty = cycle.snapshot.length === 0;
    const item = cloneEnvelope(envelope);

    cycle.version += 1;
    cycle.snapshot.push(item);
    const messageId = String(envelope.messageId ?? '');
    if (messageId) cycle.anchorMessageId = messageId;
    cycle.lastIngestAt = at;
    cycle.updatedAt = at;

    if (cycle.status === STATUS_GENERATING) {
      // 生成中：保留本轮 snapshot（含新消息），等 complete 用 version 判断整份丢弃。
    } else if (cycle.status === STATUS_PUBLISHING) {
      // 发布中收到新消息：旧输出立即作废。
      // 已有气泡发出 → 旧消息算 answered，只留新消息；一个都没发出 → 旧 + 新一起重答。
      if (cycle.deliveredBubbleIds.size > 0) cycle.snapshot = [item];
      cycle.status = STATUS_COLLECTING;
      cycle.collectStartedAt = at;
    } else {
      if (wasEmpty || !cycle.collectStartedAt) cycle.collectStartedAt = at;
      cycle.status = STATUS_COLLECTING;
    }

    save(cycle);
    return {
      key,
      version: cycle.version,
      shouldArmTimer: cycle.status === STATUS_COLLECTING,
    };
  }

  function start(key, { canStart = true } = {}) {
    const k = String(key ?? '');
    const cycle = read(k);
    if (!cycle) return null;
    if (!canStart) return null;
    // 同一 key 只允许一份 generation / publishing；publishing 结束（全部 ack）后才释放。
    if (IN_FLIGHT.has(cycle.status)) return null;
    if (!cycle.snapshot.length) return null;

    // 上一轮（可能部分送达）的 bubbles / deliveredBubbleIds 在这里清空；
    // Task 9 的控制标记需要它们时，必须在 start 之前从 status(key) 读取。
    const at = clock();
    cycle.status = STATUS_GENERATING;
    cycle.cycleId = nextCycleId();
    cycle.startedAt = at;
    cycle.startedVersion = cycle.version;
    cycle.bubbles = [];
    cycle.deliveredBubbleIds = new Set();
    cycle.undeliveredBubbleIds = new Set();
    cycle.invalidated = false;
    cycle.invalidatedAt = 0;
    cycle.invalidatedBy = '';
    cycle.collectStartedAt = 0;
    cycle.updatedAt = at;
    save(cycle);
    return statusView(cycle, k, timing);
  }

  function complete(key, cycleId, output) {
    const k = String(key ?? '');
    const cycle = read(k);
    if (!cycle) return { action: 'discard', cycle: idleView(k) };

    const targetId = String(cycleId ?? '');
    // 迟到的旧 generation、或没有 cycleId 的输出：一律不发布，也不碰当前状态。
    if (!targetId || targetId !== cycle.cycleId) {
      return { action: 'discard', cycle: statusView(cycle, k, timing) };
    }
    // 同一 cycleId 只允许 publish 一次；重复 complete / 已发布的 cycle 只能 discard。
    if (cycle.status !== STATUS_GENERATING) {
      return { action: 'discard', cycle: statusView(cycle, k, timing) };
    }

    const at = clock();
    const versionChanged = Number(cycle.version) !== Number(cycle.startedVersion);
    if (cycle.invalidated || versionChanged) {
      // 输出已过期：整份丢弃；snapshot 已经是 [旧消息..., 生成期间新消息...]，直接重答。
      cycle.status = STATUS_COLLECTING;
      cycle.bubbles = [];
      cycle.deliveredBubbleIds = new Set();
      cycle.undeliveredBubbleIds = new Set();
      cycle.collectStartedAt = cycle.snapshot.length ? at : 0;
      cycle.updatedAt = at;
      save(cycle);
      return { action: 'discard', cycle: statusView(cycle, k, timing) };
    }

    cycle.bubbles = normalizeBubbles(output);
    cycle.deliveredBubbleIds = new Set();
    cycle.undeliveredBubbleIds = new Set();
    cycle.updatedAt = at;
    cycle.publishedAt = at;

    if (cycle.bubbles.length === 0) {
      // 模型选择不回复（例如 [SKIP]）：消息已处理，不能把 snapshot 永远挂住。
      cycle.status = STATUS_IDLE;
      cycle.snapshot = [];
      cycle.collectStartedAt = 0;
    } else {
      // snapshot 保留到全部 ack：adapter 用它找 anchor 原文；部分发送时用它判断旧消息是否 answered。
      cycle.status = STATUS_PUBLISHING;
    }

    save(cycle);
    return { action: 'publish', cycle: statusView(cycle, k, timing) };
  }

  function ackBubbles(key, ids, { delivered = true } = {}) {
    const k = String(key ?? '');
    const cycle = read(k);
    if (!cycle) return { delivered: 0, remaining: 0 };

    const list = normalizeIds(ids);
    if (list.length) {
      // 关键：每次 ack 都重新 load，再在最新对象上 add；绝不拿 start/complete 的旧快照整对象覆盖。
      for (const id of list) {
        if (delivered) {
          cycle.deliveredBubbleIds.add(id);
          cycle.undeliveredBubbleIds.delete(id);
        } else if (!cycle.deliveredBubbleIds.has(id)) {
          cycle.undeliveredBubbleIds.add(id);
        }
      }

      const remaining = Math.max(0, cycle.bubbles.length - cycle.deliveredBubbleIds.size - cycle.undeliveredBubbleIds.size);
      if (cycle.status === STATUS_PUBLISHING && remaining === 0) {
        cycle.status = STATUS_IDLE;
        cycle.snapshot = [];
        cycle.collectStartedAt = 0;
      }
      cycle.updatedAt = clock();
      save(cycle);
    }

    return {
      delivered: cycle.deliveredBubbleIds.size,
      remaining: Math.max(0, cycle.bubbles.length - cycle.deliveredBubbleIds.size - cycle.undeliveredBubbleIds.size),
    };
  }

  /**
   * 外部输入打断（GUI 人工输入 / watcher 发现外部 user/message）。
   * 不增加 chat version（外部输入不是 admitted 聊天消息），只让在飞输出不可发布。
   * 返回 action=discard 表示 adapter 应取消该 cycle 尚未发送的气泡。
   */
  function interrupt(key, envelope = {}) {
    const k = String(key ?? '');
    const cycle = read(k);
    if (!cycle) return { version: 0, action: 'keep' };
    const version = cycle.version;
    const messageId = envelope && envelope.messageId ? String(envelope.messageId) : '';

    if (cycle.status === STATUS_GENERATING) {
      if (!cycle.invalidated) {
        cycle.invalidated = true;
        cycle.invalidatedAt = clock();
        cycle.invalidatedBy = messageId;
        cycle.updatedAt = clock();
        save(cycle);
      }
      // 等原 generation 的 complete 到达时再丢弃并保留 snapshot。
      return { version, action: 'discard' };
    }

    if (cycle.status === STATUS_PUBLISHING) {
      const at = clock();
      cycle.invalidated = true;
      cycle.invalidatedAt = at;
      cycle.invalidatedBy = messageId;
      if (cycle.deliveredBubbleIds.size > 0) {
        // 已有气泡发出：旧内容算 answered；外部输入已经进 session，不需要再排一轮聊天回复。
        cycle.snapshot = [];
        cycle.status = STATUS_IDLE;
        cycle.collectStartedAt = 0;
      } else {
        // 一个都没发出：整批重答。
        cycle.status = STATUS_COLLECTING;
        cycle.collectStartedAt = cycle.snapshot.length ? at : 0;
      }
      cycle.updatedAt = at;
      save(cycle);
      return { version, action: 'discard' };
    }

    return { version, action: 'keep' };
  }

  function status(key) {
    const k = String(key ?? '');
    return statusView(read(k), k, timing);
  }

  return {
    settleMs: settleMsValue,
    maxCollectMs: maxCollectMsValue,
    ingest,
    start,
    complete,
    ackBubbles,
    interrupt,
    status,
  };
}
