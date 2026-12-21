'use strict';

// Explicit maintenance only. No startup mutations or raw evidence in the report.
const path = require('node:path');
const fs = require('node:fs');
const backup = require('./memoryBackup');
const snapshot = require('./memory-snapshot');
const transaction = require('./memory-restore');
const { hashOf } = require('./tombstones');
const { hash } = require('./fact-ledger');
const { DELETE_WINDOW_MS } = require('./memories');
const { latestByFact, factIdOf, buildVersion } = require('./claim-versioning');
const { cleanUserText } = require('./clean-user-text');

function append(raw, rows) {
  if (!rows.length) return raw;
  return raw + (raw && !raw.endsWith('\n') ? '\n' : '') + rows.map(r => JSON.stringify(r)).join('\n') + '\n';
}

function plan(files, now) {
  const before = backup.consistency(files).counts;
  if (!before.facts || before.missingLedger || before.ledgerMismatch || before.claimConflicts || before.missingClaims)
    throw new Error('memory consistency check required');
  const facts = transaction.facts(files.memories);
  const markers = files.tombstones ?? { items: [] };
  const episodes = new Map();
  for (const e of snapshot.parseRows(files.episodes || '', 'episodes')) {
    if (e.id) episodes.set(e.id, episodes.has(e.id) ? null : e);
  }
  const ledger = new Map();
  for (const r of snapshot.parseRows(files.ledger, 'ledger')) ledger.set(r.factId, r);
  const latest = latestByFact(snapshot.parseRows(files.claims, 'claims'));
  const versions = [], rows = [];
  const counts = { orphanRetired: 0, correctionClosed: 0, wrongSideDeleted: 0,
    unsupportedDeleted: 0, sourceVerified: 0, earlierEvent: 0, groupActorCleared: 0, editedKept: 0 };
  function version(c, patch) {
    if (c.recordedAt >= now) throw new Error('invalid claim chronology');
    versions.push({ ...buildVersion(c, {}, now), value: c.value, ...patch });
  }
  function record(id, scope, reason, state, text) {
    rows.push({ v: 1, ts: now, op: 'governance', scope, factId: id, reason, state,
      ...(state === 'deleted' ? { text: '', textHash: hash(text), redacted: true } : { text }) });
  }
  for (const c of latest) {
    const id = factIdOf(c);
    const row = ledger.get(id);
    if (c.extractorVersion !== 'v0-shadow' || !row || row.scope !== c.originScope) continue;
    if (!facts.has(id)) {
      if (c.status !== 'active' || (row.state || 'active') !== 'active' || row.text !== c.value
        || !['bootstrap', 'add'].includes(row.op)) continue;
      version(c, { status: 'retracted', value: '[retired]', evidence: [], validTo: now, reason: 'missing-materialization' });
      record(id, row.scope, 'missing-materialization', 'deleted', c.value);
      counts.orphanRetired++;
      continue;
    }
    const { scope, f } = facts.get(id);
    if (scope !== c.originScope || scope !== f.origin?.session || c.value !== f.text || c.audience !== f.audience) continue;
    if (f.state === 'superseded' && f.reason === 'correction' && f.validTo > 0
      && row.state === 'superseded' && c.status === 'active') {
      version(c, { status: 'superseded', validTo: f.validTo, reason: 'correction' });
      counts.correctionClosed++;
      continue;
    }
    if (f.state !== 'active' || f.reason === 'restore' || f.corrects || f.validTo || f.invalidatedBy || f.superseded || f.purgedAt || f.redactedText) continue;
    const unsupported = ['legacy-digest', '历史抽取'].includes(f.source) && !f.quote && !f.episodeId
      && !f.msgIds?.length && !f.provenance?.from && !f.provenance?.to && !f.provenance?.quote
      && !c.evidence?.length && c.status === 'shadow' && !c.supersedes;
    const e = episodes.get(f.episodeId);
    const anchored = f.source === 'fact-pass' && !f.evidenceSide && c.status === 'active' && f.quoteVerified
      && f.sourceStatus === 'complete' && f.quote && e && e.scope === scope && !e.episodeOnly
      && e.extractionStatus !== 'skipped' && !e.userPreviewTruncated && !e.assistantPreviewTruncated
      && f.episode?.session === scope && f.provenance?.from === e.id && f.provenance.fromTs === e.ts
      && f.msgIds?.length === 1 && f.msgIds[0] === e.id && c.sourceActorId === f.speaker
      && c.evidence?.length === 1 && c.evidence[0].quote === f.quote && c.evidence[0].episodeId === e.id
      && cleanUserText(e.user).includes(f.quote) && !String(e.assistant || '').includes(f.quote);
    const wrongSide = anchored && f.speaker === 'whale';
    if (wrongSide && c.supersedes) { counts.editedKept++; continue; }
    if (unsupported || wrongSide) {
      const reason = unsupported ? 'legacy-no-evidence' : 'wrong-speaker-evidence';
      Object.assign(f, { state: 'deleted', reason, stateAt: now, validTo: now, deletedAt: now,
        supersededAt: now, purgeAt: now + DELETE_WINDOW_MS });
      record(id, scope, reason, 'deleted', f.text);
      if (wrongSide) {
        version(c, { status: 'retracted', value: '[retired]', evidence: [], validTo: now, reason });
        f.governanceRetraction = versions.at(-1).id;
      }
      // Do not suppress other valid memories that share a short prefix.
      const h = hashOf(f.text);
      if (!markers.items.some(m => m.s === scope && m.h === h))
        markers.items.push({ h, l: '', ts: now, s: scope, by: 'maintenance' });
      counts[unsupported ? 'unsupportedDeleted' : 'wrongSideDeleted']++;
      continue;
    }
    if (f.source !== 'fact-pass' || f.speaker !== 'owner' || c.status !== 'active' || c.sourceActorId !== 'owner') continue;
    const patch = {};
    const legacyActor = !f.evidenceSide;
    if (anchored && Number.isSafeInteger(e.ts) && e.ts > 0 && e.ts <= f.validFrom
        && f.episode.at === f.validFrom && c.validFrom === f.validFrom) {
      if (e.ts < f.validFrom) counts.earlierEvent++;
      f.evidenceSide = 'user';
      f.episode.at = f.validFrom = patch.validFrom = e.ts;
      counts.sourceVerified++;
    }
    // Group scope alone cannot certify owner identity, even with no usable quote.
    if (legacyActor && scope.includes(':g:') && f.audience === 'scope' && f.subjectId !== 'owner') {
      f.speaker = patch.sourceActorId = 'unknown';
      counts.groupActorCleared++;
    }
    if (Object.keys(patch).length) {
      version(c, { ...patch, reason: 'source-audit' });
      record(id, scope, 'source-audit', 'active', f.text);
    }
  }
  if (!versions.length && !rows.length) return { counts, writes: new Map(), after: before };
  const claims = append(files.claims, versions);
  const log = append(files.ledger, rows);
  const after = backup.consistency({ ...files, claims, ledger: log, tombstones: markers }).counts;
  if (after.ledgerMismatch || after.claimConflicts || after.missingClaims || after.missingLedger
    || after.orphanUnresolved !== before.orphanUnresolved - counts.orphanRetired
    || after.latestClaims !== before.latestClaims || after.blockedClaims > before.blockedClaims)
    throw new Error('governance validation failed');
  const writes = new Map();
  if (versions.length) writes.set('memory-claims.jsonl', claims);
  if (rows.length) writes.set('fact-ledger.jsonl', log);
  if (counts.wrongSideDeleted || counts.unsupportedDeleted) writes.set('tombstones.json', JSON.stringify(markers));
  if (rows.length > counts.orphanRetired) {
    files.memories.updatedAt = now;
    writes.set('memories.json', JSON.stringify(files.memories));
  }
  return { counts, writes, after };
}

function review(root, approved = '') {
  const bundle = backup.collectSnapshot(root);
  const { counts, writes, after } = plan(bundle.files, Date.now());
  const digest = snapshot.checksum(['source-audit-v1', bundle.manifest, counts]);
  const report = { counts, after, digest, applied: false };
  if (approved && approved !== digest) return { ...report, conflict: true };
  if (!approved || !writes.size) return report;
  const file = backup.writeSnapshot(root, 'before-repair');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!snapshot.verify(saved, [...backup.FILES, ...snapshot.extra])
    || snapshot.checksum(saved.manifest) !== snapshot.checksum(bundle.manifest)
    || snapshot.checksum(backup.collectSnapshot(root).manifest) !== snapshot.checksum(bundle.manifest))
    return { ...report, conflict: true };
  transaction.commit(path.join(root, 'data'), writes);
  return { ...report, applied: true, backup: path.basename(file) };
}

module.exports = { review };
