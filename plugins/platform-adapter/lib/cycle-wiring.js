import { createSessionScheduler } from './session-scheduler.js';
import { cycleKey } from './cycle-coordinator.js';
import { inboundKey } from './inbound-envelope.js';
import { splitBubbles } from './bubbles.js';
import { buildCycleControl, collectCompletedTurns, findExternalSessionInput, followupBelongsToCycle } from './session-watch.js';
import { cancelUnsent, deliveredIdsForCycle, OutboxStorageError } from './outbox.js';
import { isSkipReply } from './misc.js';

export const CHAT_CYCLE_PRIORITY = 0;
export const SYSTEM_CYCLE_PRIORITY = 1;

export function createChatCycleWiring({
  coordinator,
  dedupe = null,
  scheduler = createSessionScheduler(),
  cancelPending = cancelUnsent,
  priority = CHAT_CYCLE_PRIORITY,
  now = Date.now,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (timer) => clearTimeout(timer),
  retryBaseMs = 1000,
  retryMaxMs = 30000,
  writePromptContext = () => false,
  log = () => {},
} = {}) {
  if (!coordinator || typeof coordinator.ingest !== 'function' || typeof coordinator.start !== 'function') {
    throw new TypeError('createChatCycleWiring: coordinator with ingest/start is required');
  }
  const contexts = new Map();
  const timers = new Map();
  const inFlight = new Set();
  const failures = new Map();
  // 下一轮 prompt 前要注入的 cycle control marker（上一轮作废/部分送达）。
  // 必须在 coordinator.start() 清空 delivered/bubbles 之前就记录下来。
  const pendingControl = new Map();
  let stopped = false;

  function releaseDedupeFor(key) {
    if (!dedupe || typeof dedupe.release !== 'function') return;
    const ctx = contexts.get(key);
    const status = coordinator.status(key);
    const envelopes = [...((status && status.snapshot) || [])];
    if (ctx && ctx.envelope) envelopes.push(ctx.envelope);
    const released = new Set();
    for (const envelope of envelopes) {
      const dedupeKey = inboundKey(envelope);
      if (!dedupeKey || released.has(dedupeKey)) continue;
      released.add(dedupeKey);
      try { dedupe.release(dedupeKey); } catch { /* dedupe failure must not block retry */ }
    }
  }

  function restoreCollecting(key, cycleId) {
    try {
      coordinator.interrupt(key, {});
      coordinator.complete(key, cycleId, { bubbles: [] });
    } catch { /* best effort */ }
  }

  function delayFor(key) {
    const status = coordinator.status(key);
    if (!status || !status.exists || status.status !== 'collecting') return null;
    const settleAt = Number(status.settleAt) || 0;
    const deadline = Number(status.collectDeadline) || 0;
    const target = deadline ? Math.min(settleAt || deadline, deadline) : (settleAt || now());
    const retries = Number(failures.get(key) || 0);
    const backoff = retries > 0 ? Math.min(retryMaxMs, retryBaseMs * (2 ** (retries - 1))) : 0;
    return Math.max(0, target - now()) + backoff;
  }

  function arm(key, { delayMs = null } = {}) {
    if (stopped) return;
    const previous = timers.get(key);
    if (previous !== undefined && previous !== null) {
      clearTimer(previous);
      timers.delete(key);
    }
    if (inFlight.has(key)) return; // completion/failure re-arms
    const status = coordinator.status(key);
    if (!status || !status.exists || status.status !== 'collecting') return;
    const delay = delayMs === null ? delayFor(key) : delayMs;
    if (delay === null) return;
    const timer = setTimer(() => {
      timers.delete(key);
      void fire(key);
    }, delay);
    if (timer && typeof timer.unref === 'function') timer.unref();
    timers.set(key, timer);
  }

  async function fire(key) {
    if (stopped) return;
    if (inFlight.has(key)) return;
    inFlight.add(key);
    let cycle = null;
    let controlUsed = null;
    try {
      cycle = coordinator.start(key, { canStart: true });
      if (!cycle) {
        inFlight.delete(key);
        return; // another generation/publishing is in flight; its completion re-arms
      }
      const ctx = contexts.get(key) || {};
      const sessionId = String(ctx.sessionId || '');
      if (!sessionId || typeof ctx.run !== 'function') {
        // 重启后没有 context：把 snapshot 留在 collecting，等下一条消息再答。
        restoreCollecting(key, cycle.cycleId);
        inFlight.delete(key);
        return;
      }

      const out = await scheduler.run('chat', sessionId, async () => {
        // scheduler 没有取消/抢占：真正执行前必须重新确认这一轮仍然有效。
        const current = coordinator.status(key);
        if (!current.exists || current.status !== 'generating' || current.cycleId !== cycle.cycleId) {
          return { skipped: true };
        }
        if (typeof ctx.stopBeforeRun === 'function') {
          try { ctx.stopBeforeRun(current); } catch { /* watcher stop is best effort */ }
        }
        let prompt = typeof ctx.buildPrompt === 'function'
          ? (ctx.buildPrompt(current) || { text: '', images: [] })
          : { text: '', images: [] };
        // 上一轮整份作废 / 部分送达：模型不知道哪些气泡真的发出去了，
        // 必须在下一轮 prompt 顶部注入 control marker（spec §9.2）。
        const control = pendingControl.get(key);
        if (control) {
          pendingControl.delete(key);
          controlUsed = control;
          const controlText = buildCycleControl(control);
          if (!writePromptContext(sessionId, controlText)) {
            prompt = { ...prompt, text: controlText + '\n\n' + prompt.text };
          }
        }
        return ctx.run({ cycle: current, prompt });
      }, { priority });
      // prompt 已经成功交给 session：即使后续步骤抛错也不要再注入一次 marker。
      controlUsed = null;

      if (out && out.externalInvalidated) {
        // GUI 人工输入抢在发布前写入 session：旧输出不可发布。
        // 不增加 chat version（外部输入不是 admitted 聊天消息），只把这一轮作废。
        const statusNow = coordinator.status(key);
        const discarded = splitBubbles(String(out.text || '')).length;
        restoreCollecting(key, cycle.cycleId);
        if (discarded > 0) {
          pendingControl.set(key, {
            cycleId: cycle.cycleId,
            version: Number(statusNow && statusNow.version) || 0,
            delivered: 0,
            cancelled: discarded,
          });
        }
        log({
          kind: 'chat-cycle-external-invalidated',
          key,
          cycleId: cycle.cycleId,
          version: statusNow && statusNow.version,
          externalSeq: Number(out.externalSeq) || 0,
          reason: 'external-gui-input',
        });
        inFlight.delete(key);
        arm(key);
        return;
      }

      if (out && out.skipped) {
        inFlight.delete(key);
        arm(key);
        return;
      }

      const text = String((out && out.text) || '').trim();
      if (isSkipReply(text)) {
        coordinator.complete(key, cycle.cycleId, { bubbles: [] });
        failures.delete(key);
        if (typeof ctx.onSkip === 'function') {
          try { await ctx.onSkip({ cycle, out }); } catch { /* ignore */ }
        }
        log({ kind: 'chat-cycle-skip', key, cycleId: cycle.cycleId });
        inFlight.delete(key);
        arm(key);
        return;
      }

      const bubbles = splitBubbles(text);
      if (!bubbles.length) {
        coordinator.complete(key, cycle.cycleId, { bubbles: [] });
        failures.delete(key);
        log({ kind: 'chat-cycle-empty', key, cycleId: cycle.cycleId });
        inFlight.delete(key);
        arm(key);
        return;
      }

      const result = coordinator.complete(key, cycle.cycleId, { bubbles });
      if (result.action === 'publish') {
        // 发布是唯一 outbox 写入点；只在这里 sendBubbles。
        if (typeof ctx.publish === 'function') {
          try { await ctx.publish({ cycle: result.cycle, out, bubbles }); } catch (e) {
            // The outbox rejected the entire batch, so the cycle can safely retry.
            if (e instanceof OutboxStorageError) throw e;
            log({ kind: 'chat-cycle-publish-fail', key, cycleId: cycle.cycleId, error: String(e && e.message || e).slice(0, 200) });
          }
        }
        failures.delete(key);
        inFlight.delete(key);
        // 发布期间可能已有新 admitted 消息（ingest 时 inFlight 阻止了 arm），
        // 这里必须补一次，否则 collecting 状态会永远等不到下一轮。
        arm(key);
        return;
      }

      // 旧输出：complete 已把 snapshot 放回 collecting；重新开一轮。
      failures.delete(key);
      // 整份作废：这一轮生成的气泡一个都没发出。cycleId/version 在 start()
      // 下一次清空状态前先记录下来，下一轮 prompt 顶部注入 control marker。
      pendingControl.set(key, {
        cycleId: cycle.cycleId,
        version: Number(result.cycle && result.cycle.version) || 0,
        delivered: 0,
        cancelled: bubbles.length,
      });
      if (typeof ctx.onDiscard === 'function') {
        try { await ctx.onDiscard({ cycle: result.cycle, out }); } catch { /* ignore */ }
      }
      log({ kind: 'chat-cycle-discard', key, cycleId: cycle.cycleId });
      inFlight.delete(key);
      arm(key);
    } catch (err) {
      // prompt 没有成功交给 session：把待注入的 marker 还回去，重试时再带上。
      if (controlUsed) pendingControl.set(key, controlUsed);
      if (cycle) restoreCollecting(key, cycle.cycleId);
      failures.set(key, Number(failures.get(key) || 0) + 1);
      // transient failure before publish：释放幂等键，让 bridge 重投不被当成 duplicate。
      releaseDedupeFor(key);
      const ctx = contexts.get(key) || {};
      if (typeof ctx.onFailure === 'function') {
        try { await ctx.onFailure(err, { cycle }); } catch { /* ignore */ }
      }
      log({
        kind: 'chat-cycle-fail',
        key,
        cycleId: cycle && cycle.cycleId,
        retries: failures.get(key),
        error: String(err && err.message || err).slice(0, 200),
      });
      inFlight.delete(key);
      arm(key);
    }
  }

  function ingest(envelope, context = {}, { preAccepted = false } = {}) {
    if (stopped) throw new Error('chat cycle wiring stopped');
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw new TypeError('ingest: envelope object is required');
    }
    const key = cycleKey(envelope);
    // 群消息在 judge 之前已经 dedupe.accept；这里再 accept 会把已放行的消息误判成 duplicate。
    if (!preAccepted && dedupe && typeof dedupe.accept === 'function') {
      const accepted = dedupe.accept(envelope);
      if (!accepted) {
        const status = coordinator.status(key);
        return { key, duplicate: true, version: status && status.exists ? status.version : 0 };
      }
    }
    contexts.set(key, { ...context, envelope });
    const before = coordinator.status(key);
    let result;
    try {
      result = coordinator.ingest(envelope);
    } catch (err) {
      try { dedupe.release(inboundKey(envelope)); } catch { /* ignore */ }
      throw err;
    }
    // 新 admitted 消息打断 publishing：旧 cycle 剩余未发送气泡先取消，再重排队。
    if (before && before.exists && before.status === 'publishing' && before.cycleId
      && Number(result.version) !== Number(before.version)) {
      try {
        const canceled = cancelPending(key, before.cycleId);
        if (canceled && canceled.canceled) {
          // 部分送达（或一格都没发出）：下一轮 prompt 必须告诉模型哪些气泡没发。
          // delivered/cancelled 在这里捕获：start() 会清空 bubbles/deliveredBubbleIds。
          pendingControl.set(key, {
            cycleId: before.cycleId,
            version: Number(before.version) || 0,
            delivered: Number(before.deliveredCount) || 0,
            cancelled: canceled.canceled,
          });
          log({ kind: 'chat-cycle-cancel-unsent', key, cycleId: before.cycleId, canceled: canceled.canceled });
        }
      } catch { /* outbox cancellation must not lose the new message */ }
    }
    failures.delete(key);
    arm(key);
    return { key, duplicate: false, version: result.version, shouldArmTimer: result.shouldArmTimer };
  }

  function stop() {
    stopped = true;
    for (const timer of timers.values()) {
      try { clearTimer(timer); } catch { /* ignore */ }
    }
    timers.clear();
    inFlight.clear();
    contexts.clear();
    pendingControl.clear();
  }

  return { ingest, arm, stop, isBusy: (key) => inFlight.has(String(key)) };
}

/**
 * 把 bridge 的 ack 映射回 coordinator：
 * - ok=true 只认「当前 cycleId + chatKey」完全匹配的气泡，旧 cycle 的迟到 ack 不关闭新 cycle；
 * - ok=false 时如果气泡属于已被替换的 cycle，重新 cancelUnsent，避免稍后补发陈旧内容。
 */
/**
 * 启动恢复：
 * - generating → interrupt + complete 空输出（snapshot 保留，等下一条消息或自行重答）；
 * - publishing → cancelUnsent 旧 cycle 剩余气泡，再 interrupt 释放 publishing。
 */
