'use strict';

/** Claim model contract. Pure validation; no storage, no recall, no writes. */

const STATUS = new Set(['active', 'shadow', 'superseded', 'retracted']);
const POLARITY = new Set(['positive', 'negative']);
const MODALITY = new Set(['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain']);
const SENSITIVITY = new Set(['normal', 'private', 'secret', 'third_party', 'explicit_no']);

function evidenceOf(claim) {
  return Array.isArray(claim && claim.evidence) ? claim.evidence : [];
}

function validateClaim(claim) {
  const issues = [];
  if (!claim || typeof claim !== 'object') return ['not_object'];
  if (!String(claim.id || '').trim()) issues.push('missing_id');
  if (!String(claim.value || '').trim()) issues.push('missing_value');
  if (!String(claim.subjectId || '').trim()) issues.push('missing_subject');
  if (!String(claim.audience || '').trim()) issues.push('missing_audience');
  if (!String(claim.originScope || '').trim()) issues.push('missing_scope');
  if (!POLARITY.has(String(claim.polarity || ''))) issues.push('bad_polarity');
  if (!MODALITY.has(String(claim.modality || ''))) issues.push('bad_modality');
  if (!SENSITIVITY.has(String(claim.sensitivity || ''))) issues.push('bad_sensitivity');
  if (!STATUS.has(String(claim.status || ''))) issues.push('bad_status');
  if (!Number.isFinite(Number(claim.confidence)) || Number(claim.confidence) < 0 || Number(claim.confidence) > 1) {
    issues.push('bad_confidence');
  }
  if (!Number.isFinite(Number(claim.recordedAt)) || Number(claim.recordedAt) <= 0) issues.push('bad_recorded_at');
  if (String(claim.status) === 'active') {
    const ev = evidenceOf(claim);
    if (!ev.length) issues.push('active_without_evidence');
    for (const e of ev) {
      if (!e || !String(e.quote || '').trim()) issues.push('evidence_without_quote');
    }
  }
  return issues;
}

function canBeActive(claim) {
  return validateClaim({ ...claim, status: 'active' }).length === 0;
}

module.exports = { validateClaim, canBeActive, evidenceOf };
