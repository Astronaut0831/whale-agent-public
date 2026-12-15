import test from 'node:test';
import assert from 'node:assert/strict';
import * as cooldown from './care-cooldown.js';

test('care cooldown blocks until expiry and clears', () => {
  cooldown.clear();
  assert.equal(cooldown.active(1000), false);
  cooldown.markFailure(60000);
  assert.equal(cooldown.active(), true);
  assert.ok(cooldown.remaining() > 0);
  cooldown.clear();
  assert.equal(cooldown.active(), false);
});
