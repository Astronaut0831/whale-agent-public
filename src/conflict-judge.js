'use strict';

/** Rule prefilter + optional free LLM arbitration; never supersedes facts. */

const memories = require('./memories');
const conflictStore = require('../tools/conflict-store');

const STATE_NEW = /(还没|准备|计划|打算|下周|明天|将要|待办)/;
const STATE_DONE = /(已经|考完|做完|结束|取消|过去|完成)/;
const NEG = /(不是|不喜欢|没在|没有|不打算|不想|不去)/;

function numberDiff(a, b) {
  const na = (String(a).match(/\d+/g) || []).join(',');
  const nb = (String(b).match(/\d+/g) || []).join(',');
  return Boolean(na && nb && na !== nb);
}

function ruleSignal(oldText, newText) {
  const overlap = memories.keywordScore(oldText, newText);
  const min = Math.min(overlap, memories.keywordScore(newText, oldText));
  if (numberDiff(oldText, newText)) return { rule: 'number', confidence: 0.65 };
  if (((STATE_NEW.test(oldText) && STATE_DONE.test(newText)) || (STATE_DONE.test(oldText) && STATE_NEW.test(newText))) && min >= 0.2) {
    return { rule: 'state', confidence: 0.7 };
  }
  if (NEG.test(oldText) !== NEG.test(newText) && min >= 0.35) return { rule: 'negation', confidence: 0.65 };
  if (min < 0.35) return null;
  if (min >= 0.7) return { rule: 'high-overlap', confidence: 0.5 };
  return null;
}

function parseJson(raw) {
  const text = String(raw || '');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const d = JSON.parse(m[0]);
    if (!['conflict', 'complement', 'uncertain'].includes(String(d.relation))) return null;
    return { relation: String(d.relation), reason: String(d.reason || '').slice(0, 200) };
  } catch { return null; }
}

async function judgePair({ oldText, newText, config, fetchImpl = fetch }) {
  const judge = (config && config.memory && config.memory.conflictJudge) || {};
  if (!judge.enabled || !judge.apiKey) return null;
  const u = String(judge.baseUrl || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '') + '/chat/completions';
  const prompt = '判断两条长期事实的关系。只输出 JSON：'
    + '{"relation":"conflict|complement|uncertain","reason":"不超过20字"}。'
    + 'conflict=不能同时为真或后者取代前者；complement=可同时成立；uncertain=无法判断。'
    + '\n旧事实：' + String(oldText || '').slice(0, 300)
    + '\n新事实：' + String(newText || '').slice(0, 300);
  const body = JSON.stringify({
    model: judge.model || 'glm-5.3-flash',
    messages: [
      { role: 'system', content: '你是记忆冲突判定器，只输出 JSON。' },
      { role: 'user', content: prompt },
    ],
    max_tokens: Math.max(256, Number(judge.maxTokens) || 1024),
    temperature: 0,
  });
  const r = await fetchImpl(u, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + judge.apiKey },
    body,
    signal: AbortSignal.timeout(Math.max(1000, Number(judge.timeoutMs) || 15000)),
  });
  if (!r.ok) throw new Error('judge HTTP ' + r.status);
  const data = await r.json();
  const raw = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return parseJson(raw);
}

async function queueConflicts({ dataDir, scope, newTexts = [], config = {}, fetchImpl = fetch, maxPairs = 2 } = {}) {
  const judgeCfg = (config.memory && config.memory.conflictJudge) || {};
  if (!judgeCfg.enabled) return 0;
  memories.setDataDir(dataDir);
  const active = memories.listFacts(scope);
  let queued = 0;
  for (const text of newTexts) {
    const current = active.find((x) => x.text === text);
    if (!current) continue;
    let pairs = 0;
    for (const old of active) {
      if (pairs >= maxPairs) break;
      if (!old.text || old.text === text) continue;
      if (current.subjectId && old.subjectId && current.subjectId !== old.subjectId) continue;
      const signal = ruleSignal(old.text, text);
      if (!signal) continue;
      pairs += 1;
      let verdict = null;
      try { verdict = await judgePair({ oldText: old.text, newText: text, config, fetchImpl }); } catch { /* skip without judge */ }
      if (!verdict) continue;
      const relation = verdict.relation;
      if (relation === 'complement') continue;
      conflictStore.propose(dataDir, {
        scope,
        oldText: old.text,
        newText: text,
        subjectId: current.subjectId || '',
        rule: signal.rule,
        relation,
        reason: verdict.reason,
        judge: 'glm',
        confidence: 0.8,
      });
      queued += 1;
    }
  }
  return queued;
}

async function queueExistingConflicts({ dataDir, scope, config = {}, fetchImpl = fetch, maxPairs = 6 } = {}) {
  const judgeCfg = (config.memory && config.memory.conflictJudge) || {};
  if (!judgeCfg.enabled) return 0;
  memories.setDataDir(dataDir);
  const active = memories.listFacts(scope).filter((x) => x && x.text);
  let queued = 0;
  let pairs = 0;
  for (let i = 0; i < active.length && pairs < maxPairs; i += 1) {
    for (let j = i + 1; j < active.length && pairs < maxPairs; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.subjectId && b.subjectId && a.subjectId !== b.subjectId) continue;
      const signal = ruleSignal(a.text, b.text);
      if (!signal) continue;
      pairs += 1;
      let verdict = null;
      try { verdict = await judgePair({ oldText: a.text, newText: b.text, config, fetchImpl }); } catch { /* skip without judge */ }
      if (!verdict) continue;
      const relation = verdict.relation;
      if (relation === 'complement') continue;
      conflictStore.propose(dataDir, {
        scope, oldText: a.text, newText: b.text,
        subjectId: a.subjectId || b.subjectId || '', rule: signal.rule,
        relation, reason: verdict.reason,
        judge: 'glm', confidence: 0.8,
      });
      queued += 1;
    }
  }
  return queued;
}

module.exports = { ruleSignal, parseJson, judgePair, queueConflicts, queueExistingConflicts };
