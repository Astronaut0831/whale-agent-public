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

export async function getServices(ctx) {
  const { root, qqRoot, checkPort } = ctx;
  const [snapshot, webui, onebotHttp, onebotWs] = await Promise.all([
    invokeLifecycle(ctx, 'status'),
    checkPort(5099),
    checkPort(3000),
    checkPort(3001),
  ]);
  if (!snapshot.ok) throw new Error(snapshot.error || 'unable to read lifecycle state');
  const wechat = snapshot.services.find(({ service }) => service === 'wechat-bridge');
  const qq = snapshot.services.find(({ service }) => service === 'qq-transport');
  const bridgeReady = readJson(path.join(root, 'data', 'bridge-ready.json'));
  const qqStatus = readJson(path.join(qqRoot, 'state', 'adapter-transport-status.json'));
  return {
    stackStopped: Boolean(snapshot.stackStopped),
    snowluma: { webui, onebot: onebotHttp && onebotWs },
    qqTransport: {
      running: qq.running,
      stopFlag: qq.stopFlag,
      lastError: String(qqStatus?.lastError || ''),
    },
    wechatBridge: {
      running: wechat.running,
      ready: Boolean(bridgeReady?.readyAt && wechat.verifiedPids.includes(Number(bridgeReady.pid))),
      stopFlag: wechat.stopFlag,
    },
  };
}

function lifecycleError(result) {
  return {
    ok: false,
    status: result.outcome === 'paused' || result.result?.outcome === 'remaining' ? 409 : 500,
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
  if (state.stackStopped) return { ok: false, status: 409, error: '整栈已暂停，请从启动入口恢复' };
  const bridge = name === 'wechat-bridge' ? state.wechatBridge : state.qqTransport;
  const guard = startGuard(name, {
    onebot: state.snowluma.onebot,
    bridgeRunning: bridge.running && !bridge.stopFlag,
  }, body);
  if (!guard.ok || guard.alreadyRunning) return guard;

  const result = await invokeLifecycle(ctx, 'start', name);
  if (!result.ok) return lifecycleError(result);
  const alreadyRunning = result.result?.outcome === 'alreadyRunning';
  return { ok: true, status: alreadyRunning ? 200 : 202, ...(alreadyRunning ? { alreadyRunning: true } : {}) };
}
