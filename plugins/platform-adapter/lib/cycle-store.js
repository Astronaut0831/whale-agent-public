/**
 * Cycle 状态持久化（cycle coordinator 的唯一写者）。
 *
 * 契约：
 * - 落盘形状固定为 { cycles: { [key]: cycle } }，key 由 coordinator 提供；
 * - save 走 mkdir + 写 .tmp + rename，和 outbox 一致，避免留下半截 JSON；
 * - load/list/remove 每次读盘：文件缺失、损坏、形状不对一律当空 store，读永不抛出；
 * - 写失败不阻塞 adapter（与 outbox 一致），下一次 save 会整体重写；
 * - deliveredBubbleIds 设计上是 Set，JSON 落盘统一成数组，load 返回数组。
 */

import fs from 'node:fs';
import path from 'node:path';

function emptyStore() {
  return { cycles: {} };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Set 不能进 JSON；只转换设计里声明为 Set 的字段，其余字段原样保留。 */
function toPersisted(cycle) {
  const out = { ...cycle };
  if (out.deliveredBubbleIds instanceof Set) out.deliveredBubbleIds = [...out.deliveredBubbleIds];
  if (out.undeliveredBubbleIds instanceof Set) out.undeliveredBubbleIds = [...out.undeliveredBubbleIds];
  return out;
}

/**
 * @param {{ file: string }} options
 * @returns {{ load(key): object|null, save(cycle): string, list(): object[], remove(key): boolean }}
 */
export function createCycleStore({ file } = {}) {
  const filePath = String(file || '');
  if (!filePath) throw new TypeError('createCycleStore: file is required');

  function readAll() {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!isPlainObject(parsed) || !isPlainObject(parsed.cycles)) return emptyStore();
      const cycles = {};
      for (const [key, value] of Object.entries(parsed.cycles)) {
        if (key && isPlainObject(value)) cycles[key] = value;
      }
      return { cycles };
    } catch {
      return emptyStore(); // 首次运行 / 文件损坏 / 读不到 -> 空 store
    }
  }

  function writeAll(data) {
    const tmp = filePath + '.tmp';
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch {
      // 磁盘暂时不可用时保住 adapter，并清掉可能残留的半截临时文件。
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  }

  return {
    load(key) {
      const k = String(key ?? '');
      if (!k) return null;
      const cycle = readAll().cycles[k];
      return cycle || null;
    },

    save(cycle) {
      if (!isPlainObject(cycle)) throw new TypeError('cycle must be an object');
      const key = String(cycle.key ?? '');
      if (!key) throw new TypeError('cycle.key is required');
      const data = readAll();
      data.cycles[key] = toPersisted(cycle);
      writeAll(data);
      return key;
    },

    list() {
      return Object.values(readAll().cycles);
    },

    remove(key) {
      const k = String(key ?? '');
      if (!k) return false;
      const data = readAll();
      if (!Object.prototype.hasOwnProperty.call(data.cycles, k)) return false;
      delete data.cycles[k];
      writeAll(data);
      return true;
    },
  };
}
