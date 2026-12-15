'use strict';

/** 把旧 digest 写入的 fact 标记为 legacy，不删除、不改变 active 状态。 */

const fs = require('node:fs');
const path = require('node:path');

function markLegacyFacts(file, { apply = false } = {}) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  const sessions = raw.sessions || {};
  const scopes = {};
  let total = 0;
  for (const [scope, sess] of Object.entries(sessions)) {
    for (const it of (sess.items || [])) {
      if (it.source !== '摘要') continue;
      total += 1;
      scopes[scope] = (scopes[scope] || 0) + 1;
      if (apply) {
        it.legacySource = '摘要';
        it.source = 'legacy-digest';
        it.legacy = true;
        it.legacyAt = Date.now();
      }
    }
  }
  if (apply && total) {
    const backup = file + '.before-legacy-mark-' + Date.now();
    fs.copyFileSync(file, backup);
    fs.writeFileSync(file, JSON.stringify(raw, null, 1), 'utf8');
    return { total, scopes, backup };
  }
  return { total, scopes, backup: '' };
}

if (require.main === module) {
  const apply = process.argv.includes('--apply');
  const file = path.join(__dirname, '..', 'data', 'memories.json');
  const result = markLegacyFacts(file, { apply });
  console.log(JSON.stringify({ apply, ...result }, null, 1));
}
module.exports = { markLegacyFacts };
