'use strict';

/** Entity resolution v0 (shadow only). Resolves names/aliases to identity ids. */

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s，。！？、；：""''（）()【】\[\]·…—~～!?.,]/g, '');
}

function buildIndex(identities = {}) {
  const byAlias = new Map();
  const byKey = new Map();
  for (const [id, item] of Object.entries(identities || {})) {
    if (!item) continue;
    const names = [id, item.label, ...(Array.isArray(item.aliases) ? item.aliases : [])];
    for (const m of item.members || []) {
      names.push(m.nickname, m.realName, m.displayName);
      if (m.platform && m.userId) byKey.set(String(m.platform) + ':' + String(m.userId), id);
    }
    for (const name of names) {
      const key = normalizeName(name);
      if (key) byAlias.set(key, id);
    }
  }
  return { byAlias, byKey, identities };
}

function resolveFactEntity(fact = {}, index = { byAlias: new Map() }) {
  const candidates = [
    fact.subjectId,
    fact.subject,
    fact.provenance && fact.provenance.speaker,
    fact.origin && fact.origin.speakerName,
  ].map(normalizeName).filter(Boolean);
  for (const candidate of candidates) {
    if (index.identities && index.identities[candidate]) return { id: candidate, source: 'subjectId' };
    if (index.byAlias.has(candidate)) return { id: index.byAlias.get(candidate), source: 'alias' };
  }
  const origin = String((fact.origin && (fact.origin.session || fact.origin.audience)) || '');
  if (origin.startsWith('gui:whale')) return { id: 'owner', source: 'main-scope' };
  return { id: fact.subjectId || 'unknown', source: 'fallback' };
}

function resolveSpeaker(fact = {}, index = { byAlias: new Map() }) {
  const name = normalizeName((fact.provenance && fact.provenance.speaker) || (fact.origin && fact.origin.speakerName) || '');
  if (name && index.byAlias.has(name)) return index.byAlias.get(name);
  return 'unknown';
}

function entityFromIdentity(record = {}) {
  const id = String(record.id || record.personId || 'unknown');
  const bindings = Array.isArray(record.members) ? record.members : Array.isArray(record.bindings) ? record.bindings : [];
  return {
    id,
    kind: id === 'whale' ? 'self' : 'person',
    canonicalName: String(record.label || record.canonicalName || id),
    aliases: Array.isArray(record.aliases) ? record.aliases.map(String) : [],
    authority: id === 'owner' ? 'owner' : 'member',
    platformBindings: bindings.map((b) => ({ platform: String(b.platform || ''), userId: String(b.userId || '') })).filter((b) => b.platform && b.userId),
  };
}

module.exports = { normalizeName, buildIndex, resolveFactEntity, resolveSpeaker, entityFromIdentity };
