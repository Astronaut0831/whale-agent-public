'use strict';

const fs = require('node:fs');
const path = require('node:path');
const transaction = require('./memory-restore');
const { parseRows } = require('./memory-snapshot');
const correctionFeedback = require('./correction-feedback');
const contract = require('./contract-writer');
const tombstones = require('./tombstones');
const { factIdOf, latestByFact, buildVersion } = require('./claim-versioning');

function readFacts(dir) {
  const data = transaction.read(dir, 'memories.json', { sessions: {} });
  transaction.facts(data);
  return data;
}

function admission(dir, scope) {
  const markers = transaction.read(dir, 'tombstones.json', { items: [] });
  transaction.markers(markers);
  const feedback = transaction.read(dir, 'memory-corrections.json', []);
  if (!Array.isArray(feedback) || feedback.some(c => !c || typeof c !== 'object' || Array.isArray(c)))
    throw new Error('invalid correction feedback');
  return text => !tombstones.hit(text, scope, markers) && !correctionFeedback.suppressed(text, scope, dir, feedback);
}

// Stage complete append-only byte streams and materialized rows in one recovery journal.
function prepare(dir, { scope, data, ledgerRows, additions = [], removal, by, restored }) {
  const writes = new Map();
  function append(name, rows, check) {
    const file = path.join(dir, name);
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const previous = parseRows(raw, name);
    if (check && previous.some(check)) throw new Error('memory record conflict: ' + name);
    const suffix = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
    writes.set(name, raw + (raw && !raw.endsWith('\n') ? '\n' : '') + suffix);
  }
  if (ledgerRows.length) {
    const ids = new Set(additions.map(f => f.id));
    if (ids.size !== additions.length) throw new Error('duplicate fact id');
    append('fact-ledger.jsonl', ledgerRows, row => ids.has(row.factId));
    writes.set('memories.json', JSON.stringify(data));
  }
  if (additions.length && contract.enabled()) {
    const events = [];
    const claims = [];
    const ids = new Set(additions.map(f => f.id));
    for (const item of additions) {
      const [experience, claim] = contract.records({ scope, item });
      if (claim.validationIssues.length) throw new Error('invalid derived claim');
      events.push(experience, claim);
      claims.push(claim);
    }
    const eventIds = new Set(events.map(e => e.id));
    append('memory-contract-events.jsonl', events, e => eventIds.has(e.id));
    append('memory-claims.jsonl', claims, c => ids.has(factIdOf(c)));
  }
  if (restored?.governanceRetraction) {
    const name = 'memory-claims.jsonl';
    const history = transaction.read(dir, name, [], true);
    const current = latestByFact(history).find(c => factIdOf(c) === restored.id);
    const prior = history.find(c => c.id === current?.supersedes);
    if (current?.id !== restored.governanceRetraction || current.status !== 'retracted'
      || current.reason !== 'wrong-speaker-evidence' || current.originScope !== scope
      || prior?.status !== 'active' || factIdOf(prior) !== restored.id || prior.originScope !== scope
      || prior.value !== restored.text || prior.audience !== restored.audience || prior.recordedAt >= current.recordedAt)
      throw new Error('governance restore conflict');
    const next = buildVersion(prior, {}, Math.max(Date.now(), current.recordedAt + 1));
    next.value = prior.value;
    next.supersedes = current.id;
    next.reason = 'explicit-restore';
    append(name, [next], c => c.id === next.id);
    delete restored.governanceRetraction;
    writes.set('memories.json', JSON.stringify(data));
  }
  if (removal) {
    const markers = transaction.read(dir, 'tombstones.json', { items: [] });
    transaction.markers(markers);
    if (!tombstones.upsert(markers, removal, { scope, by })) throw new Error('invalid memory tombstone');
    writes.set('tombstones.json', JSON.stringify(markers));
  }
  return writes;
}

function commit(dir, change) {
  transaction.commit(dir, prepare(dir, change));
}

module.exports = { admission, readFacts, prepare, commit };
