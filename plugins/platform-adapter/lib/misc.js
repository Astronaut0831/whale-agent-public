export function isSkipReply(text) {
  return /^\[?\s*skip\s*\]?$/i.test(String(text || '').trim());
}

export function pingPayload() {
  return { ok: true, plugin: 'platform-adapter' };
}
