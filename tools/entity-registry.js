'use strict';

/** Read-only Entity/Predicate registry v0. Never mutates memory. */

const fs = require('node:fs');
const path = require('node:path');

function buildRegistry({ memoriesFile } = {}) {
  const file = memoriesFile || path.join(__dirname, '..', 'data', 'memories.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entities = new Map();
  const predicates = new Map();
  const scopes = new Map();
  let active = 0;
  for (const [scope, sess] of Object.entries(data.sessions || {})) {
    for (const fact of ((sess && sess.items) || [])) {
      if (!fact || (fact.state || 'active') !== 'active') continue;
      active += 1;
      const entity = String(fact.subjectId || fact.about || 'unknown');
      const predicate = String(fact.about || 'unknown');
      entities.set(entity, (entities.get(entity) || 0) + 1);
      predicates.set(predicate, (predicates.get(predicate) || 0) + 1);
      scopes.set(scope, (scopes.get(scope) || 0) + 1);
    }
  }
  const top = (map, n = 20) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
    .map(([name, count]) => ({ name, count }));
  return {
    active,
    entities: top(entities),
    predicates: top(predicates),
    scopes: top(scopes),
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--memories');
  try {
    console.log(JSON.stringify(buildRegistry({ memoriesFile: i >= 0 ? args[i + 1] : undefined }), null, 2));
  } catch (e) {
    console.error('entity registry failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { buildRegistry };
