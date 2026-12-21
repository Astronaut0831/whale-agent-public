'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { hashOf } = require('./tombstones');
const { latestByFact, factIdOf } = require('./claim-versioning');
const { lifecycleBlock } = require('./claim-recall');
const { writeFileAtomic } = require('./atomic-write');

function read(dir, name, fallback, lines = false) {
  try {
    const raw = fs.readFileSync(path.join(dir, name), 'utf8').replace(/^\uFEFF/, '');
    return lines ? raw.split(/\r?\n/).filter(x => x.trim()).map(JSON.parse) : JSON.parse(raw);
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new Error('无法校验 ' + name);
  }
}

function facts(store) {
  const rows = new Map();
  if (!store?.sessions || typeof store.sessions !== 'object' || Array.isArray(store.sessions))
    throw new Error('事实库格式错误');
  for (const [scope, session] of Object.entries(store.sessions)) {
    if (!Array.isArray(session?.items)) throw new Error('事实列表格式错误');
    for (const f of session.items) {
      if (!f?.id || rows.has(String(f.id)) || typeof f.text !== 'string') throw new Error('事实格式或 ID 冲突');
      rows.set(String(f.id), { scope, f });
    }
  }
  return rows;
}

function markers(data) {
  if (!Array.isArray(data?.items)) throw new Error('墓碑格式错误');
  const result = new Map();
  for (const t of data.items) {
    if (!t?.h) throw new Error('墓碑缺少指纹');
    result.set(JSON.stringify([t.s || '', t.h]), t);
  }
  return result;
}

const deleted = f => f && (f.state === 'deleted' || f.purgedAt || f.redactedText);
const active = f => f && !deleted(f) && !f.superseded && (f.state || 'active') === 'active';

// Compare against logs that a JSON restore leaves in place. Never emit text or IDs.
function inspect(dir, files, snapshot = null) {
  const risks = { missingFacts: 0, lostTombstones: 0, deletedContent: 0, reactivated: 0, changedFacts: 0,
    claimRevival: 0, ledgerConflict: 0, missingSources: 0 };
  const current = facts(read(dir, 'memories.json', { sessions: {} }));
  const next = 'memories' in files ? facts(files.memories) : current;
  const prior = markers(read(dir, 'tombstones.json', { items: [] }));
  const after = 'tombstones' in files ? markers(files.tombstones) : prior;
  for (const [key, t] of prior) {
    const candidate = after.get(key);
    if (!candidate || (t.l && candidate.l !== t.l) || (t.by === 'master' && candidate.by !== 'master')
      || (candidate.by !== 'master' && Number(t.ts) > Number(candidate.ts))) risks.lostTombstones++;
  }
  const empty = !current.size && !prior.size && snapshot && !snapshot.logConflicts;
  if (snapshot) {
    risks.logConflicts = snapshot.logConflicts;
    risks.incomingLedgerMismatch = snapshot.counts.ledgerMismatch;
    risks.incomingClaimConflicts = snapshot.counts.claimConflicts;
    // Switching a fact-only store to a partial Claim index hides valid facts.
    if (snapshot.counts.latestClaims && snapshot.counts.missingClaims > snapshot.counts.repairable)
      risks.incompleteClaimIndex = snapshot.counts.missingClaims;
  }
  const retired = new Set();
  for (const [id, { scope, f }] of current) {
    if (!next.has(id)) risks.missingFacts++;
    if (!active(f) && f.text) retired.add(JSON.stringify([scope, hashOf(f.text)]));
  }
  const states = new Map();
  for (const e of read(dir, 'fact-ledger.jsonl', [], true)) {
    if (e.state) states.set(JSON.stringify([e.scope, String(e.factId)]), e.state);
  }
  for (const [id, { scope, f }] of next) {
    const old = current.get(id);
    const prev = old?.f;
    const key = JSON.stringify([scope, hashOf(f.text)]);
    const changed = old?.scope !== scope || prev?.text !== f.text;
    // A correction carries its own re-entry marker. Restoring both linked rows
    // into a clean store does not make the superseded row current.
    const replacement = next.get(String(f.invalidatedBy));
    const linkedHistory = !prev && !prior.has(key) && f.state === 'superseded' && f.reason === 'correction'
      && f.validTo > 0 && replacement?.scope === scope && replacement.f.corrects === f.id;
    if ((deleted(prev) && !deleted(f)) || ((prev?.purgedAt || prev?.redactedText) && changed)
        || (!linkedHistory && !(empty && snapshot.corrections.has(id)) && !deleted(f) && (prior.has(key) || after.has(key)) && (changed || !prior.has(key)))) risks.deletedContent++;
    if (active(f) && ((prev && !active(prev)) || (changed && retired.has(key))
      || (prev?.validTo && (!f.validTo || f.validTo > prev.validTo)))) risks.reactivated++;
    if ((prev && (changed || prev.state !== f.state || prev.invalidatedBy !== f.invalidatedBy
        || prev.validFrom !== f.validFrom || prev.validTo !== f.validTo || prev.subjectId !== f.subjectId || prev.audience !== f.audience
        || prev.origin?.session !== f.origin?.session)) || (!prev && f.origin?.session && f.origin.session !== scope
          && !(empty && snapshot.sharedOrigins.has(id))))
      risks.changedFacts++;
    const state = states.get(JSON.stringify([scope, id]));
    if ((state === 'deleted' && !deleted(f) || state && state !== 'active' && active(f))
        && (changed || prev?.state !== f.state)) risks.ledgerConflict++;
  }
  for (const c of latestByFact(read(dir, 'memory-claims.jsonl', [], true))) {
    if (c.status !== 'active') continue;
    const id = factIdOf(c);
    const before = lifecycleBlock(c, current.get(id)?.f);
    const reason = lifecycleBlock(c, next.get(id)?.f);
    if (before && !reason) risks.claimRevival++;
    if (!current.has(id) && next.has(id) && c.originScope !== next.get(id).scope) risks.changedFacts++;
    if (!before && reason === 'missingFact') risks.missingSources++;
  }
  return { safe: !Object.values(risks).some(Boolean), risks, currentFacts: current.size, incomingFacts: next.size };
}

