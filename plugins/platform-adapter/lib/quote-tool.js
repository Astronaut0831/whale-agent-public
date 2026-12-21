const textRender = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }];

export function registerQuoteTool(agentCtx, { scope, token = '', adapterUrl = 'http://127.0.0.1:8788', fetchImpl = fetch } = {}) {
  if (!agentCtx || !agentCtx.tools || !scope) return false;
  agentCtx.tools.register({
    name: 'quote_message',
    description: 'Mark one recent message to be quoted on your next reply in this chat. Call only when quoting is actually useful; if you do not call it, no quote is attached. Omit target and time to quote the current message. Use target for an exact text/sender snippet, or time for the timestamp shown in the conversation; include both when possible.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Text or sender snippet identifying the message to quote; omit for current message' },
        time: { type: 'string', description: 'Optional timestamp, e.g. 2026-12-16 02:20:15' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          quoted: {
            type: 'object',
            properties: { name: { type: 'string' }, text: { type: 'string' }, time: { type: 'string' } },
          },
        },
      },
      render: textRender,
    },
    async execute(args) {
      const r = await fetchImpl(String(adapterUrl).replace(/\/+$/, '') + '/api/quote/pending', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({ scope, target: String(args.target || ''), time: String(args.time || '') }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'quote pending HTTP ' + r.status);
      return { ok: true, quoted: d.quoted || null };
    },
  });
  return true;
}
