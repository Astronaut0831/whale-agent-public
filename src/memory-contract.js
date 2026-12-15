'use strict';

/** Memory Contract v0 shadow mapper. Read-only: never writes memory state. */

const { buildIndex, resolveFactEntity, resolveSpeaker, entityFromIdentity } = require('./memory-entities');
const { project } = require('./memory-projection');

function platformOf(scope) {
  return String(scope || '').split(':')[0] || 'unknown';
}

function chatTypeOf(scope) {
  const p = String(scope || '').split(':');
  if (p[1] === 'g') return 'group';
  if (p[1] === 'u') return 'private';
  return 'unknown';
}

function toExperience(ep = {}) {
  const scope = String(ep.scope || '');
  const text = [ep.user, ep.assistant].filter(Boolean).join('\n').trim();
  return {
    id: 'exp_' + String(ep.id || ''),
    occurredAt: Number(ep.ts) || 0,
    recordedAt: Number(ep.recordedAt) || Number(ep.ts) || 0,
    platform: platformOf(scope),
    chatType: chatTypeOf(scope),
    scope,
    actorId: 'unknown',
    participantIds: [],
    rawText: text,
    mediaRefs: [],
    sourceMsgIds: [],
    visibility: { origin: scope, audience: [scope], sensitivity: 'normal' },
    extraction: { status: 'pending', extractorVersion: 'v0-shadow' },
  };
}

function inferSensitivity(text, fact = {}) {
  const explicit = String(fact.sensitivity || '');
  if (['normal', 'private', 'secret', 'third_party', 'explicit_no'].includes(explicit)) return explicit;
  const s = String(text || '');
  if (/别告诉|不要告诉|别外传|不要外传|秘密|保密|只跟你说/.test(s)) return 'secret';
  if (/第三方|别人的隐私|他的隐私|她的隐私|不要传出去|别传出去/.test(s)) return 'third_party';
  if (/过敏|病|宿舍|学校|密码|手机号/.test(s)) return 'private';
  return 'normal';
}

function toClaim(fact = {}, experienceIds = [], index = null) {
  const text = String(fact.text || '');
  const state = String(fact.state || 'active');
  const subject = index ? resolveFactEntity(fact, index) : { id: String(fact.subjectId || fact.subject || 'unknown'), source: 'raw' };
  const speaker = index ? resolveSpeaker(fact, index) : '';
  return {
    id: 'clm_' + String(fact.id || ''),
    experienceIds: experienceIds.filter(Boolean),
    subjectId: subject.id,
    subjectResolution: subject.source,
    audience: String(fact.audience || 'scope'),
    evidence: fact.quote ? [{
      quote: String(fact.quote).slice(0, 240),
      episodeId: String(fact.episodeId || ''),
      msgIds: Array.isArray(fact.msgIds) ? fact.msgIds : [],
    }] : [],
    originScope: String((fact.origin && fact.origin.session) || (fact.episode && fact.episode.session) || ''),
    value: text,
    polarity: ['positive', 'negative'].includes(String(fact.polarity || '')) ? String(fact.polarity) : (/(不|没|别|无|从未)/.test(text) ? 'negative' : 'positive'),
    modality: ['asserted', 'quoted', 'hypothetical', 'joking', 'uncertain'].includes(String(fact.modality || '')) ? String(fact.modality) : 'asserted',
    conditions: '',
    sourceActorId: String(fact.speaker || speaker || (fact.provenance && fact.provenance.speaker) || (fact.origin && fact.origin.speakerName) || ''),
    sourceType: fact.audience === 'owner' ? 'self' : 'third_party',
    sensitivity: inferSensitivity(text, fact),
    confidence: Number(fact.confidence) || 0.5,
    validFrom: Number(fact.validFrom) || Number(fact.ts) || 0,
    validTo: Number(fact.validTo) || 0,
    recordedAt: Number(fact.recordedAt) || Number(fact.ts) || 0,
    supersedes: '',
    status: state === 'active' ? 'active' : 'superseded',
    extractorVersion: 'v0-shadow',
  };
}

function projectClaim(claim = {}, { audience = '', scope = '' } = {}) {
  const ownerOnly = new Set(['owner', 'self']);
  const wantOwner = ownerOnly.has(String(audience));
  const claimOwner = claim.sourceType === 'self';
  const sameScope = String(scope || '') === String(claim.originScope || '');
  let visible = false;
  if (wantOwner) visible = claimOwner;
  else visible = sameScope;
  return {
    sourceId: claim.id,
    audience: String(audience || scope || 'unknown'),
    visible,
    content: visible ? String(claim.value || '') : '',
    redactions: visible ? [] : ['all'],
    disclosure: visible ? 'allow' : 'deny',
    reason: visible ? 'scope-match' : 'audience-mismatch',
  };
}

function buildShadow({ episodes = [], facts = [], identities = {} } = {}) {
  const experiences = episodes.map(toExperience);
  const entities = Object.values(identities || {}).map(entityFromIdentity);
  const entityIndex = buildIndex(identities);
  const expByScope = new Map();
  for (const e of experiences) {
    if (!expByScope.has(e.scope)) expByScope.set(e.scope, []);
    expByScope.get(e.scope).push(e.id);
  }
  const claims = facts.map((f) => toClaim(f, expByScope.get(String(f.origin?.session || f.origin?.audience || '')) || [], entityIndex));
  const expById = new Map(experiences.map((e) => [e.id, e]));
  const projections = [];
  for (const c of claims) {
    const experience = expById.get(c.experienceIds?.[0]) || { scope: c.originScope, visibility: { sensitivity: 'normal' } };
    for (const [audience, currentScope] of [['owner', ''], ['scope', c.originScope || '']]) {
      const p = project({ experience, claim: c, audience, currentScope });
      projections.push({ sourceId: c.id, audience, ...p });
    }
  }
  return {
    stats: { experiences: experiences.length, claims: claims.length, entities: entities.length, projections: projections.length },
    experiences, claims, entities, projections,
  };
}

module.exports = { inferSensitivity, toExperience, toClaim, projectClaim, buildShadow };
