import { ack, deadItems, resetSending, take, takeOrWait } from './outbox.js';
import { applyOutboxAck } from './outbox-ack.js';
import { sendJson } from './http-utils.js';

export function createBridgeRoutes({ coordinator, touchOnline, log, diagnostics }) {
  // Per-adapter observations. Never persist account data or confuse an
  // operator's online switch with evidence of a running transport.
  let wechat = null;
  let qqPollAt = null;
  return async function handleBridgeRoute(req, res, url, readJson) {
    if (req.method === 'GET' && url.pathname === '/api/bridge/status') {
      return sendJson(res, 200, { ok: true, wechat, qqPollAt });
    }
    if (req.method === 'GET' && url.pathname === '/api/bridge/outbox') {
      const platform = String(url.searchParams.get('platform') || 'wechat');
      if (platform === 'qq') qqPollAt = Date.now();
      touchOnline(platform);
      const wait = Math.max(0, Math.min(30000, Number(url.searchParams.get('wait') || 0) || 0));
      // cycle 模式下 bridge 必须一次只取 1 条（limit=1），否则拿在手里的旧气泡无法被取消；
      // 不传 limit 的旧 bridge 保持原来的 10 条上限。
      const requested = Math.floor(Number(url.searchParams.get('limit') || 0) || 0);
      const limit = requested > 0 ? Math.max(1, Math.min(10, requested)) : 10;
      const items = wait > 0 ? await takeOrWait(limit, platform, wait) : take(limit, platform);
      return sendJson(res, 200, { ok: true, items });
    }

    if (req.method === 'GET' && url.pathname === '/api/bridge/outbox/dead') {
      const limit = Number(url.searchParams.get('limit') || 50);
      return sendJson(res, 200, { ok: true, items: deadItems(limit) });
    }

    if (req.method === 'POST' && url.pathname === '/api/bridge/outbox/ack') {
      const body = await readJson();
      const ok = body.ok !== false;
      const result = ack(body.ids, ok);
      diagnostics?.acknowledge(result);
      // 只有「当前 cycleId + chatKey」完全匹配的气泡才推进 coordinator；
      // 旧 cycle 的迟到 ack 不能关闭新 cycle；失败重排的旧气泡要重新取消。
      const ackSummary = applyOutboxAck({
        coordinator,
        acked: result.acked,
        failed: result.failed || [],
        ok,
      });
      if (result.acked.length || (result.failed || []).length || ackSummary.canceled || ackSummary.deadAcked) {
        log({
          kind: 'outbox-ack-cycle',
          removed: result.removed,
          ok,
          cycleIds: [...new Set(result.acked.map((x) => x.cycleId).filter(Boolean))],
          ackedCycles: ackSummary.ackedCycles,
          ignored: ackSummary.ignored,
          canceled: ackSummary.canceled,
          deadAcked: ackSummary.deadAcked,
          acked: result.acked.length,
          failed: (result.failed || []).length,
        });
      }
      return sendJson(res, 200, { ok: true, ...result });
    }

    // 桥接刚启动：上一个实例可能停在"取走了但没确认"的状态，仅恢复本平台条目。
    if (req.method === 'POST' && url.pathname === '/api/bridge/outbox/reset') {
      const body = await readJson();
      const platform = String(body.platform ?? url.searchParams.get('platform') ?? 'wechat').trim().toLowerCase();
      if (platform !== 'wechat' && platform !== 'qq') {
        return sendJson(res, 400, { ok: false, error: 'invalid platform' });
      }
      const { revived, dropped, failed } = resetSending(platform);
      applyOutboxAck({ coordinator, failed, ok: false });
      return sendJson(res, 200, { ok: true, revived, dropped });
    }

    if (req.method === 'POST' && url.pathname === '/api/bridge/heartbeat') {
      const body = await readJson();
      const platform = String(body.platform || 'wechat');
      if (platform === 'wechat') {
        wechat = {
          at: Date.now(), pid: Number.isSafeInteger(body.pid) ? body.pid : null,
          listener: body.listener === true, uia: body.uia === true,
          authenticated: body.account_ok === true, resting: body.rest === true,
        };
      }
      touchOnline(platform);
      return sendJson(res, 200, { ok: true });
    }
  };
}
