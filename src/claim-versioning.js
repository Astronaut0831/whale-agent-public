'use strict';

/** Append-only Claim versioning helpers. No writes. */

function factIdOf(claim) {
  const explicit = String(claim && claim.factId || '').trim();
  if (explicit) return explicit;
  return String(claim && claim.id || '').replace(/^clm_/, '');
}

function latestByFact(claims) {
  const map = new Map();
  for (const claim of (claims || [])) {
    if (!claim || !claim.id) continue;
    const key = factIdOf(claim);
    if (!key) continue;
    const prev = map.get(key);
    const at = Number(claim.recordedAt) || 0;
    const prevAt = prev ? Number(prev.recordedAt) || 0 : -1;
    if (!prev || at > prevAt || (at === prevAt && String(claim.id) > String(prev.id))) {
      map.set(key, claim);
    }
  }
  return [...map.values()];
}

function buildVersion(base, patch, now = Date.now()) {
  if (!base || !base.id) throw new Error('base claim required');
  const factId = factIdOf(base);
  const value = String((patch && patch.value) ?? base.value ?? '').trim();
  if (!value) throw new Error('value required');
  const claim = {
    ...base,
    id: 'clm_' + factId + '_v' + now,
    factId,
    value,
    subjectId: String((patch && patch.subjectId) ?? base.subjectId ?? ''),
    audience: String((patch && patch.audience) ?? base.audience ?? ''),
    recordedAt: now,
    status: 'active',
    supersedes: String(base.id),
  };
  if (patch && patch.modality) claim.modality = String(patch.modality);
  if (patch && Array.isArray(patch.conditions)) claim.conditions = patch.conditions.map((x) => String(x).slice(0, 120)).slice(0, 5);
  return claim;
}

module.exports = { factIdOf, latestByFact, buildVersion };
