'use strict';

const { decide, abstain, norm, matchesTopic, evidenceMode } = require('./memory-evidence');
const { readFacts } = require('./memory-write');
const { read } = require('./memory-restore');
const { latestByFact, factIdOf } = require('./claim-versioning');
const { lifecycleBlock } = require('./claim-recall');
const { validAt, audienceAllows } = require('./memories');

const { cleanUserText } = require('./clean-user-text');

// Old fact passes sometimes assigned the last batch timestamp to every row.
// Resolve only exact, unique evidence in complete previews. Never hydrate archives.
function resolveLegacy(facts, episodes, scope) {
  const sources = new Map();
  for (const ep of episodes) {
    if (!ep?.id || ep.scope !== scope) continue;
    sources.set(ep.id, sources.has(ep.id) ? null : ep);
  }
  return facts.map(f => {
    if (f.evidenceSide || f.source !== 'fact-pass' || !f.quote || !f.quoteVerified) return f;
    const ep = sources.get(f.episodeId);
    if (!ep || ep.episodeOnly || ep.extractionStatus === 'skipped' || ep.userPreviewTruncated || ep.assistantPreviewTruncated) return f;
    const user = cleanUserText(ep.user);
    const assistant = String(ep.assistant || '');
    if (user.includes(f.quote) === assistant.includes(f.quote)) return f;
    const side = user.includes(f.quote) ? 'user' : 'assistant';
    if (f.speaker !== (side === 'user' ? 'owner' : 'whale')) return f;
    return { ...f, evidenceSide: side, episode: { ...f.episode, at: ep.ts },
      modality: evidenceMode(side === 'user' ? user : assistant, f.modality) };
  });
}

function decision(dir, { scope, isOwnerScope, intent, query, asOf, viewerKey }) {
  if (!isOwnerScope || scope.includes(':g:')) return abstain();
  const at = asOf || Date.now();
  const topic = norm(query);
  if (topic.length < 2 || topic.length > 40) return abstain();
  const rows = (readFacts(dir).sessions[scope]?.items || []).filter(f => matchesTopic(f, topic));
  if (!rows.length) return abstain();
  const claims = read(dir, 'memory-claims.jsonl', [], true);
  const latest = new Map(latestByFact(claims).map(c => [factIdOf(c), c]));
  const excludedEpisodes = new Set();
  for (const name of ['episode-presence-members.jsonl', 'episode-presence-index.jsonl']) {
    for (const row of read(dir, name, [], true)) {
      if (!Array.isArray(row.memberKeys)) continue;
      if (!viewerKey || !row.memberKeys.includes(viewerKey)) excludedEpisodes.add(row.episodeId);
    }
  }
  const facts = rows.filter(f => {
    if (f.origin?.session !== scope || f.episode?.session !== scope || !validAt(f, at)
      || (!asOf && (f.state !== 'active' || f.superseded))
      || !['active', 'superseded'].includes(f.state)
      || !['owner', 'scope', 'self'].includes(f.audience)
      || !audienceAllows(f, scope, 'private', false, isOwnerScope)
      || !['', 'normal', 'private'].includes(f.sensitivity || '')) return false;
    if (excludedEpisodes.has(f.episodeId)) return false;
    if (!claims.length) return true;
    const c = latest.get(f.id);
    if (!c || c.originScope !== scope || c.audience !== f.audience || c.subjectId !== f.subjectId
      || c.sourceActorId !== f.speaker || c.modality !== f.modality || c.value !== f.text
      || !['normal', 'private'].includes(c.sensitivity) || !c.evidence?.some(e => e.episodeId === f.episodeId && e.quote === f.quote)) return false;
    if (asOf && f.state === 'superseded') return ['active', 'superseded'].includes(c.status);
    return c.status === 'active' && !lifecycleBlock(c, f);
  });
  const resolved = facts.some(f => !f.evidenceSide && f.source === 'fact-pass')
    ? resolveLegacy(facts, read(dir, 'memory-episodes.jsonl', [], true), scope) : facts;
  return decide({ intent, query, facts: resolved, asOf: at });
}

module.exports = { decision, resolveLegacy };
