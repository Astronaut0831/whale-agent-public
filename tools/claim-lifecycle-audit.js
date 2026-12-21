'use strict';

// Strictly read-only. Never use a store loader that repairs corrupt input.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { latestByFact, factIdOf } = require('../src/claim-versioning');
const { lifecycleBlock } = require('../src/claim-recall');
const { hashOf } = require('../src/tombstones');

function audit(dir, details = false) {
  const missing = [];
  function read(file, lines = false, optional = false) {
    const full = path.join(dir, file);
    if (optional && !fs.existsSync(full)) {
      missing.push(file);
      return lines ? [] : {};
    }
    try {
      const s = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '');
      return lines ? s.split(/\r?\n/).filter(x => x.trim()).map(JSON.parse) : JSON.parse(s);
    } catch { throw new Error('Unreadable input: ' + path.basename(file)); }
  }
  function eachFact(store, visit) {
    if (!store?.sessions) throw new Error('Invalid fact store');
    for (const [scope, session] of Object.entries(store.sessions)) {
      for (const f of session.items || []) if (f?.id) visit(f, scope);
    }
  }
  const facts = new Map();
  eachFact(read('memories.json'), f => facts.set(String(f.id), f));
  const key = (scope, id) => JSON.stringify([scope, id]);
  const rows = new Map();
  for (const c of latestByFact(read('memory-claims.jsonl', true))) {
    const id = factIdOf(c);
    const reason = lifecycleBlock(c, facts.get(id));
    if (!reason || c.status !== 'active') continue;
    rows.set(key(c.originScope, id), { c, ref: createHash('sha256').update(id).digest('hex').slice(0, 16),
      reason, source: c.extractorVersion === 'v0-shadow' ? 'derived' : 'other',
      ledger: 'absent', archived: false, deleteTrace: false, removed: false,
      snapshot: false, prePrune: false, snapshotDeleted: false, eligibleAfterRestore: false });
  }
  function ledger(events, archived) {
    for (const e of events) {
      const r = rows.get(key(e.scope, String(e.factId)));
      if (!r) continue;
      if (archived) r.archived = true;
      else if (['active', 'superseded', 'deleted', 'merged'].includes(e.state)) r.ledger = e.state;
      else if (r.ledger === 'absent') r.ledger = e.op === 'add' ? 'addOnly' : 'other';
      if (e.state === 'deleted' || ['hard-delete', 'delete', 'purge', 'prune', 'forget'].includes(e.op)) r.deleteTrace = true;
    }
  }
  ledger(read('fact-ledger.jsonl', true, true), false);
  for (const f of read('backups/removed.jsonl', true, true)) {
    const r = rows.get(key(f.origin?.session, String(f.id)));
    if (r) r.removed = true;
  }
  const backups = path.join(dir, 'backups');
  const scanned = { prePrune: 0, snapshot: 0, archived: 0 };
  let maxEligiblePerSnapshot = 0;
  for (const name of fs.existsSync(backups) ? fs.readdirSync(backups) : []) {
    if (/^ledger-compact-[\dTZ-]+$/.test(name)) {
      for (const file of ['archived.jsonl', 'fact-ledger.jsonl.bak']) {
        const rel = 'backups/' + name + '/' + file;
        if (!fs.existsSync(path.join(dir, rel))) continue;
        ledger(read(rel, true), true);
        scanned.archived++;
      }
      continue;
    }
    const kind = /^memories\.before-prune-[\w-]+\.json$/.test(name) ? 'prePrune'
      : /^memory-[\w-]+\.json$/.test(name) ? 'snapshot' : null;
    if (!kind) continue;
    const data = read('backups/' + name);
    if (kind === 'snapshot' && !data.files?.memories) continue;
    const eligible = new Set();
    eachFact(kind === 'snapshot' ? data.files.memories : data, (f, scope) => {
      const r = rows.get(key(scope, String(f.id)));
      if (!r) return;
      r[kind] = true;
      // Counterfactual only: JSON restore replaces facts, but not the Claim log.
      if (kind === 'snapshot' && data.kind === 'whale-girl-memory' && !lifecycleBlock(r.c, f)) {
        eligible.add(r);
        r.eligibleAfterRestore = true;
      }
      if (f.state === 'deleted' || f.redactedText || f.purgedAt) r.snapshotDeleted = true;
    });
    maxEligiblePerSnapshot = Math.max(maxEligiblePerSnapshot, eligible.size);
    scanned[kind]++;
  }
  const tombs = new Set((read('tombstones.json', false, true).items || []).map(t => key(t.s, t.h)));
  const events = read('memory-contract-events.jsonl', true, true);
  const experiences = new Set(events.filter(e => e.type === 'experience').map(e => key(e.scope, e.id)));
  const copies = new Set(events.filter(e => e.type === 'claim').map(e => key(e.originScope, e.id)));
  const episodes = new Set(read('memory-episodes.jsonl', true, true).map(e => key(e.scope, e.id)));
  const counts = {};
  const diff = Array.from(rows.values(), ({ c, ...r }) => {
    const match = (set, id) => !!id && set.has(key(c.originScope, id));
    const ev = c.evidence || [];
    r.tombstone = !!c.value && match(tombs, hashOf(c.value));
    r.quote = ev.some(x => !!x.quote?.trim());
    r.messageRef = ev.some(x => x.msgIds?.length);
    r.episode = ev.some(x => match(episodes, x.episodeId)) ? 'linked'
      : ev.some(x => x.episodeId) ? 'unresolved' : 'noRef';
    r.experience = (c.experienceIds || []).some(id => match(experiences, id));
    r.claimCopy = match(copies, c.id);
    for (const [field, value] of Object.entries(r)) {
      if (field === 'ref') continue;
      counts[field] ??= {};
      counts[field][value] = (counts[field][value] || 0) + 1;
    }
    return r;
  }).sort((a, b) => a.ref.localeCompare(b.ref));
  return { blocked: diff.length, missing, scanned, maxEligiblePerSnapshot, counts, ...(details ? { diff } : {}) };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(audit(path.join(__dirname, '..', 'data'), process.argv.includes('--details')), null, 2));
  } catch { console.error('Audit failed. Check store and backup formats.'); process.exitCode = 1; }
}
module.exports = { audit };
