#!/usr/bin/env node
'use strict';

/**
 * 外部记忆评测：从 JSONL 读 cases，在 memories.json 临时副本上跑，不写真实数据。
 *
 * 用法：
 *   node tools/memory-eval-cases.js
 *   node tools/memory-eval-cases.js --cases=evals/memory/cases.local.jsonl
 *   node tools/memory-eval-cases.js --scope=gui:whale --topK=3
 *   node tools/memory-eval-cases.js --no-embed
 *   node tools/memory-eval-cases.js --json
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

const root = path.join(__dirname, '..');
const dataDir = path.join(root, 'data');
const args = process.argv.slice(2);
const getArg = (name, fallback = '') => {
  const hit = args.find((a) => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return fallback;
  const eq = hit.indexOf('=');
  return eq >= 0 ? hit.slice(eq + 1) : true;
};
const local = path.join(root, 'evals', 'memory', 'cases.local.jsonl');
const example = path.join(root, 'evals', 'memory', 'cases.example.jsonl');
const casesFile = String(getArg('cases', fs.existsSync(local) ? local : example));
const topK = Math.max(1, Number(getArg('topK', 3)) || 3);
const noEmbed = args.includes('--no-embed');
const asJson = args.includes('--json');
const scopeArg = String(getArg('scope', '') || '');
const all = args.includes('--all');
const embedUrl = noEmbed ? '' : String(((() => {
  try { return (JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).group || {}).embedUrl || ''; } catch { return ''; }
})()));

function readCases(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const c = JSON.parse(s);
    if (!c || !c.query) throw new Error('case 需要 query: ' + s.slice(0, 80));
    if (!(c.expectNone === true) && (!Array.isArray(c.expectAny) || !c.expectAny.length)) {
      throw new Error('case 需要 expectAny[] 或 expectNone=true: ' + s.slice(0, 80));
    }
    out.push(c);
  }
  return out;
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, '');
}

function matches(text, needles) {
  const t = norm(text);
  return (needles || []).some((n) => t.includes(norm(n)));
}

(async () => {
  const cases = readCases(casesFile);
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'memories.json'), 'utf8'));
  const sessions = raw.sessions || {};
  const scopes = Object.keys(sessions);
  const defaultScope = scopeArg || scopes.sort((a, b) => (sessions[b].items || []).length - (sessions[a].items || []).length)[0];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-eval-cases-'));
  try {
    fs.copyFileSync(path.join(dataDir, 'memories.json'), path.join(tmp, 'memories.json'));
    memories.setDataDir(tmp);
    const rows = [];
    for (const c of cases) {
      const scope = String(c.scope || defaultScope);
      const r = all && !c.scope
        ? await Promise.all(scopes.map((s) => memories.blockForWithItems(s, String(c.query), { topK, embedUrl }).then((x) => ({ scope: s, items: x.items || [] }))))
        : [{ scope, items: (await memories.blockForWithItems(scope, String(c.query), { topK, embedUrl })).items || [] }];
      const flat = r.flatMap((x) => x.items.map((it) => ({ ...it, _scope: x.scope })));
      const negative = c.expectNone === true;
      const rank = negative ? -1 : flat.findIndex((it) => matches(it.text, c.expectAny || []));
      const forbidden = (c.forbiddenAny || []).some((n) => flat.some((it) => norm(it.text).includes(norm(n))));
      const negativeOk = negative && !forbidden;
      const rank1 = negative ? negativeOk : rank === 0 && !forbidden;
      const rank3 = negative ? negativeOk : rank >= 0 && rank < topK && !forbidden;
      rows.push({
        id: c.id || '',
        query: c.query,
        scope,
        expectAny: c.expectAny || [],
        negative,
        note: c.note || '',
        hit1: rank1,
        hitK: rank3,
        rank: rank >= 0 ? rank + 1 : null,
        mrr: rank >= 0 ? 1 / (rank + 1) : 0,
        forbidden,
        got: flat.slice(0, topK).map((it) => ({ scope: it._scope, text: String(it.text || '').slice(0, 80) })),
      });
    }
    const total = rows.length;
    const hit1 = rows.filter((x) => x.hit1).length;
    const hitK = rows.filter((x) => x.hitK && !x.forbidden).length;
    const mrr = total ? rows.reduce((n, x) => n + (x.forbidden ? 0 : x.mrr), 0) / total : 0;
    const caseScopes = [...new Set(cases.map((c) => String(c.scope || '')).filter(Boolean))];
    const scopeLabel = caseScopes.length > 1 ? 'mixed' : (caseScopes[0] || (all ? 'all' : defaultScope));
    const negativeCases = rows.filter((x) => x.negative).length;
    const negativeFalsePositive = rows.filter((x) => x.negative && x.forbidden).length;
    const summary = { cases: total, hit1, hitK, mrr: Number(mrr.toFixed(3)), negativeCases, negativeFalsePositive, topK, embed: Boolean(embedUrl), file: casesFile, scope: scopeArg ? scopeLabel : scopeLabel };
    if (asJson) {
      console.log(JSON.stringify({ summary, rows }, null, 2));
    } else {
      console.log('file=' + path.relative(root, casesFile) + ' scope=' + summary.scope + ' topK=' + topK + ' embed=' + (embedUrl ? 'on' : 'off'));
      for (const x of rows) {
        console.log((x.hitK && !x.forbidden ? '✓' : '✗') + ' [' + (x.rank || '-') + '] ' + x.query + ' → ' + (x.got.map((g) => g.text).join('｜') || '（无召回）'));
      }
      console.log('TOTAL hit@1=' + hit1 + '/' + total + ' hit@' + topK + '=' + hitK + '/' + total + ' MRR=' + summary.mrr);
    }
    process.exitCode = hitK === total ? 0 : 1;
  } finally {
    memories.setDataDir(dataDir);
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
})().catch((e) => { console.error(String(e && e.stack || e)); process.exitCode = 2; });
