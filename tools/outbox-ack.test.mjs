import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOutboxAck } from '../plugins/platform-adapter/lib/outbox-ack.js';

test('outbox ack only confirms current cycle bubbles', () => {
  const acked = [];
  const coordinator = {
    status: () => ({ exists: true, cycleId: 'c1' }),
    ackBubbles: (key, ids) => acked.push([key, ids]),
  };
  const out = applyOutboxAck({
    ok: true,
    acked: [
      { chatKey: 'g1', cycleId: 'c1', id: 'b1', delivered: true },
      { chatKey: 'g1', cycleId: 'old', id: 'b0', delivered: true },
    ],
    coordinator,
  });
  assert.deepEqual(out.ackedCycles, ['c1']);
  assert.equal(out.ignored, 1);
  assert.deepEqual(acked, [['g1', ['b1']]]);
});

test('failed dead bubble releases coordinator without cancel', () => {
  const acked = [];
  let canceled = 0;
  const coordinator = {
    status: () => ({ exists: true, cycleId: 'c1' }),
    ackBubbles: (key, ids, result) => acked.push([key, ids, result]),
  };
  const out = applyOutboxAck({
    ok: false,
    failed: [{ chatKey: 'g1', cycleId: 'c1', id: 'b1', dead: true }],
    coordinator,
    cancelPending: () => { canceled += 1; return { canceled: 1 }; },
  });
  assert.equal(out.deadAcked, 1);
  assert.equal(canceled, 0);
  assert.deepEqual(acked, [['g1', ['b1'], { delivered: false }]]);
});
