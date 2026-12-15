import test from 'node:test';
import assert from 'node:assert/strict';
import { isSkipReply, pingPayload } from '../plugins/platform-adapter/lib/misc.js';

test('skip reply accepts bracketed variants only', () => {
  assert.equal(isSkipReply('[SKIP]'), true);
  assert.equal(isSkipReply('skip'), true);
  assert.equal(isSkipReply('skipping'), false);
  assert.equal(isSkipReply(''), false);
});

test('ping payload has plugin identity', () => {
  assert.deepEqual(pingPayload(), { ok: true, plugin: 'platform-adapter' });
});
