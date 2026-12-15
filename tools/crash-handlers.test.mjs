import test from 'node:test';
import assert from 'node:assert/strict';
import { installCrashHandlers } from '../plugins/platform-adapter/lib/crash-handlers.js';

test('crash handlers stay disabled in tests or without repoRoot', () => {
  const old = process.env.WHALE_NO_CRASH_HANDLER;
  process.env.WHALE_NO_CRASH_HANDLER = '1';
  try {
    assert.equal(installCrashHandlers({ repoRoot: process.cwd() }), false);
    assert.equal(installCrashHandlers({}), false);
  } finally {
    if (old === undefined) delete process.env.WHALE_NO_CRASH_HANDLER;
    else process.env.WHALE_NO_CRASH_HANDLER = old;
  }
});
