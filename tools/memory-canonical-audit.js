'use strict';

/**
 * Read-only canonical fact audit.
 * Classifies facts into canonical candidates vs quarantine reasons.
 * Never mutates memories.json.
 */

const fs = require('node:fs');
const path = require('node:path');

const BAD_SCOPE = /(?:^|:)(?:autonomy|probe|p4|test)(?:-|:|$)|accept:compact/i;

function scopeOf(item, sessionKey) {
  return String((item && item.scope) || sessionKey || '').trim();
}

function sourceOf(item) {
  const s = item && item.source;
  if (s && typeof s === 'object') return s;
  return {};
}

function classify(item, sessionKey) {
  const scope = scopeOf(item, sessionKey);
  const state = String(item && item.state || 'active');
  const sourceStatus = String(item && (item.sourceStatus || (item.source && item.source.status)) || 'missing');
  const source = sourceOf(item);
  const episodeId = String(item && (item.episodeId || source.episodeId) || '').trim();
  const text = String(item && item.text || '').trim();
  const reasons = [];
  if (state !== 'active') reasons.push('not_active');
  if (!text) reasons.push('empty_text');
  if (BAD_SCOPE.test(scope)) reasons.push('bad_scope');
  if (sourceStatus === 'legacy-missing') reasons.push('legacy_missing');
  if (!episodeId) reasons.push('no_episode');
  const warnings = [];
  if (sourceStatus === 'partial') warnings.push('partial_source');
  const canonical = reasons.length === 0;
  return { id: String(item && item.id || ''), scope, state, sourceStatus, episodeId, textLength: text.length, reasons, warnings, canonical };
}

function readFacts(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sessions = data.sessions || {};
  const rows = [];
  for (const [sessionKey, value] of Object.entries(sessions)) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    for (const item of items) rows.push(classify(item, sessionKey));
  }
  return rows;
}

function audit(file) {
  const rows = readFacts(file);
  const byReason = {};
  const byWarning = {};
  const byScope = {};
  const byState = {};
  for (const r of rows) {
    byState[r.state] = (byState[r.state] || 0) + 1;
    for (const warning of (r.warnings || [])) byWarning[warning] = (byWarning[warning] || 0) + 1;
    byScope[r.scope] = (byScope[r.scope] || 0) + 1;
    for (const reason of r.reasons) byReason[reason] = (byReason[reason] || 0) + 1;
  }
  const canonical = rows.filter((r) => r.canonical).length;
  return {
    total: rows.length,
    canonical,
    quarantine: rows.length - canonical,
    byState,
    byReason,
    byWarning,
    badScopes: Object.entries(byScope).filter(([scope]) => BAD_SCOPE.test(scope)).map(([scope, count]) => ({ scope, count })),
    topScopes: Object.entries(byScope).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([scope, count]) => ({ scope, count })),
    missingEpisode: rows.filter((r) => r.reasons.includes('no_episode')).length,
    legacyMissing: rows.filter((r) => r.reasons.includes('legacy_missing')).length,
  };
}

function writeManifest(file, outFile) {
  const rows = readFacts(file);
  const manifest = {
    createdAt: new Date().toISOString(),
    source: path.resolve(file),
    summary: audit(file),
    rows: rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      state: r.state,
      sourceStatus: r.sourceStatus,
      hasEpisode: Boolean(r.episodeId),
      textLength: r.textLength,
      canonical: r.canonical,
      reasons: r.reasons,
      warnings: r.warnings || [],
    })),
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = outFile + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, outFile);
  return { outFile, rows: rows.length, canonical: manifest.summary.canonical, quarantine: manifest.summary.quarantine };
}

if (require.main === module) {
  const file = process.argv[2] || path.join(__dirname, '..', 'data', 'memories.json');
  const manifestIndex = process.argv.indexOf('--manifest');
  try {
    if (manifestIndex >= 0 && process.argv[manifestIndex + 1]) {
      console.log(JSON.stringify(writeManifest(file, process.argv[manifestIndex + 1]), null, 2));
    } else {
      console.log(JSON.stringify(audit(file), null, 2));
    }
  } catch (e) {
    console.error('audit failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { audit, classify, scopeOf, writeManifest };

