import test from 'node:test';
import assert from 'node:assert/strict';
import { startGuard, bridgeSnapshot, FRESH_MS } from './services.mjs';

test('qq transport requires OneBot', () => {
  assert.deepEqual(
    startGuard('qq-transport', { onebot: false, bridgeRunning: false }),
    { ok: false, status: 409, error: 'SnowLuma OneBot 未在线：先打开 5099 登录并启动 OneBot' },
  );
});

test('wechat bridge requires explicit confirmation', () => {
  assert.equal(
    startGuard('wechat-bridge', { onebot: true, bridgeRunning: false }).status,
    400,
  );
});

test('wechat bridge accepts confirmed start', () => {
  assert.equal(
    startGuard('wechat-bridge', { onebot: true, bridgeRunning: false }, { confirmBotWindow: true }).ok,
    true,
  );
});

test('unknown service is rejected', () => {
  assert.equal(startGuard('rm-rf', { onebot: true, bridgeRunning: false }).status, 400);
});

test('already running is idempotent', () => {
  assert.equal(startGuard('qq-transport', { onebot: false, bridgeRunning: true }).alreadyRunning, true);
});

test('pause and unknown ownership take priority over apparent liveness', () => {
  for (const state of [{ stackStopped: true }, { unverified: true }]) {
    assert.equal(startGuard('qq-transport', { ...state, bridgeRunning: true, onebot: true }).status, 409);
  }
});

function probe({ wx = {}, qq = {}, marker = {}, event = {}, beat = {}, poll = 0, onebot = true, stackStopped = false, ok = true } = {}) {
  const now = 1700000000000;
  const base = { running: true, startedAt: now - 120000, stopFlag: false, unverified: false };
  return bridgeSnapshot({ stackStopped, services: [
    { ...base, service: 'wechat-bridge', verifiedPids: [11], ...wx },
    { ...base, service: 'qq-transport', verifiedPids: [22], ...qq },
  ] }, { onebot },
  { pid: 11, readyAt: new Date(now - 110000).toISOString(), ...marker },
  { connected: true, starting: false, selfId: '123', at: now - 100000, ...event },
  { ok, qqPollAt: now + poll, wechat: { at: now, pid: 11, uia: true, listener: true, resting: false, authenticated: true, ...beat } }, now);
}

test('ready requires a current instance and independent transport signals', () => {
  const state = probe();
  assert.equal(state.wechatBridge.ready, true);
  assert.equal(state.qqTransport.ready, true);
  for (const opts of [{ stackStopped: true }, { ok: false }, { wx: { unverified: true }, qq: { running: false } }]) {
    assert.equal(probe(opts).wechatBridge.ready, false);
    assert.equal(probe(opts).qqTransport.ready, false);
  }
});

test('WeChat rejects stale ready files, PID reuse, missing heartbeat and invalid account state', () => {
  for (const opts of [{ marker: { pid: 2 } }, { marker: { readyAt: '2020-01-01' } }, { beat: { pid: 3 } },
    { beat: { at: 1700000000000 - FRESH_MS - 1 } }, { beat: { authenticated: false } },
    { beat: { listener: false } }, { beat: { uia: false } }, { beat: { resting: true } }]) {
    assert.equal(probe(opts).wechatBridge.ready, false);
  }
});

test('QQ needs fresh polling, current login and OneBot, even if the status file says connected', () => {
  for (const opts of [{ poll: -FRESH_MS - 1 }, { poll: 1 }, { onebot: false }, { event: { pid: 44 } },
    { event: { at: 1 } }, { event: { selfId: null } }, { event: { connected: false } }, { qq: { stopFlag: true } }]) {
    assert.equal(probe(opts).qqTransport.ready, false);
  }
});
