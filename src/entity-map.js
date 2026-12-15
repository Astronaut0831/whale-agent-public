'use strict';

/** Write-side entity normalization. Read-only for existing data. */

const ENTITY_ALIASES = Object.freeze({
  her: 'whale',
});

function normalizeName(value) {
  return String(value || '').trim();
}

function normalizeWrite({ subjectId } = {}) {
  const warnings = [];
  let entity = normalizeName(subjectId);
  if (ENTITY_ALIASES[entity]) entity = ENTITY_ALIASES[entity];
  return { subjectId: entity, warnings };
}

module.exports = { normalizeWrite, ENTITY_ALIASES };
