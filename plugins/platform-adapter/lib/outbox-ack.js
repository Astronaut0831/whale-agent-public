import { cancelUnsent, deliveredIdsForCycle } from './outbox.js';

/** Apply a bridge outbox ack/report to the cycle coordinator. */
export function applyOutboxAck({
  acked = [],
  failed = [],
  ok = true,
  coordinator,
  cancelPending = cancelUnsent,
} = {}) {
  const summary = { ackedCycles: [], canceled: 0, ignored: 0, deadAcked: 0 };
  if (!coordinator) return summary;
  if (ok) {
    const list = Array.isArray(acked) ? acked : [];
    const keys = [...new Set(list.map((item) => String(item && item.chatKey || '')).filter(Boolean))];
    for (const key of keys) {
      const status = coordinator.status(key);
      if (!status || !status.exists || !status.cycleId) continue;
      const ids = deliveredIdsForCycle(list, { cycleId: status.cycleId, chatKey: key });
      summary.ignored += list.filter((item) => String(item && item.chatKey || '') === key
        && item && item.cycleId && String(item.cycleId) !== status.cycleId).length;
      if (!ids.length) continue;
      coordinator.ackBubbles(key, ids);
      summary.ackedCycles.push(status.cycleId);
    }
    return summary;
  }

  const list = Array.isArray(failed) ? failed : [];
  for (const item of list) {
    const key = String(item && item.chatKey || '');
    const cycleId = String(item && item.cycleId || '');
    if (!key || !cycleId) continue;
    const status = coordinator.status(key);
    if (status && status.exists && status.cycleId === cycleId) {
      if (item && item.dead) {
        coordinator.ackBubbles(key, [String(item.id || '')].filter(Boolean), { delivered: false });
        summary.deadAcked += 1;
      }
      continue;
    }
    try {
      summary.canceled += cancelPending(key, cycleId).canceled;
    } catch { /* ignore */ }
  }
  return summary;
}
