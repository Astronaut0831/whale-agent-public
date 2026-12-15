'use strict';

/** Build prompt-safe shadow context from projections. Never injected by production. */

function buildProjectionContext({ projections = [], audience = 'owner', limit = 20 } = {}) {
  const rows = (projections || [])
    .filter((p) => p && p.audience === audience)
    .filter((p) => p.disclosure !== 'deny' && !String(p.reason || '').startsWith('hard-deny:'))
    .slice(0, Math.max(0, limit))
    .map((p) => ({
      sourceId: p.sourceId,
      audience: p.audience,
      disclosure: p.disclosure,
      text: p.disclosure === 'summary_only' ? String(p.content || '') : String(p.content || ''),
      reason: p.reason,
    }));
  return { audience, count: rows.length, rows };
}

module.exports = { buildProjectionContext };
