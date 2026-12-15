const PROMISE_RE = /答应|说好|回头|晚点|明天|提醒我|等你|待会/;
const DONE_RE = /好了|不用了|完成了|搞定|结束了/;

export async function hidden(memoryFetch, scope, text, enabled, { sessionId = '', newSession = false, tainted = false } = {}) {
  if (!enabled) return [];
  if (tainted) return [];
  try {
    let d = await memoryFetch('/working/list', { scope });
    let items = (d && d.items ? d.items : []).slice(0, 5);
    if (newSession) {
      const stale = items.filter((x) => x.sessionId && x.sessionId !== sessionId);
      for (const item of stale) await memoryFetch('/working/close', { id: item.id, status: 'stale' });
      items = items.filter((x) => !stale.includes(x));
    }
    items = items.filter((x) => !x.sessionId || x.sessionId === sessionId);
    if (DONE_RE.test(String(text || ''))) {
      for (const item of items) await memoryFetch('/working/close', { id: item.id, status: 'done' });
      return [];
    }
    if (PROMISE_RE.test(String(text || ''))) {
      await memoryFetch('/working/note', { scope, sessionId, text: String(text).slice(0, 500), kind: 'promise' });
    }
    if (!items.length) return [];
    return ['【当前未完成/答应的事（只作上下文，不要逐条复述）】\n' + items.map((x) => '- ' + String(x.text || '').slice(0, 160)).join('\n')];
  } catch (e) {
    return [];
  }
}

export { PROMISE_RE, DONE_RE };
