const EVAL_TAGS = new Set([
  'lexicon', 'structure', 'generic', 'rhythm',
  'assistant', 'persona', 'relationship', 'memory',
]);

export function clipEvalText(value, limit) {
  const text = String(value == null ? '' : value).trim();
  if (text.length <= limit) return text;
  return text.slice(0, limit) + '…（已截断，全文只在本地）';
}

/** 私聊发送格式：不显示 id/version；用户只回 /eval 好|差|中。 */
export function formatEvalCase(item) {
  const lines = ['【评测】', '意图：' + (item.intent || '未知')];
  if (item.context) lines.push('上下文：' + clipEvalText(item.context, 300));
  lines.push('输入：' + clipEvalText(item.input, 800));
  lines.push('鲸鲸：' + clipEvalText(item.response, 800));
  lines.push('回复：/eval 好｜/eval 差｜/eval 中（可加一句原因）');
  return lines.join('\n');
}

export function formatQuickEvalRating(item, label, reason) {
  const word = label === 'pass' ? '好' : label === 'fail' ? '差' : '中';
  return [
    '已记录：' + word + '。',
    reason ? '原因：' + clipEvalText(reason, 200) : '',
    '下一条：/eval next',
  ].filter(Boolean).join('\n');
}

/** 统计从 listCases() 派生：byTag/blocking/最旧最新都不在 fish-eval.stats() 契约里。 */
export function summarizeEvalCases(items) {
  const counts = { total: items.length, rated: 0, pending: 0, skipped: 0 };
  const byLabel = { pass: 0, fail: 0, borderline: 0 };
  const byTag = new Map();
  let blocking = 0;
  let oldest = '';
  let newest = '';
  for (const item of items) {
    const createdAt = String(item.createdAt || '');
    if (createdAt) {
      if (!oldest || createdAt < oldest) oldest = createdAt;
      if (!newest || createdAt > newest) newest = createdAt;
    }
    if (item.status === 'rated') {
      counts.rated += 1;
      const rating = item.rating || {};
      if (Object.prototype.hasOwnProperty.call(byLabel, rating.label)) byLabel[rating.label] += 1;
      if (rating.blocking === true) blocking += 1;
      for (const tag of Array.isArray(rating.aiTags) ? rating.aiTags : []) {
        if (!tag || !EVAL_TAGS.has(tag.tag)) continue;
        if (!byTag.has(tag.tag)) byTag.set(tag.tag, { light: 0, heavy: 0 });
        const bucket = byTag.get(tag.tag);
        if (tag.severity === 'light' || tag.severity === 'heavy') bucket[tag.severity] += 1;
      }
    } else if (item.status === 'skipped') {
      counts.skipped += 1;
    } else {
      counts.pending += 1;
    }
  }
  return { counts, byLabel, byTag, blocking, oldest, newest };
}

export function formatEvalStats(items) {
  const { counts, byLabel, byTag, blocking, oldest, newest } = summarizeEvalCases(items);
  const tagLine = byTag.size
    ? [...byTag.entries()].map(([tag, n]) => tag + ' ' + (n.light + n.heavy)
      + '（light ' + n.light + ' / heavy ' + n.heavy + '）').join('｜')
    : '无';
  return [
    '评测统计',
    '总数 ' + counts.total + '｜已评 ' + counts.rated + '｜待评 ' + counts.pending + '｜跳过 ' + counts.skipped,
    'label：pass ' + byLabel.pass + ' / fail ' + byLabel.fail + ' / borderline ' + byLabel.borderline,
    'tag：' + tagLine,
    'blocking：' + blocking,
    '时间：最早 ' + (oldest ? oldest.slice(0, 10) : '无') + '｜最新 ' + (newest ? newest.slice(0, 10) : '无'),
  ].join('\n');
}

export function formatEvalList(items) {
  const counts = summarizeEvalCases(items).counts;
  const header = '评测 case：共 ' + counts.total + '｜已评 ' + counts.rated
    + '｜待评 ' + counts.pending + '｜跳过 ' + counts.skipped;
  if (!items.length) return header + '\n（评测库是空的）';
  return [header, ...items.map((item) => item.id + ' [' + item.status + ']')].join('\n');
}

export function formatEvalRatingConfirm(rating) {
  const lines = ['已记录 ' + rating.caseId + '：' + rating.label];
  if (rating.aiTags.length) {
    lines.push('标签：' + rating.aiTags.map((tag) => tag.tag + ':' + tag.severity).join('，'));
  }
  lines.push('aiLike：' + rating.aiLike + '｜warmth：' + rating.warmth + '｜blocking：' + rating.blocking);
  if (rating.reason) lines.push('原因：' + rating.reason);
  return lines.join('\n');
}
