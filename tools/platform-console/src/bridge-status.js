/** @typedef {import('./api').ServicesState} ServicesState */
/**
 * @param {Partial<ServicesState['qqTransport'] & ServicesState['wechatBridge']> | null | undefined} state
 * @param {'qq' | 'wechat'} kind
 */
export function bridgeDisplay(state, kind) {
  const unknown = { label:'状态未知', tone:'', controllable:false };
  if (!state) return unknown;
  if (state.unverified) return { ...unknown, label:'进程归属未知' };
  if (typeof state.alive !== 'boolean' || typeof state.ready !== 'boolean' ||
      typeof state.stopFlag !== 'boolean' || typeof state.running !== 'boolean' ||
      typeof state.unverified !== 'boolean') return { ...unknown, label:'状态字段不完整，请更新控制台服务' };
  /** @param {string} label */
  const result = (label, tone = '') => ({label, tone, controllable:true});
  if (state.stopFlag) return result(state.alive ? '已暂停，进程仍在' : '已暂停');
  if (!state.alive) return state.running ? unknown : result('进程离线','bad');
  if (!state.heartbeatFresh) return result(kind === 'qq' ? '等待有效轮询' : state.initialized ? '等待有效心跳' : '等待初始化');
  if (kind === 'qq') {
    if (state.starting) return result('启动中');
    if (!state.connected) return result('上游未连接');
  } else if (!state.upstream) return result('监听或窗口未就绪');
  if (!state.authenticated || !state.ready) return result(kind === 'qq' ? '等待登录确认' : '等待账号确认');
  return result(kind === 'qq' ? '在线' : '就绪', 'ok');
}
