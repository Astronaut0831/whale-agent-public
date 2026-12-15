export function clearInboundTokens(env) {
  for (const name of Object.keys(env)) {
    if (['WHALE_WECHAT_INBOUND_TOKEN', 'WHALE_DOUYIN_INBOUND_TOKEN'].includes(name.toUpperCase())) {
      delete env[name];
    }
  }
  return env;
}
