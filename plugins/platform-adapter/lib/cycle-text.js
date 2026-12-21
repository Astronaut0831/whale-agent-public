export function formatCycleEnvelopeLine(envelope) {
  const d = new Date(Number(envelope && envelope.ts) || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const hms = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':');
  const stamp = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hms;
  const label = String(envelope && envelope.platform || 'wechat') === 'qq' ? 'QQ' : '微信';
  const chatType = envelope && envelope.chatType === 'group' ? 'group' : 'private';
  const src = chatType === 'group'
    ? '[群聊 ' + label + ' ' + String(envelope.chatId || '') + ']'
    : '[私聊 ' + label + ' ' + String(envelope.senderId || envelope.chatId || '') + ']';
  const who = String(envelope && envelope.senderName || (chatType === 'group' ? '群友' : envelope && envelope.senderId) || '对方');
  return src + ' ' + stamp + ' ' + who + '：' + String(envelope && envelope.text || '');
}

/**
 * 一轮 cycle 的 prompt：最新一条沿用原有单条 prompt（含群上下文/图片），
 * 同轮更早的消息作为“连续发送”前缀追加，保证模型看到 A、B 两条原文。
 */
/**
 * 一轮 cycle 的 prompt：最新一条沿用原有单条 prompt（含群上下文/图片），
 * 同轮更早的消息作为“连续发送”前缀追加，保证模型看到 A、B 两条原文。
 */
export function isControlText(text) {
  return /【cycle 控制】|【相关长期记忆】|【用户刚刚连续发送了|【现在要处理的新消息/.test(String(text || ''));
}

export function buildCyclePromptText(status, latestPromptText) {
  const snapshot = Array.isArray(status && status.snapshot) ? status.snapshot : [];
  if (snapshot.length <= 1) return latestPromptText;
  const earlier = snapshot.slice(0, -1).map(formatCycleEnvelopeLine);
  return '【用户刚刚连续发送了 ' + snapshot.length + ' 条消息：下面这些是较早的几条，最后一条是「现在要处理的新消息」；'
    + '请合并理解，回答最新完整的意思，不要逐条回复】\n'
    + earlier.join('\n') + '\n\n' + latestPromptText;
}

export function buildGroupHistoryBlock(lines, stamp) {
  return '【上轮之后新增的群记录（只补本会话里还没有的；之前轮次见 session；每条前面是发送时间，现在是 ' + stamp + '）】\n'
    + lines.join('\n')
    + '\n\n【现在要处理的新消息（只回应这一条；不要把背景当成对方复读）】\n'
    + '只回复当前这条，但可以参考上面的最近记录和本会话已有历史；不要因为当前背景换了就说没看到。\n';
}

export function buildQuoteRefsBlock(refs) {
  const list = (Array.isArray(refs) ? refs : []).map((x) => '[#' + x.ref + '] ' + x.name + '：' + String(x.text || '').replace(/\s+/g, ' ').slice(0, 80));
  if (!list.length) return '';
  return '\n\n【可引用消息】\n' + list.join('\n')
    + '\n（需要引用时，在回复最前面写 [引用 #qN]；引用当前消息写 [引用]；不引用就不写。只对首条气泡生效，adapter 会剥离标记。）';
}

function cleanGroupText(value) {
  return String(value || '')
    .replace(/^wxid_[A-Za-z0-9_]+:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * GUI session 可见的群记录：只保留昵称和正文，按时间正序、最新在最后，
 * 每条一块（空行分隔）。时间、平台 ID、角色标签和系统说明都不进来。
 */
export function buildCleanGroupTranscript(rows, { currentName = '', currentText = '' } = {}) {
  const lines = (Array.isArray(rows) ? rows : [])
    .filter((m) => m && m.text)
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0))
    .map((m) => {
      const name = m.role === 'assistant' ? '鲸鲸' : String(m.name || '群友');
      return name + '：' + cleanGroupText(m.text);
    });
  const current = cleanGroupText(currentText);
  if (current) lines.push(String(currentName || '群友') + '：' + current);
  return lines.join('\n\n');
}

// Current user input stays last. The history is visible but is never a recall query.
export function buildGroupCycleTranscript(history, snapshot, fallback = {}) {
  const messages = snapshot.length ? snapshot : [fallback];
  const ids = new Set(messages.map(m => String(m.messageId || '')).filter(Boolean));
  const rows = history.filter(m => !ids.has(String(m.msgId || '')))
    .map(m => ({ ...m, text: String(m.text || '').slice(0, 240) }));
  for (const m of messages.slice(0, -1)) rows.push({ name: m.senderName, text: m.text, ts: m.ts });
  const current = messages.at(-1);
  return buildCleanGroupTranscript(rows, { currentName: current.senderName, currentText: current.text });
}
