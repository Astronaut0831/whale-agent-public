'use strict';

const intents = ['preference', 'task', 'attribution', 'mood'];

function evidenceMode(source, mode) {
  if (mode && mode !== 'asserted') return mode;
  if (/开玩笑|说笑|逗你|玩梗/.test(source)) return 'joking';
  if (/如果|假如|假设|要是|比如说/.test(source)) return 'hypothetical';
  if (/听说|转述|据说|[^我]说|[“「『"]/.test(source)) return 'quoted';
  if (/可能|不确定|也许|好像|没准|[?？]|[吗么吧]$/.test(source)) return 'uncertain';
  return 'asserted';
}

const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '').replace(/[。！!，,]+$/, '');
const day = at => Math.floor((at + 8 * 3600000) / 86400000);
const empty = (action, reason) => ({ action, reason, items: [] });
const abstain = () => empty('abstain', 'insufficient_evidence');

function matchesTopic(f, topic) {
  return norm(f.quote).includes(topic) && norm(f.text).includes(topic);
}

function classify(intent, topic, f, at, asOf) {
  const quote = norm(f.quote);
  if (!matchesTopic(f, topic)) return;
  const mode = evidenceMode(quote, f.modality);
  if (intent === 'attribution') {
    if (mode === 'quoted') return 'reported';
    if (mode === 'asserted') return 'direct';
    return;
  }
  if (mode !== 'asserted' || f.subjectId !== 'owner' || f.speaker !== 'owner') return;
  // Match the entire source clause. Never pair a verb with a different object.
  const s = quote.replace(/^我/, '');
  if (intent === 'preference' && s.endsWith(topic)) {
    const verb = s.slice(0, -topic.length).replace(/^(现在|已经|最近|改成|还是|又)/, '');
    if (/^(不再喜欢|不喜欢|讨厌|不爱)$/.test(verb)) return 'dislikes';
    if (/^(很喜欢|喜欢|偏爱|爱)$/.test(verb) && f.polarity !== 'negative') return 'likes';
  }
  if (intent === 'task') {
    const verb = s.replace(/^(现在|已经|今天)/, '');
    if (verb === '还没完成' + topic || verb === topic + '还没完成') return 'pending';
    if (['计划', '准备', '打算'].some(v => verb === v + topic)) return 'planned';
    if (['完成', '完成了'].some(v => verb === v + topic) || [topic + '完成了', topic + '已完成'].includes(verb)) return 'completed';
    if (['取消', '取消了'].some(v => verb === v + topic) || verb === topic + '已取消') return 'cancelled';
  }
  if (intent === 'mood' && day(at) === day(asOf) && /^(开心|难过|焦虑|紧张|疲惫|生气|低落)$/.test(topic)
    && /^(今天|现在|这会儿|刚刚)(心情)?(很|有点)?$/.test(s.slice(0, -topic.length)) && s.endsWith(topic)) return 'temporary';
}

function decide({ intent, query, facts, asOf }) {
  const topic = norm(query);
  if (topic.length < 2 || topic.length > 40 || !intents.includes(intent)) return abstain();
  const hits = [];
  for (const f of facts) {
    const at = Number(f.episode?.at);
    if (!Number.isSafeInteger(at) || at <= 0 || at > asOf || !f.episodeId || !f.quoteVerified
      || f.sourceStatus !== 'complete' || !f.modality || !f.msgIds?.includes(f.episodeId)
      || !((f.speaker === 'owner' && f.evidenceSide === 'user')
        || (f.speaker === 'whale' && f.evidenceSide === 'assistant'))) continue;
    const state = classify(intent, topic, f, at, asOf);
    if (state) hits.push({ at, state, speaker: f.speaker, changed: /^(我)?(现在|已经|改成|又|不再)/.test(norm(f.quote)) });
  }
  if (!hits.length) return abstain();
  hits.sort((a, b) => b.at - a.at);
  const { at, state, speaker } = hits[0];
  const conflict = hits.filter(h => h.state !== state || h.speaker !== speaker);
  if (conflict.length && (intent === 'attribution' || conflict[0].at === at ||
    (intent === 'preference' && !hits.some(h => h.changed && h.at > conflict[0].at)))) {
    return empty('clarify', 'conflicting_evidence');
  }
  return { action: 'recall', reason: 'supported', items: [{ state, speaker, at }] };
}

module.exports = { norm, matchesTopic, intents, evidenceMode, decide, abstain };
