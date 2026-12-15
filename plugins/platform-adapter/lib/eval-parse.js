const EVAL_TAGS = new Set([
  'lexicon', 'structure', 'generic', 'rhythm',
  'assistant', 'persona', 'relationship', 'memory',
]);
const EVAL_LABELS = ['pass', 'fail', 'borderline'];
const EXTRACT_COMMAND_RE = /^\s*(?:\[引用\]\s*)?(?:(?:wxid_[A-Za-z0-9]+|[A-Za-z0-9_]+@chatroom):\s*)?(?:@\s*(?:哦鲸鲸|鲸鲸|你)\s*)?\/([a-zA-Z]+)\b\s*([\s\S]*)$/i;

export function extractCommand(text) {
  const m = String(text || '').match(EXTRACT_COMMAND_RE);
  if (!m) return null;
  return { cmd: m[1].toLowerCase(), arg: String(m[2] || '').trim() };
}

export const EVAL_USAGE = [
  '评测命令（主人私聊）：',
  '/eval  或 /eval next  发一条待评测 case',
  '/eval 好|差|中 [一句原因]  评刚才那条',
  '/eval skip  跳过刚才那条',
  '/eval stats  统计',
  '/eval purge --all confirm  清空评测库（不可恢复）',
].join('\n');

const EVAL_QUICK_LABELS = new Map([
  ['好', 'pass'], ['pass', 'pass'], ['+', 'pass'],
  ['差', 'fail'], ['fail', 'fail'], ['-', 'fail'],
  ['中', 'borderline'], ['borderline', 'borderline'], ['?', 'borderline'],
]);

export function parseQuickEval(body) {
  const text = String(body || '').trim();
  const match = text.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const label = EVAL_QUICK_LABELS.get(match[1].toLowerCase());
  if (!label) return null;
  return { label, reason: String(match[2] || '').trim() };
}

export function parseEvalTags(raw) {
  const value = String(raw || '').trim();
  if (!value) return { error: 'tags 不能为空；格式：tags=lexicon:light,structure:heavy' };
  const tags = [];
  for (const part of value.split(/[,，]/)) {
    const text = part.trim();
    if (!text) continue;
    const match = text.match(/^([a-z]+):([a-z]+)$/);
    if (!match) {
      return { error: 'tags 不合法：' + text + '（格式 tag:light 或 tag:heavy）' };
    }
    if (!EVAL_TAGS.has(match[1])) {
      return { error: 'tags 不合法：' + text + '（tag 只认 lexicon/structure/generic/rhythm/assistant/persona/relationship/memory）' };
    }
    if (match[2] !== 'light' && match[2] !== 'heavy') {
      return { error: 'tags 不合法：' + text + '（severity 只认 light / heavy）' };
    }
    tags.push({ tag: match[1], severity: match[2] });
  }
  if (!tags.length) return { error: 'tags 不能为空；格式：tags=lexicon:light,structure:heavy' };
  return { tags };
}

/**
 * 解析 `/eval <caseId> pass|fail|borderline ...` 的剩余参数。
 * reason= 取本行剩余全文（可含空格），因此其它参数要写在 reason 之前。
 */
export function parseEvalRatingArgs(text) {
  let rest = String(text || '').trim();
  const head = rest.match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!head) return { error: EVAL_USAGE };
  const caseId = head[1];
  rest = String(head[2] || '').trim();

  const labelMatch = rest.match(/^(pass|fail|borderline)(?=\s|$)/i);
  if (!labelMatch) return { error: 'label 只认 pass / fail / borderline。' };
  const label = labelMatch[1].toLowerCase();
  rest = rest.slice(labelMatch[0].length).trim();

  const aiTags = [];
  let aiLike = 'none';
  let warmth = 'unknown';
  let blocking = false;
  let reason = '';

  while (rest) {
    if (/^reason=/i.test(rest)) {
      reason = rest.replace(/^reason=/i, '').trim();
      if ((reason.startsWith('"') && reason.endsWith('"'))
        || (reason.startsWith('“') && reason.endsWith('”'))) {
        reason = reason.slice(1, -1).trim();
      }
      rest = '';
      break;
    }
    const match = rest.match(/^([a-zA-Z]+)=(?:"([^"]*)"|'([^']*)'|(\S+))/);
    if (!match) {
      return { error: '不认识的参数：' + rest.split(/\s+/)[0] + '；' + EVAL_USAGE.split('\n')[0] };
    }
    const key = match[1].toLowerCase();
    const value = match[2] !== undefined ? match[2] : match[3] !== undefined ? match[3] : match[4];
    rest = rest.slice(match[0].length).trim();

    if (key === 'tags') {
      const parsed = parseEvalTags(value);
      if (parsed.error) return parsed;
      aiTags.push(...parsed.tags);
    } else if (key === 'ailike') {
      const value2 = String(value || '').toLowerCase();
      if (!['none', 'light', 'heavy'].includes(value2)) {
        return { error: 'aiLike 只认 none / light / heavy。' };
      }
      aiLike = value2;
    } else if (key === 'warmth') {
      const value2 = String(value || '').toLowerCase();
      if (!['preserved', 'reduced', 'unknown'].includes(value2)) {
        return { error: 'warmth 只认 preserved / reduced / unknown。' };
      }
      warmth = value2;
    } else if (key === 'blocking') {
      const value2 = String(value || '').toLowerCase();
      if (value2 !== 'true' && value2 !== 'false') {
        return { error: 'blocking 只认 true / false。' };
      }
      blocking = value2 === 'true';
    } else {
      return { error: '不认识的参数：' + key + '=…' };
    }
  }

  if (!EVAL_LABELS.includes(label)) return { error: 'label 只认 pass / fail / borderline。' };
  return { caseId, label, aiLike, aiTags, warmth, blocking, reason };
}
