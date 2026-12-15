/** 全局 self 时间线：她自己的生活事实，跨群聊/私聊共享。 */
import fs from 'node:fs';

export const SELF_SCOPE = 'self:whale';

export function loadSelfItems(file) {
  try {
    const data = JSON.parse(fs.readFileSync(String(file), 'utf8')) || {};
    const items = data && data.sessions && data.sessions[SELF_SCOPE]
      ? data.sessions[SELF_SCOPE].items
      : [];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export function selfFactsBlock(file, { max = 5, maxChars = 700 } = {}) {
  const seen = new Set();
  const lines = [];
  let used = 0;
  for (const it of loadSelfItems(file)) {
    if (!it || (it.state || 'active') !== 'active') continue;
    const text = String(it.text || '').replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) continue;
    if (lines.length >= max) break;
    if (used + text.length > maxChars) break;
    seen.add(text);
    lines.push(text);
    used += text.length;
  }
  if (!lines.length) return '';
  return '【你自己的生活（延续设定）】\n'
    + '这些是你之前说过、以后要保持一致的个人生活；不是用户的话，也不要逐条复述。\n'
    + lines.map((x) => '- ' + x).join('\n');
}
