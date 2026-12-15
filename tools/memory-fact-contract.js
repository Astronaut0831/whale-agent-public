'use strict';

/** Read-only contract check for active facts. */

const fs = require('node:fs');
const path = require('node:path');

const STATES = new Set(['active', 'superseded', 'deleted', 'merged']);
const SOURCE_STATUS = new Set(['complete', 'partial', 'legacy-missing', 'agent-unverified']);

function checkFact(item, sessionKey) {
  const issues = [];
  if (!item || typeof item !== 'object') return ['not_object'];
  if (!String(item.id || '').trim()) issues.push('missing_id');
  if (!String(item.text || '').trim()) issues.push('missing_text');
  if (!String(item.scope || sessionKey || '').trim()) issues.push('missing_scope');
  if (!STATES.has(String(item.state || 'active'))) issues.push('bad_state');
  if (item.sourceStatus && !SOURCE_STATUS.has(String(item.sourceStatus))) issues.push('bad_source_status');
  return issues;
}

function audit(file) {
  const data = JSON.parse(fs.readFileSync(file || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  const sessions = data.sessions || {};
  let active = 0;
  const byIssue = {};
  for (const [sessionKey, value] of Object.entries(sessions)) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) {
      if (!item || (item.state || 'active') !== 'active') continue;
      active += 1;
      for (const issue of checkFact(item, sessionKey)) byIssue[issue] = (byIssue[issue] || 0) + 1;
    }
  }
  const invalid = Object.values(byIssue).reduce((a, b) => a + b, 0);
  return { active, invalid, byIssue };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(audit(process.argv[2]), null, 2));
  } catch (e) {
    console.error('fact contract failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { checkFact, audit };
