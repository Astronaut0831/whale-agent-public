import { createJudgeQueue } from './judge-queue.js';
import { createJudgeBarrier } from './judge-barrier.js';
import { cycleKey } from './cycle-coordinator.js';

/**
 * 群聊 judge admission：持久去重 → per-key 数字 seq → judge 队列 → barrier。
 *
 * 顺序是正确性的一部分：
 * - dedupe.accept 必须早于 judge：重复投递不付 judge 成本，也不会 version++；
 * - seq 在最早入站处（这里，await judge 之前）分配；per-key 单调递增，且不是平台 messageId；
 * - markPending 在 await judge 之前；finally 兜底 resolve，judge 超时/抛错也不会把该群
 *   的 barrier 永久卡住；
 * - judge=false 只释放 seq，不 admitted；admitted 只由 judge.reply && gate.canStart 决定；
 * - 同一群 judge 通过 createJudgeQueue 串行；admitted 后的 session/ingest 提交
 *   由 onAdmitted 在同一个 queue 任务内执行，避免 G2 先 ingest、迟到的 G1 反超版本。
 */
export function createGroupJudgeAdmission({
  dedupe,
  queue = createJudgeQueue(),
  barrier = createJudgeBarrier(),
  keyOf = cycleKey,
} = {}) {
  if (!dedupe || typeof dedupe.accept !== 'function') {
    throw new TypeError('createGroupJudgeAdmission: dedupe with accept is required');
  }
  if (!queue || typeof queue.nextSeq !== 'function' || typeof queue.run !== 'function') {
    throw new TypeError('createGroupJudgeAdmission: judge queue with nextSeq/run is required');
  }
  if (!barrier || typeof barrier.markPending !== 'function' || typeof barrier.resolve !== 'function') {
    throw new TypeError('createGroupJudgeAdmission: barrier with markPending/resolve is required');
  }
  const keyFor = typeof keyOf === 'function' ? keyOf : cycleKey;

  async function admit(envelope, judgeFn, { onAccepted, onAdmitted } = {}) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw new TypeError('admit: envelope object is required');
    }
    if (typeof judgeFn !== 'function') throw new TypeError('admit: judge function is required');
    const key = String(keyFor(envelope) || '');

    if (!dedupe.accept(envelope)) {
      return {
        duplicate: true,
        key,
        seq: null,
        verdict: null,
        gate: { canStart: false, blockedBy: null },
        admitted: false,
        transaction: null,
      };
    }

    const seq = queue.nextSeq(key);
    barrier.markPending(key, seq);
    if (typeof onAccepted === 'function') {
      try { onAccepted(envelope); } catch { /* 观察失败不能阻断 admission */ }
    }

    let gate = { canStart: false, blockedBy: null };
    let settled = false;
    let verdict = null;
    let transaction = null;
    let hasTransaction = false;
    try {
      verdict = await queue.run(key, async () => {
        const out = await judgeFn(envelope);
        gate = barrier.resolve(key, seq, Boolean(out && out.reply));
        settled = true;
        const admittedNow = Boolean(out && out.reply) && gate.canStart;
        if (admittedNow && typeof onAdmitted === 'function') {
          transaction = await onAdmitted({ envelope, key, seq, verdict: out, gate });
          hasTransaction = true;
        }
        return out;
      });
      return {
        duplicate: false,
        key,
        seq,
        verdict,
        gate,
        admitted: Boolean(verdict && verdict.reply) && gate.canStart,
        transaction: hasTransaction ? transaction : null,
      };
    } finally {
      if (!settled) {
        try { barrier.resolve(key, seq, false); } catch { /* best effort */ }
      }
    }
  }

  return { admit, keyOf: keyFor };
}
