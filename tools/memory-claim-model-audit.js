'use strict';

/** Read-only audit: map active facts to Claim model and count eligibility. */

const fs = require('node:fs');
const path = require('node:path');
const { toClaim } = require('../src/memory-contract');
const { validateClaim } = require('../src/memory-claim-model');

function claimFromFact(fact) {
  const claim = toClaim(fact);
  claim.audience = String(fact.audience || 'scope');
  claim.evidence = fact.quote ? [{
    quote: String(fact.quote).slice(0, 240),
    episodeId: String(fact.episodeId || ''),
    msgIds: Array.isArray(fact.msgIds) ? fact.msgIds : [],
  }] : [];
  return claim;
}

function audit(file) {
  const data = JSON.parse(fs.readFileSync(file || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  let active = 0;
  let claims = 0;
  let eligible = 0;
  const byIssue = {};
  for (const value of Object.values(data.sessions || {})) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const fact of items) {
      if (!fact || (fact.state || 'active') !== 'active') continue;
      active += 1;
      const claim = claimFromFact(fact);
      claims += 1;
      const issues = validateClaim(claim);
      if (!issues.length) eligible += 1;
      for (const issue of issues) byIssue[issue] = (byIssue[issue] || 0) + 1;
    }
  }
  return { active, claims, eligible, ineligible: claims - eligible, byIssue };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--memories');
  try {
    console.log(JSON.stringify(audit(i >= 0 ? args[i + 1] : undefined), null, 2));
  } catch (e) {
    console.error('claim model audit failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { claimFromFact, audit };
