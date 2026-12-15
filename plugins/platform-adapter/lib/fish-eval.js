/**
 * fish-eval 存储库：人工评测 case / 待评测队列 / 用户标签。
 *
 * 契约（spec docs/superpowers/specs/2026-11-26-fish-slop-design.md §9.2、§9.7、§9.8）：
 * - cases.jsonl 是不可变 case 定义，只追加；同一个 id 重复 addCase 返回旧定义，不覆盖；
 * - queue.jsonl 是待评测队列快照，每个 caseId 一条最新状态（pending / rated / skipped）；
 * - ratings.jsonl 是追加式用户标签，重复评价保留全部历史，统计只取每个 case 最后一条；
 * - 所有写操作先 mkdir；整文件重写写 .tmp 再 rename，避免半截 JSONL；
 * - 非法 label / aiLike / aiTag / severity / blocking / warmth / split 在落盘前抛错；
 * - split 只允许 dev / holdout / unassigned，缺省 unassigned；
 * - 读取永不因缺失文件失败；损坏行跳过；本模块不联网、不评分、不判断 AI 味。
 */

import fs from 'node:fs';
import path from 'node:path';

const LABELS = new Set(['pass', 'fail', 'borderline']);
const AI_LIKE = new Set(['none', 'light', 'heavy']);
const AI_TAGS = new Set([
  'lexicon',
  'structure',
  'generic',
  'rhythm',
  'assistant',
  'persona',
  'relationship',
  'memory',
]);
const SEVERITIES = new Set(['light', 'heavy']);
const WARMTH = new Set(['preserved', 'reduced', 'unknown']);
const SPLITS = new Set(['dev', 'holdout', 'unassigned']);
const QUEUE_STATUS = Object.freeze({
  pending: 'pending',
  rated: 'rated',
  skipped: 'skipped',
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nowIso() {
  return new Date().toISOString();
}

function readJsonl(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
  const records = [];
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    try {
      const value = JSON.parse(text);
      if (isPlainObject(value)) records.push(value);
    } catch {
      // 单行损坏不应让整个评测库不可读；后续写入会重写该文件。
    }
  }
  return records;
}

/**
 * 追加一行也走临时文件 + rename，避免进程中断留下半截 JSONL。
 * 保留原有字节（包括未知字段/坏行），只在末尾追加，符合 immutable / append-only 契约。
 */
function appendJsonl(file, record) {
  const tmp = file + '.tmp';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let existing = '';
    try {
      existing = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
    const prefix = existing && !existing.endsWith('\n') ? existing + '\n' : existing;
    fs.writeFileSync(tmp, prefix + JSON.stringify(record) + '\n', 'utf8');
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function writeJsonlAtomic(file, records) {
  const tmp = file + '.tmp';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const body = records.length ? records.map((record) => JSON.stringify(record)).join('\n') + '\n' : '';
    fs.writeFileSync(tmp, body, 'utf8');
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function cloneCase(record) {
  return { ...record };
}

function cloneRating(record) {
  return { ...record, aiTags: record.aiTags.map((tag) => ({ ...tag })) };
}

function requireOptionalString(value, field) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new TypeError(`addCase: ${field} must be a string`);
  return value;
}

/**
 * @param {{ dataDir: string }} options
 * @returns {{
 *   addCase(input: object): object,
 *   nextCase(): object|null,
 *   listCases(): object[],
 *   rateCase(input: object): object,
 *   skipCase(caseId: string): boolean,
 *   stats(): { total: number, rated: number, queue: number, byLabel: object },
 *   purge(caseId: string): boolean,
 * }}
 */
export function createFishEval({ dataDir } = {}) {
  if (typeof dataDir !== 'string' || !dataDir.trim()) {
    throw new TypeError('createFishEval: dataDir is required');
  }
  const root = path.resolve(dataDir);
  const casesFile = path.join(root, 'cases.jsonl');
  const queueFile = path.join(root, 'queue.jsonl');
  const ratingsFile = path.join(root, 'ratings.jsonl');

  /** caseId -> case；重复行只取第一条，保持 cases.jsonl 的追加顺序。 */
  function readCases() {
    const byId = new Map();
    for (const record of readJsonl(casesFile)) {
      if (typeof record.id !== 'string' || !record.id.trim()) continue;
      if (!byId.has(record.id)) byId.set(record.id, record);
    }
    return [...byId.values()];
  }

  /** caseId -> 最后一条 rating；ratings.jsonl 只追加，历史不丢。 */
  function readLatestRatings() {
    const byId = new Map();
    for (const record of readJsonl(ratingsFile)) {
      if (typeof record.caseId !== 'string' || !record.caseId.trim()) continue;
      byId.set(record.caseId, record);
    }
    return byId;
  }

  /** caseId -> 最新 queue 状态。 */
  function readQueue() {
    const byId = new Map();
    for (const record of readJsonl(queueFile)) {
      if (typeof record.caseId !== 'string' || !record.caseId.trim()) continue;
      byId.set(record.caseId, record);
    }
    return byId;
  }

  function writeQueueStatus(caseId, status) {
    const queue = readQueue();
    const existing = queue.get(caseId);
    if (existing && existing.status === status) return;
    const at = nowIso();
    queue.set(caseId, {
      caseId,
      status,
      addedAt: existing && existing.addedAt ? existing.addedAt : at,
      updatedAt: at,
    });
    writeJsonlAtomic(queueFile, [...queue.values()]);
  }

  function addCase(input) {
    if (!isPlainObject(input)) throw new TypeError('addCase: case must be an object');
    const id = input.id;
    if (typeof id !== 'string' || !id.trim()) throw new TypeError('addCase: id is required');
    if (typeof input.input !== 'string') throw new TypeError('addCase: input must be a string');
    if (typeof input.response !== 'string') throw new TypeError('addCase: response must be a string');

    const split = input.split === undefined ? 'unassigned' : input.split;
    if (!SPLITS.has(split)) {
      throw new TypeError('addCase: split must be dev, holdout, or unassigned');
    }

    const record = {
      id,
      intent: requireOptionalString(input.intent, 'intent'),
      context: requireOptionalString(input.context, 'context'),
      input: input.input,
      response: input.response,
      source: requireOptionalString(input.source, 'source'),
      split,
      createdAt: nowIso(),
    };

    const existing = readCases().find((item) => item.id === id);
    if (existing) return cloneCase(existing);

    // 先写不可变定义，再入队；即使队列写失败，nextCase 仍会按 case 本身返回。
    appendJsonl(casesFile, record);
    writeQueueStatus(id, QUEUE_STATUS.pending);
    return cloneCase(record);
  }

  function nextCase() {
    const ratings = readLatestRatings();
    const queue = readQueue();
    for (const item of readCases()) {
      if (ratings.has(item.id)) continue;
      const queued = queue.get(item.id);
      if (queued && queued.status === QUEUE_STATUS.skipped) continue;
      return cloneCase(item);
    }
    return null;
  }

  /**
   * 按 cases.jsonl 顺序返回每个 case 的只读快照：
   * status 由最新 rating / queue 推导；仅 rated 带 ratedAt 和深拷贝的 rating。
   */
  function listCases() {
    const ratings = readLatestRatings();
    const queue = readQueue();
    return readCases().map((item) => {
      const listed = cloneCase(item);
      const rating = ratings.get(item.id);
      if (rating) {
        listed.status = QUEUE_STATUS.rated;
        listed.ratedAt = rating.ratedAt;
        listed.rating = cloneRating(rating);
        return listed;
      }
      const queued = queue.get(item.id);
      listed.status = queued && queued.status === QUEUE_STATUS.skipped
        ? QUEUE_STATUS.skipped
        : QUEUE_STATUS.pending;
      return listed;
    });
  }

  function rateCase(input) {
    if (!isPlainObject(input)) throw new TypeError('rateCase: rating must be an object');
    const caseId = input.caseId;
    if (typeof caseId !== 'string' || !caseId.trim()) {
      throw new TypeError('rateCase: caseId is required');
    }
    if (!readCases().some((item) => item.id === caseId)) {
      throw new Error(`rateCase: unknown case ${caseId}`);
    }

    const label = input.label;
    if (!LABELS.has(label)) {
      throw new TypeError('rateCase: label must be pass, fail, or borderline');
    }
    const aiLike = input.aiLike === undefined ? 'none' : input.aiLike;
    if (!AI_LIKE.has(aiLike)) {
      throw new TypeError('rateCase: aiLike must be none, light, or heavy');
    }
    const aiTags = input.aiTags === undefined ? [] : input.aiTags;
    if (!Array.isArray(aiTags)) throw new TypeError('rateCase: aiTags must be an array');
    const normalizedTags = aiTags.map((tag, index) => {
      if (!isPlainObject(tag)) {
        throw new TypeError(`rateCase: aiTags[${index}] must be an object`);
      }
      if (!AI_TAGS.has(tag.tag)) {
        throw new TypeError(`rateCase: aiTags[${index}].tag is not a known tag`);
      }
      if (!SEVERITIES.has(tag.severity)) {
        throw new TypeError(`rateCase: aiTags[${index}].severity must be light or heavy`);
      }
      return { tag: tag.tag, severity: tag.severity };
    });
    const blocking = input.blocking === undefined ? false : input.blocking;
    if (typeof blocking !== 'boolean') throw new TypeError('rateCase: blocking must be a boolean');
    const warmth = input.warmth === undefined ? 'unknown' : input.warmth;
    if (!WARMTH.has(warmth)) {
      throw new TypeError('rateCase: warmth must be preserved, reduced, or unknown');
    }
    const reason = input.reason === undefined ? '' : input.reason;
    if (typeof reason !== 'string') throw new TypeError('rateCase: reason must be a string');

    // 全部校验通过后才允许写盘。
    const rating = {
      caseId,
      label,
      aiLike,
      aiTags: normalizedTags,
      blocking,
      warmth,
      reason,
      ratedAt: nowIso(),
    };
    appendJsonl(ratingsFile, rating);
    writeQueueStatus(caseId, QUEUE_STATUS.rated);
    return cloneRating(rating);
  }

  function skipCase(caseId) {
    if (typeof caseId !== 'string' || !caseId.trim()) return false;
    if (!readCases().some((item) => item.id === caseId)) return false;
    // 已评测的 case 不再被 skip 覆盖；skip 只影响尚未评价的 case。
    if (readLatestRatings().has(caseId)) return false;
    writeQueueStatus(caseId, QUEUE_STATUS.skipped);
    return true;
  }

  function stats() {
    const ratings = readLatestRatings();
    const queue = readQueue();
    const byLabel = { pass: 0, fail: 0, borderline: 0 };
    let rated = 0;
    let pending = 0;
    let total = 0;
    for (const item of readCases()) {
      total += 1;
      const rating = ratings.get(item.id);
      if (rating) {
        rated += 1;
        if (LABELS.has(rating.label)) byLabel[rating.label] += 1;
        continue;
      }
      const queued = queue.get(item.id);
      if (queued && queued.status === QUEUE_STATUS.skipped) continue;
      pending += 1;
    }
    return { total, rated, queue: pending, byLabel };
  }

  function purge(caseId) {
    if (typeof caseId !== 'string' || !caseId.trim()) return false;
    const cases = readCases();
    const queue = readQueue();
    const ratings = readJsonl(ratingsFile);
    const hasCase = cases.some((item) => item.id === caseId);
    const hasQueue = queue.has(caseId);
    const hasRating = ratings.some((item) => item.caseId === caseId);
    if (!hasCase && !hasQueue && !hasRating) return false;

    if (hasCase) {
      writeJsonlAtomic(casesFile, cases.filter((item) => item.id !== caseId));
    }
    if (hasQueue) {
      queue.delete(caseId);
      writeJsonlAtomic(queueFile, [...queue.values()]);
    }
    if (hasRating) {
      writeJsonlAtomic(ratingsFile, ratings.filter((item) => item.caseId !== caseId));
    }
    return true;
  }

  return { addCase, nextCase, listCases, rateCase, skipCase, stats, purge };
}
