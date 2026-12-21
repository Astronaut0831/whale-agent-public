import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const SERVICE_NAMES = ['qq-transport', 'wechat-bridge'];

/**
 * Pure pre-flight guard. Kept free of I/O so it can be unit tested.
 */
export function startGuard(name, state, body = {}) {
  if (!SERVICE_NAMES.includes(name)) {
    return { ok: false, status: 400, error: '未知服务' };
  }
  if (state.stackStopped) return { ok: false, status: 409, error: '整栈已暂停，请从启动入口恢复' };
  if (state.unverified) return { ok: false, status: 409, error: '无法确认进程归属，请先检查原启动入口' };
  if (state.bridgeRunning) {
    return { ok: true, status: 200, alreadyRunning: true };
  }
  if (name === 'qq-transport' && !state.onebot) {
    return { ok: false, status: 409, error: 'SnowLuma OneBot 未在线：先打开 5099 登录并启动 OneBot' };
  }
  if (name === 'wechat-bridge' && body.confirmBotWindow !== true) {
    return { ok: false, status: 400, error: '请先勾选“已只保留机器人号窗口”' };
  }
  return { ok: true, status: 202 };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function invokeLifecycle(ctx, action, name) {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(ctx.root, 'tools', 'manage-services.ps1'), '-Action', action];
  if (name) args.push('-Service', name);
  const env = { ...process.env, QQ_BRIDGE_ROOT: ctx.qqRoot };
  return new Promise((resolve) => {
    execFile('powershell.exe', args, { windowsHide: true, timeout: 45000, env }, (error, stdout) => {
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch {
        resolve({ ok: false, error: error?.message || 'lifecycle returned invalid output' });
      }
    });
  });
}

// The WeChat bridge sends a heartbeat every 20s. QQ writes its file on
// events only, so use the transport's regular outbox poll as its heartbeat.
export const FRESH_MS = 60_000;

export function bridgeSnapshot(snapshot, snowluma, marker, transport, signals, now = Date.now()) {
  const base = (name) => {
    const entry = snapshot.services.find(({ service }) => service === name);
    const { running, unverified, stopFlag, verifiedPids, startedAt } = entry;
    const alive = Boolean(running && !unverified && verifiedPids.length);
    return { running, unverified, stopFlag, alive, startedAt, verifiedPids };
  };
  const current = (at, start) => Number.isSafeInteger(at) && Number.isSafeInteger(start)
    && at >= start && at <= now;
  const fresh = (at, start) => current(at, start) && now - at <= FRESH_MS;
  const { verifiedPids, ...wx } = base('wechat-bridge');
  const pid = marker?.pid;
  const readyTime = Date.parse(marker?.readyAt);
  // The ready file has second precision. An old PID may have been reused.
  const initialized = wx.alive && verifiedPids.includes(pid) && Number.isFinite(wx.startedAt)
    && readyTime >= wx.startedAt - 999 && readyTime <= now;
  const beat = signals?.ok === true ? signals.wechat : null;
  const heartbeatFresh = initialized && beat?.pid === pid && fresh(beat?.at, wx.startedAt);
  const upstream = heartbeatFresh && beat.listener === true && beat.uia === true && beat.resting === false;
  const authenticated = heartbeatFresh && beat.authenticated === true;
  const { verifiedPids: qqPids, ...qq } = base('qq-transport');
  const event = qq.alive && current(transport?.at, qq.startedAt)
    && (transport.pid == null || qqPids.includes(transport.pid)) ? transport : null;
  const polling = qq.alive && signals?.ok === true && fresh(signals.qqPollAt, qq.startedAt);
  const connected = polling && snowluma.onebot && event?.connected === true;
  const loggedIn = connected && event.starting === false && Boolean(event.selfId);
  return {
    stackStopped: Boolean(snapshot.stackStopped), snowluma,
    signalsUnavailable: signals?.ok !== true,
    legacyGuiSupervisor: Boolean(snapshot.legacyGuiSupervisor),
    wechatBridge: {
      ...wx, initialized, pid: initialized ? pid : null, readyAt: initialized ? marker.readyAt : null,
      heartbeatFresh, upstream: Boolean(upstream), authenticated,
      ready: Boolean(upstream && authenticated && !wx.stopFlag && !snapshot.stackStopped),
    },
    qqTransport: {
      ...qq, heartbeatFresh: polling, connected, authenticated: loggedIn,
      ready: loggedIn && !qq.stopFlag && !snapshot.stackStopped,
      starting: event?.starting === true, lastError: String(event?.lastError || ''),
      lastInboundAt: event?.lastInboundAt, lastOutboundAt: event?.lastOutboundAt,
      selfId: loggedIn ? event.selfId : null, nickname: loggedIn ? event.nickname : null,
    },
  };
}

export async function getServices(ctx) {
  const { root, qqRoot, checkPort } = ctx;
  const [snapshot, webui, onebotHttp, onebotWs, signals] = await Promise.all([
    invokeLifecycle(ctx, 'status'), checkPort(5099), checkPort(3000), checkPort(3001),
    ctx.readSignals?.(),
  ]);
  if (!snapshot.ok) throw new Error(snapshot.error || 'unable to read lifecycle state');
  return bridgeSnapshot(snapshot, { webui, onebot: onebotHttp && onebotWs },
    readJson(path.join(root, 'data', 'bridge-ready.json')),
    readJson(path.join(qqRoot, 'state', 'adapter-transport-status.json')), signals);
}

function lifecycleError(result) {
  return {
    ok: false,
    status: ['paused', 'occupied', 'remaining'].includes(result.outcome || result.result?.outcome) ? 409 : 500,
    error: result.error || result.result?.reason || 'service operation failed',
  };
}

export async function stopService(name, ctx) {
  if (!SERVICE_NAMES.includes(name)) return { ok: false, status: 400, error: '未知服务' };
  const result = await invokeLifecycle(ctx, 'stop', name);
  if (!result.ok) return { ...lifecycleError(result), stopFlag: result.stopFlag === true };
  return { ok: true, status: 200, stopped: true, stopFlag: result.stopFlag };
}

export async function startService(name, ctx, body = {}) {
  if (!SERVICE_NAMES.includes(name)) return { ok: false, status: 400, error: '未知服务' };
  const state = await getServices(ctx);
  const bridge = name === 'wechat-bridge' ? state.wechatBridge : state.qqTransport;
  const guard = startGuard(name, {
    stackStopped: state.stackStopped,
    unverified: bridge.unverified,
    onebot: state.snowluma.onebot,
    bridgeRunning: bridge.running && !bridge.stopFlag,
  }, body);
  if (!guard.ok || guard.alreadyRunning) return guard;

  const result = await invokeLifecycle(ctx, 'start', name);
  if (!result.ok) return lifecycleError(result);
  const alreadyRunning = result.result?.outcome === 'alreadyRunning';
  return { ok: true, status: alreadyRunning ? 200 : 202, ...(alreadyRunning ? { alreadyRunning: true } : {}) };
}
