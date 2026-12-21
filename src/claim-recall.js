'use strict';

/** Claim-based recall channel. Read-only; uses fact vectors when available. */

const { cosine } = require('./embed');
const { factIdOf, latestByFact } = require('./claim-versioning');

const B64 = 'b64:';

function norm(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, '');
}

function unpackVec(x) {
  if (!x) return null;
  if (x instanceof Float32Array) return x;
  if (Array.isArray(x)) return Float32Array.from(x);
  if (typeof x === 'string' && x.startsWith(B64)) {
    const buf = Buffer.from(x.slice(B64.length), 'base64');
    const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    return new Float32Array(copy);
  }
  return null;
}

function lexicalScore(query, value) {
  const q = norm(query);
  const v = norm(value);
  if (!q || !v) return 0;
  if (v.includes(q)) return 1;
  let hit = 0;
  for (let i = 0; i < q.length - 1; i += 1) {
    if (v.includes(q.slice(i, i + 2))) hit += 1;
  }
  return hit / Math.max(1, q.length - 1);
}

function score(query, value) {
  return lexicalScore(query, value);
}

function visible(claim, { scope = '', isMaster = false } = {}) {
  if (String(claim.status || '') !== 'active') return false;
  if (String(claim.originScope || '') === String(scope || '')) return true;
  if (isMaster && String(claim.audience || '') === 'owner') return true;
  return false;
}

// v0-shadow is written by memory-contract.toClaim from a concrete fact.
// Standalone Claims may have no materialization. Never re-enable an older
// version by filtering before latestByFact.
function lifecycleBlock(claim, fact) {
  if (!fact) return claim.extractorVersion === 'v0-shadow' ? 'missingFact' : '';
  if (fact.redactedText || fact.purgedAt || fact.state === 'deleted') return 'deleted';
  if ((fact.state || 'active') !== 'active' || fact.superseded) return 'inactive';
  if (fact.origin?.session && fact.origin.session !== claim.originScope) return 'scopeMismatch';
  return '';
}

function toItem(claim, scoreValue) {
  return {
    id: claim.id,
    text: String(claim.value || ''),
    score: scoreValue,
    state: 'active',
    claimStatus: claim.status,
    evidence: claim.evidence || [],
    originScope: claim.originScope,
    audience: claim.audience,
    polarity: claim.polarity,
    modality: claim.modality,
    conditions: Array.isArray(claim.conditions) ? claim.conditions : [],
  };
}

function recallClaims(claims, { scope = '', query = '', limit = 4, isMaster = false, factsById = new Map(), excludeModalities = [] } = {}) {
  const excluded = new Set((excludeModalities || []).map(String));
  return latestByFact(claims)
    .filter((c) => visible(c, { scope, isMaster }))
    .filter((c) => !lifecycleBlock(c, factsById.get(factIdOf(c))))
    .filter((c) => !excluded.has(String(c.modality || '')))
    .map((c) => ({ ...c, score: score(query, c.value) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Number(limit) || 4))
    .map((c) => toItem(c, c.score));
}

function recallClaimsScored(claims, {
  scope = '', query = '', limit = 4, isMaster = false, factsById = new Map(), qv = null, excludeModalities = [],
  now = Date.now(),
} = {}) {
  const excluded = new Set((excludeModalities || []).map(String));
  return latestByFact(claims)
    .filter((c) => visible(c, { scope, isMaster }))
    .filter((c) => !lifecycleBlock(c, factsById.get(factIdOf(c))))
    .filter((c) => !excluded.has(String(c.modality || '')))
    .map((claim) => {
      const fact = factsById.get(factIdOf(claim)) || {};
      const vec = unpackVec(fact.vector);
      const cos = qv && vec ? cosine(qv, vec) : 0;
      const lex = lexicalScore(query, claim.value);
      const semantic = qv && vec ? (0.7 * cos + 0.3 * lex) : lex;
      const importance = Number(fact.salience?.score ?? fact.importance);
      const imp = Number.isFinite(importance) ? importance : 0.5;
      const recorded = Number(claim.recordedAt) || Number(fact.ts) || now;
      const ageDays = Math.max(0, (now - recorded) / 86400000);
      const recency = 1 / (1 + ageDays / 30);
      const confidence = Number.isFinite(Number(claim.confidence)) ? Number(claim.confidence) : 0.5;
      const penalty = Math.min(1, Math.max(0, Number(fact.recallPenalty) || 0));
      const seen = Number(fact.provenance?.count) || 0;
      const replays = Number(fact.replayCount) || 0;
      const merged = Number(fact.provenance?.mergedTimes) || 0;
      const frequency = Math.min(1, Math.max(0, Math.log1p(seen + 2 * replays + merged) / Math.log1p(10)));
      const total = 0.55 * semantic + 0.10 * recency + 0.10 * imp + 0.05 * frequency + 0.05 * confidence - 0.10 * penalty;
      const relevant = lex > 0 || cos >= 0.45;
      return { claim, fact, cos, lex, semantic, frequency, total, relevant };
    })
    .filter((x) => x.relevant && x.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, Math.max(1, Number(limit) || 4))
    .map(({ claim, total, semantic }) => ({ ...toItem(claim, total), semantic }));
}

module.exports = { lifecycleBlock, recallClaims, recallClaimsScored, score, lexicalScore, visible, unpackVec };
