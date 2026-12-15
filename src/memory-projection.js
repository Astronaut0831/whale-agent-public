'use strict';

/** Visibility projection policy v0 (ADR-0016). Pure; not wired to prompt yet. */

const HARD_DENY = new Set(['secret', 'third_party', 'explicit_no']);

function sensitivityOf(experience = {}, claim = {}) {
  const values = [
    experience.visibility && experience.visibility.sensitivity,
    claim.sensitivity,
  ].filter(Boolean).map(String);
  for (const v of values) if (HARD_DENY.has(v)) return v;
  return values[0] || 'normal';
}

function project({ experience = {}, claim = {}, audience = '', currentScope = '' } = {}) {
  const originScope = String(experience.scope || claim.originScope || '');
  const sens = sensitivityOf(experience, claim);
  const reason = [];
  if (HARD_DENY.has(sens)) {
    return { visible: false, disclosure: 'deny', content: '', redactions: ['all'], reason: 'hard-deny:' + sens };
  }
  const wantOwner = audience === 'owner';
  const wantSelf = audience === 'self';
  const sameScope = currentScope && currentScope === originScope;
  const claimOwner = claim.sourceType === 'self';

  if (wantSelf) {
    return { visible: true, disclosure: 'allow', content: String(claim.value || ''), redactions: [], reason: 'self' };
  }
  if (wantOwner) {
    if (claimOwner) return { visible: true, disclosure: 'allow', content: String(claim.value || ''), redactions: [], reason: 'owner-self' };
    return { visible: false, disclosure: 'summary_only', content: '', redactions: ['third_party'], reason: 'owner-does-not-own-claim' };
  }
  if (sameScope) {
    return { visible: true, disclosure: 'allow', content: String(claim.value || ''), redactions: [], reason: 'same-scope' };
  }
  // ordinary cross-scope: she may decide; default summary, raw quote not carried
  return {
    visible: true,
    disclosure: 'summary_only',
    content: String(claim.value || ''),
    redactions: ['raw_quote'],
    reason: 'cross-scope-summary',
  };
}

module.exports = { HARD_DENY, sensitivityOf, project };
