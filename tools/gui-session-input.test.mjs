import test from 'node:test';
import assert from 'node:assert/strict';
import { detectExternalGuiInput } from '../plugins/platform-adapter/lib/gui-session-input.js';

test('external gui input detects user messages after base seq', async () => {
  const broker = {
    call: async (method) => method === 'session/list'
      ? { items: [{ sessionId: 's1', projections: { asOfSeq: 5 } }] }
      : { records: [
        { type: 'user/message', seq: 4, source: { kind: 'user' } },
        { type: 'user/message', seq: 5, source: { kind: 'user' }, id: 'u' },
      ] },
  };
  const hit = await detectExternalGuiInput({ broker, sessionId: 's1', baseSeq: 3, coordinatorRpcIds: new Set() });
  assert.ok(hit && hit.seq === 4);
  assert.equal(await detectExternalGuiInput({ broker, sessionId: 's1', baseSeq: 0 }), null);
});
