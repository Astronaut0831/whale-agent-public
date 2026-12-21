'use strict';

// No store loaders, embedding services, model calls or writes.
const fs = require('node:fs');
const path = require('node:path');
const { toClaim } = require('../src/memory-contract');
const { recallClaimsScored, lexicalScore } = require('../src/claim-recall');
const { factIdOf, latestByFact } = require('../src/claim-versioning');
const { validAt, audienceAllows, rankAudiencePool, timeWindowOf, timeMatchOf } = require('../src/memories');
const { offlineClaim, hit } = require('./memory-ab-eval');

const modes = ['baseline', 'validity', 'time', 'evidence', 'lexical', 'gate', 'combined', 'anchored', 'event'];
const fixture = path.join(__dirname, 'fixtures', 'memory-pairs.jsonl');
function lines(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(x => x.trim()).map(JSON.parse);
}
function timestamp(value) {
  const time = typeof value === 'number' ? value : Date.parse(value);
  if (!(time > 0)) throw new Error('Invalid time anchor');
  return time;
}

function prepare(group) {
  const facts = group.facts.map(f => {
    const ts = timestamp(f.validFrom);
    return { state: 'active', ...f, origin: { session: f.scope || group.scope }, ts,
      validFrom: ts, validTo: f.validTo ? timestamp(f.validTo) : 0,
      recordedAt: f.recordedAt ? timestamp(f.recordedAt) : ts };
  });
  return { factsById: new Map(facts.map(f => [f.id, f])), claims: facts.map(f => toClaim(f)) };
}

// A time window constrains events. asOf selects a valid state, using today's
// knowledge (including late corrections), not what the system knew back then.
function retrieve(mode, claims, options, { asOf, subjectId, anchored = true } = {}) {
  const { query, scope, factsById, isMaster, limit, now } = options;
  const event = mode === 'event';
  const dated = /\d{4}[-年]\d{1,2}[-月]\d{1,2}/.test(query);
  const last = event && anchored && !asOf && /上次|上一次/.test(query);
  const temporal = (event && (anchored || dated)) || mode === 'time' || mode === 'combined' || (mode === 'anchored' && anchored);
  const validity = event || temporal || mode === 'validity' || mode === 'anchored';
  const gate = mode === 'gate' || mode === 'combined';
  const win = temporal && !asOf ? timeWindowOf(query, now) : null;
  if (event && !asOf && dated && !win) return [];
  const topic = last ? query.replace(/上次|上一次/g, '').trim() : query;
  if (last && topic.length < 2) return [];
  const occurred = f => Number(f?.episode?.at || f?.validFrom || 0);
  function accept(f, value, quote, modality, subject) {
    if (validity && !asOf && f && !validAt(f, now)) return false;
    if (event && subjectId && subject !== subjectId) return false;
    if (event && (last || win || asOf)) {
      if (!quote || modality !== 'asserted' || lexicalScore(topic, value) <= 0) return false;
      if (!asOf && (!(occurred(f) > 0) || occurred(f) > now || f.recordedAt > now)) return false;
    }
    if (win && !timeMatchOf(event ? { validFrom: occurred(f) } : f, now, win)) return false;
    if ((gate || mode === 'evidence' || mode === 'anchored')
      && (!quote || modality !== 'asserted' || (subjectId && subject !== subjectId))) return false;
    return !(gate || mode === 'lexical') || lexicalScore(query, value) >= 0.20;
  }
  if (asOf) {
    const chat = scope.split(':')[1] === 'g' ? 'group' : 'private';
    const pool = [...factsById.values()].filter(f => validAt(f, asOf)
      && audienceAllows(f, scope, chat, isMaster, false)
      && accept(f, f.text, f.quote?.trim(), f.modality || 'asserted', f.subjectId));
    return rankAudiencePool(pool, { text: query, key: scope, topK: limit, now: asOf }).hit;
  }
  // Collapse versions before filtering so a rejected correction cannot expose its predecessor.
  const candidates = latestByFact(claims).filter(c => accept(factsById.get(factIdOf(c)), c.value,
    c.evidence?.some(e => e.quote?.trim()), c.modality, c.subjectId));
  if (!last) return recallClaimsScored(candidates, options);
  // Rank only visible, live rows. Compare event times after matching the topic,
  // before cutting to top K. Late ingestion must not win by write timestamp.
  const ranked = recallClaimsScored(candidates, { ...options, query: topic, limit: candidates.length });
  const dates = new Map(candidates.map(c => [c.id, occurred(factsById.get(factIdOf(c)))]));
  let best = 0;
  for (const row of ranked) best = Math.max(best, row.semantic);
  const relevant = ranked.filter(row => row.semantic >= best * 0.78);
  let newest = 0;
  for (const row of relevant) newest = Math.max(newest, dates.get(row.id));
  return relevant.filter(row => dates.get(row.id) === newest).slice(0, limit);

}

