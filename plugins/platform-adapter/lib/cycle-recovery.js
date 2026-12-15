import { cancelUnsent } from './outbox.js';

/** Requeue generating cycles and cancel unsent publishing bubbles after a restart. */
export function recoverInterruptedCycles({
  coordinator,
  store,
  cancelPending = cancelUnsent,
  log = () => {},
} = {}) {
  if (!coordinator || !store || typeof store.list !== 'function') return [];
  const recovered = [];
  let cycles = [];
  try { cycles = store.list(); } catch { cycles = []; }
  for (const raw of cycles) {
    const key = String(raw && raw.key || '');
    if (!key) continue;
    let status;
    try { status = coordinator.status(key); } catch { continue; }
    if (!status || !status.exists) continue;

    if (status.status === 'generating') {
      try {
        coordinator.interrupt(key, {});
        coordinator.complete(key, status.cycleId, { bubbles: [] });
        recovered.push({ key, cycleId: status.cycleId, action: 'requeue' });
      } catch (e) {
        log({ kind: 'cycle-recover-fail', key, action: 'requeue', error: String(e && e.message || e).slice(0, 160) });
      }
    } else if (status.status === 'publishing') {
      let canceled = 0;
      try { canceled = cancelPending(key, status.cycleId).canceled; } catch { /* ignore */ }
      try {
        coordinator.interrupt(key, {});
        recovered.push({ key, cycleId: status.cycleId, action: 'cancel-unsent', canceled });
      } catch (e) {
        log({ kind: 'cycle-recover-fail', key, action: 'publishing', error: String(e && e.message || e).slice(0, 160) });
      }
    }
  }
  return recovered;
}
