import test from 'node:test';
import assert from 'node:assert/strict';
import { readSessionAsOfSeq, readSessionRecords } from '../plugins/platform-adapter/lib/gui-session-read.js';

test('gui session read tolerates broker failures and reads seq/records', async () => {
  const broken = { call: async () => { throw new Error('down'); } };
  assert.equal(await readSessionAsOfSeq(broken, 's1'), 0);
  assert.deepEqual(await readSessionRecords(broken, 's1', 1), []);
  const broker = {
    call: async (method) => method === 'session/list'
      ? { items: [{ sessionId: 's1', projections: { asOfSeq: 9 } }] }
      : { records: [{ seq: 9 }] },
  };
  assert.equal(await readSessionAsOfSeq(broker, 's1'), 9);
  assert.deepEqual(await readSessionRecords(broker, 's1', 9), [{ seq: 9 }]);
});
