'use strict';

/** Read-only storyline timeline v0. No model calls, no writes. */

const fs = require('node:fs');
const path = require('node:path');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function build({ dataDir } = {}) {
  const dir = dataDir || path.join(__dirname, '..', 'data');
  const memories = readJson(path.join(dir, 'memories.json'), { sessions: {} });
  const narrative = readJson(path.join(dir, 'narrative.json'), { items: [] });
  const selfnotes = readJson(path.join(dir, 'selfnotes.json'), { items: [] });
  const corrections = readJson(path.join(dir, 'memory-corrections.json'), []);
  const entries = [];

  const selfItems = (memories.sessions && memories.sessions['self:whale'] && memories.sessions['self:whale'].items) || [];
  for (const f of selfItems) {
    if (!f || (f.state || 'active') !== 'active') continue;
    entries.push({ at: Number(f.validFrom) || Number(f.ts) || 0, kind: 'self', ref: 'fact:' + String(f.id || ''), text: String(f.text || '') });
  }
  for (const n of (narrative.items || [])) {
    const at = Number(n.at) || 0;
    entries.push({ at, kind: 'narrative', ref: 'narrative:' + at + ':' + String(n.session || ''), session: String(n.session || ''), title: String(n.title || '') });
  }
  for (const s of (selfnotes.items || [])) {
    const at = Number(s.ts) || 0;
    entries.push({ at, kind: 'selfnote', ref: 'selfnote:' + at, text: String(s.text || '') });
  }
  for (const c of (Array.isArray(corrections) ? corrections : [])) {
    const at = Number(c.ts) || 0;
    entries.push({ at, kind: 'correction', ref: 'correction:' + at, scope: String(c.scope || ''), text: String(c.text || '') });
  }
  entries.sort((a, b) => b.at - a.at);
  const counts = entries.reduce((acc, e) => { acc[e.kind] = (acc[e.kind] || 0) + 1; return acc; }, {});
  return {
    total: entries.length,
    counts,
    firstAt: entries.length ? entries[entries.length - 1].at : 0,
    lastAt: entries.length ? entries[0].at : 0,
    recent: entries.slice(0, 10),
    entries,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--data-dir');
  try {
    console.log(JSON.stringify(build({ dataDir: i >= 0 ? args[i + 1] : undefined }), null, 2));
  } catch (e) { console.error('storyline failed:', e && e.message); process.exitCode = 1; }
}

module.exports = { build };
