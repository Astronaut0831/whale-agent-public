'use strict';

/**
 * Read-only attribution audit for active facts.
 * Never mutates memories or facts.
 */

const fs = require('node:fs');
const path = require('node:path');

function loadActive(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sessions = data.sessions || {};
  const rows = [];
  for (const [sessionKey, value] of Object.entries(sessions)) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) {
      if (!item || (item.state || 'active') !== 'active') continue;
      rows.push({ item, scope: String(item.scope || sessionKey) });
    }
  }
  return rows;
}

function audit(file) {
  const rows = loadActive(file || path.join(__dirname, '..', 'data', 'memories.json'));
  const byScope = {};
  let missingSubject = 0;
  let missingAudience = 0;
  let groupOwnerAbout = 0;
  let legacySource = 0;
  for (const { item, scope } of rows) {
    const group = /:g:/.test(scope) || /chatroom$/.test(scope);
    byScope[scope] = byScope[scope] || { active: 0, missingSubject: 0, missingAudience: 0, groupOwnerAbout: 0 };
    const bucket = byScope[scope];
    bucket.active += 1;
    if (!String(item.subjectId || '').trim()) { missingSubject += 1; bucket.missingSubject += 1; }
    if (!String(item.audience || '').trim()) { missingAudience += 1; bucket.missingAudience += 1; }
    if (group && String(item.about || '') === 'user' && !String(item.subjectId || '').trim()) {
      groupOwnerAbout += 1;
      bucket.groupOwnerAbout += 1;
    }
    if (String(item.sourceStatus || '') === 'legacy-missing') legacySource += 1;
  }
  return {
    active: rows.length,
    missingSubject,
    missingAudience,
    groupOwnerAbout,
    legacySource,
    byScope: Object.entries(byScope).sort((a, b) => b[1].active - a[1].active).slice(0, 15).map(([scope, v]) => ({ scope, ...v })),
  };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(audit(process.argv[2]), null, 2));
  } catch (e) {
    console.error('attribution audit failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { audit };