const journal = '.memory-restore';
function digest(file) {
  return fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
}

function recover(dir, names) {
  const stage = path.join(dir, journal);
  if (!fs.existsSync(stage)) return false;
  if (!fs.lstatSync(stage).isDirectory()) throw new Error('无效的恢复工作目录');
  for (const item of fs.readdirSync(stage, { withFileTypes: true })) {
    const name = item.name.replace(/\.\d+\.\d+\.tmp$/, '');
    if (!item.isFile() || !(name === 'pending.json' || names.some(f => name === f + '.old' || name === f + '.new')))
      throw new Error('恢复工作目录存在未知内容，保留现场');
  }
  const entries = read(stage, 'pending.json', []);
  // A missing marker means staging never finished or the commit completed.
  for (const { name, before, after } of entries) {
    if (!names.includes(name)) throw new Error('未知的恢复目标');
    const actual = digest(path.join(dir, name));
    if (actual !== before && (actual !== after || digest(path.join(stage, name + '.old')) !== before))
      throw new Error('恢复期间文件发生额外变更，请保留恢复目录并人工核对');
  }
  for (const { name, before } of entries) {
    const dest = path.join(dir, name);
    if (digest(dest) === before) continue;
    if (before === null) fs.unlinkSync(dest);
    else fs.renameSync(path.join(stage, name + '.old'), dest);
  }
  fs.rmSync(stage, { recursive: true, force: true });
  return entries.length > 0;
}

// One synchronous writer. Keep the rollback marker until all replacements succeed.
function commit(dir, writes) {
  const stage = path.join(dir, journal);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(stage, { mode: 0o700 });
  const pending = path.join(stage, 'pending.json');
  try {
    const entries = [];
    for (const [name, content] of writes) {
      const dest = path.join(dir, name);
      const incoming = path.join(stage, name + '.new');
      const before = digest(dest);
      if (before !== null) fs.copyFileSync(dest, path.join(stage, name + '.old'));
      writeFileAtomic(incoming, content);
      entries.push({ name, before, after: digest(incoming) });
    }
    writeFileAtomic(pending, JSON.stringify(entries));
    for (const { name, before } of entries) {
      const dest = path.join(dir, name);
      if (digest(dest) !== before) throw new Error('恢复目标已变更');
      fs.renameSync(path.join(stage, name + '.new'), dest);
    }
    fs.unlinkSync(pending);
  } catch (e) {
    recover(dir, [...writes.keys()]);
    throw e;
  }
  fs.rmSync(stage, { recursive: true, force: true });
}

module.exports = { read, inspect, recover, commit, facts, markers };