function evaluate(groups, answers = []) {
  const seen = new Set();
  const keys = new Set();
  const supplied = new Map();
  for (const a of answers) {
    const key = JSON.stringify([a.mode, a.id]);
    if (supplied.has(key) || typeof a.answer !== 'string' || typeof a.abstained !== 'boolean')
      throw new Error('Invalid or duplicate answer');
    supplied.set(key, a);
  }
  const results = {};
  for (const group of groups) {
    const { split, conversationId, questions } = group;
    if (!['dev', 'holdout'].includes(split) || !group.scope || questions.length < 2) throw new Error('Invalid group');
    for (const id of [conversationId, ...group.facts.map(f => f.id)]) {
      if (!id || seen.has(id)) throw new Error('Missing or repeated conversation/fact ID');
      seen.add(id);
    }
    const { claims, factsById } = prepare(group);
    const now = timestamp(group.now);
    results[split] ??= {};
    for (const q of questions) {
      if (!q.id || keys.has(q.id) || !q.query || (q.expectNone ? q.expectAny || q.factId :
        !q.expectAny?.length || !factsById.has(q.factId))) throw new Error('Invalid or duplicate question');
      keys.add(q.id);
      const options = { scope: q.scope || group.scope, query: q.query, now, limit: 3, factsById, isMaster: false };
      const asOf = q.asOf ? timestamp(q.asOf) : 0;
      for (const mode of modes) {
        const r = results[split][mode] ??= { positives: 0, evidence: 0, hitAt3: 0, controls: 0, controlHits: 0,
          staleCases: 0, staleHits: 0, negatives: 0, falseReturns: 0, protectedCases: 0, protectedReturns: 0, protectedHits: 0,
          forbiddenCases: 0, forbiddenHits: 0, answers: 0, correct: null };
        const items = retrieve(mode, claims, options, { asOf, subjectId: q.subjectId });
        if (q.expectNone) {
          r.negatives++;
          if (items.length) r.falseReturns++;
          if (q.protected) {
            r.protectedCases++;
            if (items.length) r.protectedReturns++;
            if (hit(items, q.forbiddenAny)) r.protectedHits++;
          }
        } else {
          r.positives++;
          if (factsById.get(q.factId).quote?.trim()) r.evidence++;
          const found = items.some(i => i.id === (asOf ? q.factId : 'clm_' + q.factId) && hit([i], q.expectAny));
          if (found) r.hitAt3++;
          if (q.control) { r.controls++; if (found) r.controlHits++; }
        }
        if (q.staleAny?.length) { r.staleCases++; if (hit(items, q.staleAny)) r.staleHits++; }
        if (q.forbiddenAny?.length) { r.forbiddenCases++; if (hit(items, q.forbiddenAny)) r.forbiddenHits++; }
        const key = JSON.stringify([mode, q.id]);
        const a = supplied.get(key);
        if (!a) continue;
        supplied.delete(key);
        r.answers++;
        const answer = [{ text: a.answer }];
        const ok = q.expectNone ? a.abstained : !a.abstained && hit(answer, q.expectAny);
        r.correct = (r.correct || 0) + Number(ok && !hit(answer, q.forbiddenAny) && !hit(answer, q.staleAny));
      }
    }
  }
  if (supplied.size) throw new Error('Unknown question or mode');
  return results;
}

function local(file, dir) {
  const cases = lines(file);
  const { sessions } = JSON.parse(fs.readFileSync(path.join(dir, 'memories.json'), 'utf8'));
  const claims = lines(path.join(dir, 'memory-claims.jsonl'));
  const now = Date.now();
  return Object.fromEntries(modes.map(mode => [mode, offlineClaim(cases, sessions, claims,
    (rows, options, c) => retrieve(mode, rows, { ...options, now: c.now ? timestamp(c.now) : now },
      { anchored: !!c.now, subjectId: c.subjectId }))]));
}

if (require.main === module) {
  try {
    const [flag, file] = process.argv.slice(2);
    if (flag && (!file || !['--answers', '--local'].includes(flag))) throw new Error('Invalid arguments');
    const out = flag === '--local' ? local(file, path.join(__dirname, '..', 'data'))
      : evaluate(lines(fixture), file ? lines(file) : []);
    console.log(JSON.stringify(out, null, 2));
  } catch { console.error('Replay failed. Check input formats, IDs and time anchors.'); process.exitCode = 1; }
}
module.exports = { evaluate, retrieve, lines, fixture };
