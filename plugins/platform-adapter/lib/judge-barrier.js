/**
 * JudgeBarrier：群聊 judge 的 per-chat 顺序屏障，平台无关的纯内存结构。
 *
 * 契约：
 * - adapter 在 await `judgeGroupReply` 之前 `markPending(key, seq)`，在 judge
 *   返回后 `resolve(key, seq, admitted)`；key 由 adapter 用 platform + chatId 组成，
 *   本模块不关心平台字段；
 * - seq 是该群消息的单调消息序号（number，或纯数字字符串按数值处理），不按
 *   messageId 字典序比较；
 * - `resolve` 先释放自己的 seq，再判断是否还有更早（< 自己）的 seq 仍在 judge；
 *   judge=false 也必须调用 resolve 释放 seq，否则会永久卡住该群后面所有消息，
 *   但 judge=false 自己永远不算 admitted，`canStart` 一定为 false；
 * - `canStart` 只在 admitted=true 且没有更早 pending seq 时为 true；
 *   更新 seq 先返回 true 时不能启动，等更早的 judge 推进后再启动；
 * - `blocked(key)` 返回该群最老的 pending seq（没有则 null），供 adapter 在
 *   决定是否等到 judge 队列推进时快速判断。
 *
 * 只做内存排序，不持久化：adapter 重启时在飞的 judge 请求已经丢失，新进程会
 * 重新 judge 新消息；旧 judge 结果不会写回新进程，因此没有恢复状态的需求。
 */

function toSeq(value, name) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${name}: seq must be a finite number`);
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  throw new TypeError(`${name}: seq must be a finite number or numeric string`);
}

function oldest(pending) {
  let first = null;
  for (const seq of pending) {
    if (first === null || seq < first) first = seq;
  }
  return first;
}

/**
 * @returns {{
 *   markPending(key: string, seq: number|string): void,
 *   resolve(key: string, seq: number|string, admitted: boolean): { canStart: boolean, blockedBy: number|null },
 *   blocked(key: string): number|null,
 * }}
 */
export function createJudgeBarrier() {
  /** @type {Map<string, Set<number>>} */
  const pendingByKey = new Map();

  function markPending(key, seq) {
    const k = String(key ?? '');
    const s = toSeq(seq, 'markPending');
    let pending = pendingByKey.get(k);
    if (!pending) {
      pending = new Set();
      pendingByKey.set(k, pending);
    }
    // 同一条消息重复 mark（例如 bridge 重投）只算一个 pending。
    pending.add(s);
  }

  function resolve(key, seq, admitted) {
    const k = String(key ?? '');
    const s = toSeq(seq, 'resolve');
    const pending = pendingByKey.get(k);
    let blockedBy = null;

    if (pending) {
      pending.delete(s);
      // 只看严格更早的 seq：更晚的消息还在 judge，不应该阻止这条先启动；
      // 它稍后 admitted 时按正常的新消息语义让当前 cycle 过期。
      for (const candidate of pending) {
        if (candidate < s && (blockedBy === null || candidate < blockedBy)) blockedBy = candidate;
      }
      if (pending.size === 0) pendingByKey.delete(k);
    }

    return {
      // judge=false 只释放 seq，不进 inbox，也绝不能启动 cycle。
      canStart: Boolean(admitted) && blockedBy === null,
      blockedBy,
    };
  }

  function blocked(key) {
    const pending = pendingByKey.get(String(key ?? ''));
    if (!pending || pending.size === 0) return null;
    return oldest(pending);
  }

  return { markPending, resolve, blocked };
}
