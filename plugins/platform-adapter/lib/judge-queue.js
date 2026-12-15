/**
 * JudgeQueue：群聊 judge 的 per-key 串行队列 + 单调数字 seq 分配。
 *
 * 契约：
 * - key 由 adapter 用 `cycleKey(envelope)`（platform + chatId）组成，本模块不关心
 *   平台字段；seq 是 per-key 单调递增的 number，不得用平台 messageId 代替；
 * - `run(key, fn)` 保证同一 key 的 fn 严格按调用顺序串行执行：G1 judge 未完成时
 *   G2 不开始。这样 G1 迟到的判断不会在新 cycle 启动后才回来推翻它；
 * - fn 抛错只让本次 `run` 返回 rejected promise，不会毒化同 key 后续队列；
 * - 不同 key 互不阻塞；
 * - 队列只在内存中存在：adapter 重启时在飞的 judge 已丢失，新进程重新判断新消息，
 *   旧结果不会写回，因此无需持久化。
 */

/**
 * @returns {{
 *   nextSeq(key: string): number,
 *   run<T>(key: string, fn: () => T | Promise<T>): Promise<T>,
 * }}
 */
export function createJudgeQueue() {
  /** @type {Map<string, number>} per-key numeric counter */
  const counters = new Map();
  /** @type {Map<string, Promise<void>>} per-key tail；总是一个已处理 rejection 的 promise */
  const tails = new Map();

  function nextSeq(key) {
    const k = String(key ?? '');
    const seq = (counters.get(k) || 0) + 1;
    counters.set(k, seq);
    return seq;
  }

  function run(key, fn) {
    if (typeof fn !== 'function') throw new TypeError('run: fn must be a function');
    const k = String(key ?? '');
    const previous = tails.get(k) || Promise.resolve();
    // 前一个 judge 成功或失败都要继续执行下一个，否则一次 judge 抛错会卡死整群。
    const current = previous.then(() => fn(), () => fn());
    // 队尾吞掉 rejection：调用方通过 current 拿到真实错误，但后续 run 不被它阻塞。
    const tail = current.then(() => undefined, () => undefined);
    tails.set(k, tail);
    void tail.then(() => {
      if (tails.get(k) === tail) tails.delete(k);
    });
    return current;
  }

  return { nextSeq, run };
}
