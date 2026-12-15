'use strict';

/** Read-only pruning candidate report. Never deletes. */

const fs = require('node:fs');
const path = require('node:path');

const DAY = 24 * 3600 * 1000;

function audit(file, { now = Date.now(), supersededDays = 30 } = {}) {
  const data = JSON.parse(fs.readFileSync(file || path.join(__dirname, '..', 'data', 'memories.json'), 'utf8'));
  let active = 0;
  let superseded = 0;
  let deleted = 0;
  let supersededExpired = 0;
  let deletedExpired = 0;
  for (const value of Object.values(data.sessions || {})) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) {
      if (!item) continue;
      const state = String(item.state || 'active');
      if (state === 'active') active += 1;
      else if (state === 'superseded') {
        superseded += 1;
        if (now - Number(item.stateAt || item.ts || 0) > supersededDays * DAY) supersededExpired += 1;
      } else if (state === 'deleted') {
        deleted += 1;
        if (Number(item.purgeAt) && Number(item.purgeAt) <= now) deletedExpired += 1;
      }
    }
  }
  return { active, superseded, deleted, supersededExpired, deletedExpired, candidates: supersededExpired + deletedExpired };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--memories');
  try {
    console.log(JSON.stringify(audit(i >= 0 ? args[i + 1] : undefined), null, 2));
  } catch (e) {
    console.error('prune report failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { audit };
