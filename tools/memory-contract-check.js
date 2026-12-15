'use strict';

/** Unified, read-only memory contract check for fact / experience / Claim / provenance. */

const path = require('node:path');
const fact = require('./memory-fact-contract');
const experience = require('./memory-experience-contract');
const claim = require('./memory-claim-audit');
const provenance = require('./memory-provenance-audit');

function aggregate({ dataDir } = {}) {
  const dir = path.resolve(String(dataDir || path.join(__dirname, '..', 'data')));
  const memoriesFile = path.join(dir, 'memories.json');
  const episodesFile = path.join(dir, 'memory-episodes.jsonl');

  const facts = fact.audit(memoriesFile);
  const experiences = experience.audit(episodesFile);
  const claims = claim.audit(memoriesFile);
  const sources = provenance.audit({ memoriesFile, episodesFile });

  const issues = [];
  if (facts.invalid) issues.push({ object: 'fact', code: 'invalid_fact', count: facts.invalid });
  if (experiences.invalid) issues.push({ object: 'experience', code: 'invalid_experience', count: experiences.invalid });
  if (experiences.duplicate) issues.push({ object: 'experience', code: 'duplicate_experience_id', count: experiences.duplicate });
  if (claims.invalid) issues.push({ object: 'claim', code: 'invalid_claim', count: claims.invalid });
  if (sources.dangling) issues.push({ object: 'provenance', code: 'dangling_episode', count: sources.dangling });

  return {
    ok: issues.length === 0,
    dataDir: dir,
    fact: { active: facts.active, invalid: facts.invalid, byIssue: facts.byIssue },
    experience: { total: experiences.total, valid: experiences.valid, invalid: experiences.invalid, duplicate: experiences.duplicate },
    claim: { active: claims.active, claims: claims.claims, invalid: claims.invalid },
    provenance: { withEpisode: sources.withEpisode, noEpisode: sources.noEpisode, dangling: sources.dangling },
    issues,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--data-dir');
  try {
    const out = aggregate({ dataDir: i >= 0 ? args[i + 1] : undefined });
    console.log(JSON.stringify(out, null, 2));
    if (!out.ok) process.exitCode = 1;
  } catch (e) {
    console.error('memory contract check failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { aggregate };
