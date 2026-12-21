'use strict';

// Internal aggregate diagnostics. Never call the mutable store loader or a model.
const path = require('node:path');
const { read, facts } = require('../src/memory-restore');
const { tokens, mergeBlock, normText, validAt } = require('../src/memories');
const { ruleSignal } = require('../src/conflict-judge');

function assess(store, now = Date.now()) {
  const result = { active: 0, outsideValidity: 0, missingQuote: 0, missingMessageRef: 0,
    weakAttribution: 0, lowUse90Days: 0, similarPairs: 0, exactPairs: 0, reviewPairs: 0, blocked: {} };
  const indexes = new Map();
  for (const { scope, f } of facts(store).values()) {
    if ((f.state || 'active') !== 'active') continue;
    result.active++;
    if (!validAt(f, now)) { result.outsideValidity++; continue; }
    if (!f.quote?.trim()) result.missingQuote++;
    if (!f.msgIds?.length) result.missingMessageRef++;
    if (!f.subjectId || f.subjectId === 'unknown') result.weakAttribution++;
    const last = Math.max(Number(f.ts) || 0, Number(f.recordedAt) || 0, Number(f.lastUsedAt) || 0);
    if (last && now - last >= 90 * 86400000 && !Number(f.useCount) && Number(f.importance) < 0.25)
      result.lowUse90Days++;
    if (!indexes.has(scope)) indexes.set(scope, new Map());
    const index = indexes.get(scope);
    const terms = tokens(f.text);
    const row = { f, size: terms.size };
    const hits = new Map();
    for (const term of terms) {
      if (!index.has(term)) index.set(term, []);
      const previous = index.get(term);
      for (const other of previous) hits.set(other, (hits.get(other) || 0) + 1);
      previous.push(row);
    }
    for (const [other, overlap] of hits) {
      // Both directions of keywordScore must meet the consolidation threshold.
      if (overlap / Math.max(terms.size, other.size) < 0.55) continue;
      result.similarPairs++;
      const a = other.f;
      if (normText(a.text) === normText(f.text)) result.exactPairs++;
      const block = mergeBlock(a, f);
      if (block) result.blocked[block] = (result.blocked[block] || 0) + 1;
      const signal = ruleSignal(a.text, f.text);
      if (['state', 'number', 'negation'].includes(signal?.rule) || block === 'polarity') result.reviewPairs++;
    }
  }
  return result;
}

if (require.main === module) {
  try {
    const store = read(path.join(__dirname, '..', 'data'), 'memories.json', null);
    console.log(JSON.stringify(assess(store), null, 2));
  } catch { console.error('Cannot assess memory store'); process.exitCode = 1; }
}
module.exports = { assess };
