'use strict';

/**
 * Build a proposed canonical memories store from a copy of memories.json.
 * Writes only to an explicit backup/out directory. Never replaces data/memories.json.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { classify } = require('./memory-canonical-audit');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function build({ sourceFile, outDir } = {}) {
  const source = path.resolve(String(sourceFile || path.join(__dirname, '..', 'data', 'memories.json')));
  const out = path.resolve(String(outDir || ''));
  if (!out) throw new Error('outDir required');
  if (out === path.dirname(source) || out === source) throw new Error('refusing to write into the live data directory');
  const data = readJson(source);
  const sessions = data.sessions || {};
  const proposed = {};
  const excluded = [];
  let kept = 0;
  let dropped = 0;
  for (const [key, value] of Object.entries(sessions)) {
    const items = Array.isArray(value) ? value : (value && value.items) || [];
    const keep = [];
    for (const item of items) {
      const c = classify(item, key);
      if (c.canonical) {
        keep.push(item);
        kept += 1;
      } else {
        dropped += 1;
        excluded.push({
          id: c.id,
          scope: c.scope,
          state: c.state,
          sourceStatus: c.sourceStatus,
          hasEpisode: Boolean(c.episodeId),
          reasons: c.reasons,
          warnings: c.warnings || [],
          textHash: crypto.createHash('sha256').update(String(item && item.text || '')).digest('hex'),
        });
      }
    }
    if (Array.isArray(value)) proposed[key] = keep;
    else proposed[key] = { ...value, items: keep };
  }
  const result = {
    generatedAt: new Date().toISOString(),
    source,
    sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'),
    counts: { kept, dropped, sessions: Object.keys(proposed).length },
    proposed: { sessions: proposed, updatedAt: Date.now() },
    excluded,
  };
  fs.mkdirSync(out, { recursive: true });
  const proposedFile = path.join(out, 'memories.canonical.proposed.json');
  const excludedFile = path.join(out, 'canonical-excluded.json');
  const manifestFile = path.join(out, 'CANONICAL-BUILD-MANIFEST.json');
  fs.writeFileSync(proposedFile, JSON.stringify(result.proposed, null, 1), 'utf8');
  fs.writeFileSync(excludedFile, JSON.stringify(excluded, null, 1), 'utf8');
  fs.writeFileSync(manifestFile, JSON.stringify({
    generatedAt: result.generatedAt,
    source: result.source,
    sourceSha256: result.sourceSha256,
    counts: result.counts,
    proposedFile,
    excludedFile,
    note: 'dry-run only; live memories.json was not replaced',
  }, null, 1), 'utf8');
  return { proposedFile, excludedFile, manifestFile, counts: result.counts };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out-dir');
  const sourceIndex = args.indexOf('--source');
  try {
    const r = build({
      sourceFile: sourceIndex >= 0 ? args[sourceIndex + 1] : undefined,
      outDir: outIndex >= 0 ? args[outIndex + 1] : '',
    });
    console.log(JSON.stringify(r, null, 2));
  } catch (e) {
    console.error('build failed:', e && e.message);
    process.exitCode = 1;
  }
}

module.exports = { build };
