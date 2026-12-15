/**
 * SessionScheduler：同一 session 的 prompt 串行队列，平台无关的纯内存结构。
 *
 * 契约：
 * - 同一个 sessionId 同时只执行一个 job；不同 session 之间互不阻塞；
 * - 正在执行的 job 不会被抢占；排队 job 按 priority 升序出队（数字越小越先），
 *   同 priority 内按 `run` 的调用顺序 FIFO；
 * - `kind`（如 chat / system）只是调用方标签，不参与调度；优先级由调用方显式
 *   传入的 `priority` 决定，默认 0；
 * - job 抛错或 reject 只影响自己的 Promise，队列继续执行后面的 job；
 * - `isBusy(sessionId)` 表示该 session 当前有 job 在执行或排队；
 * - 纯内存、不持久化：adapter 重启后队列丢失，未执行的 job 由调用方决定是否重试；
 * - task session 与 chat session 走同一套实现，是否使用 scheduler 由调用方决定，
 *   本模块不对 task 做特例。
 *
 * 调用方必须把 `broker.prompt` 整个包进 `run` 的 fn；不要绕过 scheduler 直接
 * prompt，否则「一个 session 同时只有一份生成」不成立。
 */

function toPriority(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new TypeError('SessionScheduler: priority must be a finite number');
  return n;
}

/**
 * @returns {{
 *   run(kind: string, sessionId: string, fn: () => any, options?: { priority?: number }): Promise<any>,
 *   isBusy(sessionId: string): boolean,
 * }}
 */
export function createSessionScheduler() {
  /** @type {Map<string, { running: object|null, queue: object[], draining: boolean }>} */
  const sessions = new Map();
  let nextSeq = 0;

  function stateFor(sessionId) {
    let state = sessions.get(sessionId);
    if (!state) {
      state = { running: null, queue: [], draining: false };
      sessions.set(sessionId, state);
    }
    return state;
  }

  function takeNext(state) {
    if (state.queue.length === 0) return null;
    // 队列通常很短；用线性扫描挑 priority 最小、同 priority 最早入队的 job，
    // 这样新来的高优先级 job 可以插入到已排队的低优先级 job 之前。
    let bestIndex = 0;
    for (let i = 1; i < state.queue.length; i += 1) {
      const candidate = state.queue[i];
      const best = state.queue[bestIndex];
      if (candidate.priority < best.priority
        || (candidate.priority === best.priority && candidate.seq < best.seq)) {
        bestIndex = i;
      }
    }
    return state.queue.splice(bestIndex, 1)[0];
  }

  function startJob(state, job) {
    state.running = job;
    let result;
    try {
      result = job.fn();
    } catch (err) {
      settle(state, job, false, err);
      return;
    }
    Promise.resolve(result).then(
      (value) => settle(state, job, true, value),
      (err) => settle(state, job, false, err),
    );
  }

  function settle(state, job, ok, value) {
    // 防御异常 thenable 重复调用两个回调：同一个 job 只结算一次。
    if (state.running !== job) return;
    state.running = null;
    if (ok) job.resolve(value);
    else job.reject(value);

    // 同步抛错的 job 会在 startJob 里同步走到这里；用 draining 标记加循环，
    // 避免连续同步失败时递归过深。
    if (state.draining) return;
    state.draining = true;
    try {
      while (!state.running) {
        const next = takeNext(state);
        if (!next) {
          sessions.delete(job.sessionId);
          break;
        }
        startJob(state, next);
      }
    } finally {
      state.draining = false;
    }
  }

  function run(kind, sessionId, fn, options = {}) {
    const sid = String(sessionId);
    const priority = toPriority(options && options.priority !== undefined ? options.priority : 0);
    const job = {
      kind,
      sessionId: sid,
      priority,
      seq: (nextSeq += 1),
      fn,
    };

    return new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
      const state = stateFor(sid);
      if (state.running) {
        state.queue.push(job);
        return;
      }
      startJob(state, job);
    });
  }

  function isBusy(sessionId) {
    return sessions.has(String(sessionId));
  }

  return { run, isBusy };
}
