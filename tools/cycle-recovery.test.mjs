import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverInterruptedCycles } from '../plugins/platform-adapter/lib/cycle-recovery.js';

test('recover requeues generating and cancels publishing cycles', () => {
  const calls = [];
  const coordinator = {
    status: (key) => key === 'g1'
      ? { exists: true, status: 'generating', cycleId: 'c1' }
      : { exists: true, status: 'publishing', cycleId: 'c2' },
    interrupt: (key) => calls.push('interrupt:' + key),
    complete: (key, cycleId) => calls.push('complete:' + key + ':' + cycleId),
  };
  const store = { list: () => [{ key: 'g1' }, { key: 'g2' }] };
  const out = recoverInterruptedCycles({
    coordinator,
    store,
    cancelPending: () => ({ canceled: 2 }),
  });
  assert.deepEqual(out, [
    { key: 'g1', cycleId: 'c1', action: 'requeue' },
    { key: 'g2', cycleId: 'c2', action: 'cancel-unsent', canceled: 2 },
  ]);
  assert.deepEqual(calls, ['interrupt:g1', 'complete:g1:c1', 'interrupt:g2']);
});
