'use strict';

/**
 * Convert the old text-substring eval cases into B2 v2 fact-id cases.
 * Gold is resolved against the current active facts; unresolved cases are skipped.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OLD = [
  path.join(__dirname, 'retrieval-eval-cases.json'),
  path.join(__dirname, 'retrieval-eval-holdout.json'),
];
const OUT = path.join(__dirname, 'retrieval-eval-v2-cases.json');
const SCOPE = 'gui:whale';

const mapStratum = (c) => {
  if (c.negative) return 'N';
  const cat = String(c.category || '');
  if (/^(achievement|identity|person|capability)$/.test(cat)) return 'K';
  if (/^(preference|relation|habit)$/.test(cat)) return 'S';
  if (/^(time|academic)$/.test(cat)) return 'T';
  return 'D';
};

function main() {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'memories.json'), 'utf8'));
  const items = (data.sessions[SCOPE] || {}).items || [];
  const active = items.filter((x) => (x.state || 'active') === 'active');
  const superseded = items.filter((x) => x.state === 'superseded');
  const old = OLD.flatMap((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
  const out = [];
  const skipped = [];
  for (const c of old) {
    const expected = Array.isArray(c.expected) ? c.expected : [];
    const gold = c.negative ? [] : active
      .filter((x) => expected.some((e) => String(x.text || '').includes(String(e))))
      .map((x) => x.id)
      .filter(Boolean);
    if (!c.negative && !gold.length) {
      skipped.push({ id: c.id, query: c.query, expected });
      continue;
    }
    const forbidden = [];
    for (const id of gold) {
      const g = active.find((x) => x.id === id);
      if (!g) continue;
      for (const s of superseded) {
        if (s.text && g.text && (String(g.text).includes(String(s.text).slice(0, 20))
          || String(s.text).includes(String(g.text).slice(0, 20)))) {
          forbidden.push(s.id);
        }
      }
    }
    out.push({
      id: c.id,
      stratum: mapStratum(c),
      query: c.query,
      gold,
      forbidden: [...new Set(forbidden)],
      noAnswer: Boolean(c.negative),
      context: { chatType: 'private' },
    });
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
  const counts = {};
  for (const c of out) counts[c.stratum] = (counts[c.stratum] || 0) + 1;
  console.log(JSON.stringify({ out: out.length, counts, skipped }, null, 2));
}

main();
