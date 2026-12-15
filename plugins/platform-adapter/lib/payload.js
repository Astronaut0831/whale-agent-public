export function isSyntheticGuiInput(payload = {}, { deliver = true } = {}) {
  const chatId = String(payload.chat_id || payload.chatId || '');
  const messageId = String(payload.msg_id || payload.msgId || '');
  if (deliver === false) return true;
  return chatId === 'gui' && !messageId;
}

export function taskChatType(payload = {}) {
  const t = String(payload.chat_type || payload.chatType || '').toLowerCase();
  return t === 'group' || t === '群' ? 'group' : 'private';
}
