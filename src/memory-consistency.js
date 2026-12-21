'use strict';

const { isDeepStrictEqual } = require('node:util');
const { latestByFact, factIdOf } = require('./claim-versioning');
const { lifecycleBlock } = require('./claim-recall');
const { toClaim } = require('./memory-contract');
const { validateClaim } = require('./memory-claim-model');
const { hashOf } = require('./tombstones');
const { parseRows } = require('./memory-snapshot');

function index(rows, key) {
  const map = new Map();
  for (const row of rows) {
    if (!row.id || map.has(row.id)) throw new Error('缺失或重复 ID ' + key);
    map.set(row.id, row);
  }
  return map;
}

// Private in-memory plan. Only counts leave the server. Never reconstruct a fact
// from a Claim, a quote or a stale ledger entry.
function analyze(files, facts, markers) {
  const claims = parseRows(files.claims ?? '', 'claims');
  const byId = index(claims, 'claims');
  if (claims.some(c => validateClaim(c).length)) throw new Error('Claim 结构校验失败');
  if (files.corrections && !Array.isArray(files.corrections)) throw new Error('纠正反馈格式错误');
  const latest = new Map(latestByFact(claims).map(c => [factIdOf(c), c]));
  const events = index(parseRows(files.contractEvents ?? '', 'contractEvents'), 'contractEvents');
  const ledger = new Map();
  const retired = new Set();
  for (const row of parseRows(files.ledger ?? '', 'ledger')) {
    if (!row.factId || !row.scope) throw new Error('账本缺少事实或作用域');
    const id = String(row.factId);
    if (row.state && row.state !== 'active') retired.add(id);
    if (ledger.has(id) && row.scope !== ledger.get(id).scope) throw new Error('账本作用域冲突');
    if (!ledger.has(id) || row.state || row.op === 'add') ledger.set(id, row);
  }
  const counts = { facts: facts.size, latestClaims: latest.size, missingClaims: 0, missingLedger: 0,
    ledgerMismatch: 0, orphanRetired: 0, orphanUnresolved: 0, orphanClaimOverlap: 0,
    blockedClaims: 0, claimConflicts: 0, missingEventCopies: 0, repairable: 0 };
  const repairs = [];
  const sharedOrigins = new Set();
  const corrections = new Set();
  for (const [id, r] of ledger) {
    if (facts.has(id)) continue;
    if (r.state && r.state !== 'active') counts.orphanRetired++;
    else {
      counts.orphanUnresolved++;
      const c = latest.get(id);
      if (c?.status === 'active' && c.originScope === r.scope && c.value === r.text &&
        lifecycleBlock(c) === 'missingFact') counts.orphanClaimOverlap++;
    }
  }
  for (const [id, c] of latest) {
    if (c.status === 'active' && lifecycleBlock(c, facts.get(id)?.f)) counts.blockedClaims++;
    if (c.status === 'active' && retired.has(id) && !facts.has(id) && !lifecycleBlock(c)) counts.claimConflicts++;
    if (c.type === 'claim' && !c.supersedes) {
      const copy = events.get(c.id);
      if (copy?.type !== 'claim' || copy.originScope !== c.originScope ||
          !c.experienceIds?.some(ref => events.get(ref)?.scope === c.originScope)) counts.missingEventCopies++;
    }
  }
  for (const [id, { scope, f }] of facts) {
    const r = ledger.get(id);
    const c = latest.get(id);
    const state = f.state || 'active';
    if (!r) counts.missingLedger++;
    else if (r.scope !== scope || (r.state || 'active') !== state) counts.ledgerMismatch++;
    if (state === 'superseded' && f.reason === 'correction' && f.correctedBy && !f.invalidatedBy
        && f.validTo > 0 && r?.scope === scope && r.state === state && ['bootstrap', 'correct'].includes(r.op))
      corrections.add(id);
    if (state !== 'active' || f.redactedText || f.purgedAt || f.superseded) continue;
    if (c) {
      const consistent = c.originScope === f.origin?.session && c.audience === f.audience && c.value === f.text;
      if (consistent && scope === 'gui:whale' && c.originScope !== scope && f.origin?.chatType === 'private'
          && !c.originScope.includes(':g:')
          && f.episode?.session === c.originScope && ['owner', 'self'].includes(c.audience)
          && ['active', 'shadow'].includes(c.status) && r?.scope === scope && r.op === 'bootstrap'
          && r.state === state && r.text === f.text) sharedOrigins.add(id);
      if (c.status === 'active' && ((!consistent && !c.supersedes) || lifecycleBlock(c, f))) counts.claimConflicts++;
      continue;
    }
    counts.missingClaims++;
    // Recover only the exact missing last step of a dual write, never a
    // version chain, shadow promotion, or the initial activation of Claim mode.
    if (!claims.length || !r || r.op !== 'add' || r.scope !== scope || r.text !== f.text || retired.has(id)
        || f.origin?.session !== scope || f.validTo || !f.quote || !f.recordedAt || !(r.ts >= f.recordedAt)
        || f.validFrom > Date.now() || !['owner', 'self', 'scope'].includes(f.audience)
        || (files.corrections || []).some(x => (!x.scope || x.scope === scope) && x.oldText && f.text.includes(x.oldText))
        || markers.has(JSON.stringify([scope, hashOf(f.text)]))) continue;
    const expId = 'exp_' + id;
    const event = events.get(expId);
    const copy = events.get('clm_' + id);
    if (event?.type !== 'experience' || event.scope !== scope || event.rawText !== f.text
        || event.recordedAt !== f.recordedAt || event.extraction?.extractorVersion !== 'dual-write-v0'
        || event.visibility?.origin !== scope || !isDeepStrictEqual(event.sourceMsgIds, f.msgIds || [])
        || !isDeepStrictEqual(event.visibility?.audience, [f.audience || 'scope'])
        || !copy || byId.has(copy.id)) continue;
    const expected = { type: 'claim', ...toClaim(f, [expId]), validationIssues: [] };
    if (['secret', 'explicit_no'].includes(expected.sensitivity) || expected.modality !== 'asserted') continue;
    if (validateClaim(expected).length || !isDeepStrictEqual(copy, expected)) continue;
    repairs.push(copy);
  }
  counts.repairable = repairs.length;
  return { counts, repairs, sharedOrigins, corrections };
}

module.exports = { analyze };
