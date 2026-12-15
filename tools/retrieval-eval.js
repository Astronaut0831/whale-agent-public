'use strict';

/**
 * B2 retrieval eval. Copies memories.json to a temp dir, so recallPenalty /
 * useCount changes never touch production memory.
 *
 * Usage:
 *   node tools/retrieval-eval.js --variant hybrid
 *   node tools/retrieval-eval.js --variant keyword --json
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');

const ROOT = path.join(__dirname, '..');
const SCOPE = 'gui:whale';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}
function has(name) { return process.argv.includes('--' + name); }

function loadEmbedUrl() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
    return String((((c.group || {}).embedUrl) || ''));
  } catch { return ''; }
}

function matchExpected(item, expected) {
  const text = String(item && item.text || '');
  return (expected || []).some((x) => text.includes(String(x)));
}

function normalizeQuery(text) {
  const stop = /(主人|她|他|我|你|的|是|有|在|叫|什么|怎么|谁|最近|请|帮忙|一下|告诉|说|让|多|吗|呢|啊|呀|吧|嘛|哦|[？?！!。，,、])/g;
  return String(text || '').replace(stop, ' ').replace(/\s+/g, ' ').trim();
}

async function main() {
  const variant = String(arg('variant', 'hybrid'));
  if (!['hybrid', 'keyword', 'embedding'].includes(variant)) throw new Error('bad variant: ' + variant);
  const topK = Math.max(1, Number(arg('limit', 3)) || 3);
  const threshold = Math.max(0, Number(arg('threshold', 0.5)) || 0);
  const normalize = has('normalize');
  const ignoreSource = has('ignore-source');
  const ignorePenalty = has('ignore-penalty');
  const relaxLegacy = has('relax-legacy');
  const relaxKw = Number(arg('relax-kw', 0.65)) || 0.65;
  const caseFile = path.resolve(arg('case', path.join(__dirname, 'retrieval-eval-cases.json')));
  const dataFile = path.resolve(arg('data', path.join(ROOT, 'data', 'memories.json')));
  const cases = JSON.parse(fs.readFileSync(caseFile, 'utf8'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-retrieval-eval-'));
  fs.copyFileSync(dataFile, path.join(tmp, 'memories.json'));
  memories.setDataDir(tmp);
  const embedUrl = variant === 'keyword' ? '' : loadEmbedUrl();
  const mode = variant;

  const rows = [];
  let hit1 = 0, hit3 = 0, rrTotal = 0, precisionTotal = 0, negativeTotal = 0, falsePositive = 0, falsePositiveThreshold = 0;
  const negativeTopScores = [];
  const started = Date.now();
  for (const c of cases) {
    const qStart = Date.now();
    let results = [];
    let error = '';
    const queryText = normalize ? normalizeQuery(c.query) : String(c.query || '');
    try {
      results = await memories.search(SCOPE, queryText, { topK, embedUrl, mode, ignoreSource, ignorePenalty, relaxLegacy, relaxKw });
    } catch (e) {
      error = String(e && e.message || e);
    }
    const latency = Date.now() - qStart;
    const ids = results.map((x) => x.id);
    const texts = results.map((x) => String(x.text || ''));
    const scores = results.map((x) => Number(x.score) || 0);
    const topScore = scores.length ? scores[0] : 0;
    const expected = Array.isArray(c.expected) ? c.expected : [];
    const isNegative = c.negative === true || expected.length === 0;
    let rank = 0;
    if (!isNegative) {
      for (let i = 0; i < results.length; i += 1) {
        if (matchExpected(results[i], expected)) { rank = i + 1; break; }
      }
      if (rank === 1) hit1 += 1;
      if (rank > 0 && rank <= topK) hit3 += 1;
      if (rank > 0) rrTotal += 1 / rank;
      precisionTotal += rank > 0 ? 1 / Math.max(1, results.length) : 0;
    } else {
      negativeTotal += 1;
      if (results.length > 0) falsePositive += 1;
      negativeTopScores.push(topScore);
      if (topScore >= threshold) falsePositiveThreshold += 1;
    }
    rows.push({
      id: c.id, category: c.category || '', query: c.query,
      queryText,
      expected, rank, hit: rank > 0 && rank <= topK, negative: isNegative,
      falsePositive: isNegative && results.length > 0,
      falsePositiveThreshold: isNegative && topScore >= threshold,
      returned: texts, ids, scores, topScore, latency, error,
    });
  }

  const positives = rows.filter((x) => !x.negative);
  const summary = {
    variant, cases: rows.length, positives: positives.length, negatives: negativeTotal,
    normalize, ignoreSource, ignorePenalty, relaxLegacy, relaxKw,
    hit1, hit3, mrr: positives.length ? rrTotal / positives.length : 0,
    precision3: positives.length ? precisionTotal / positives.length : 0,
    falsePositive, falsePositiveRate: negativeTotal ? falsePositive / negativeTotal : 0,
    threshold,
    falsePositiveAtThreshold: falsePositiveThreshold,
    falsePositiveRateAtThreshold: negativeTotal ? falsePositiveThreshold / negativeTotal : 0,
    negativeTopScores,
    emptyPositive: positives.filter((x) => x.returned.length === 0).length,
    avgLatencyMs: Math.round((Date.now() - started) / rows.length),
  };

  if (has('json')) {
    console.log(JSON.stringify({ summary, rows }, null, 2));
  } else {
    console.log('B2 retrieval eval · ' + variant);
    console.log(JSON.stringify(summary));
    for (const x of rows) {
      const top = x.returned[0] ? x.returned[0].slice(0, 46).replace(/\n/g, ' / ') : '(empty)';
      console.log(
        x.id.padEnd(4),
        (x.rank ? '#' + x.rank : '-').padEnd(3),
        String(x.latency + 'ms').padEnd(7),
        Number(x.topScore || 0).toFixed(3).padEnd(6),
        x.query.slice(0, 24).padEnd(24),
        '→', top,
      );
    }
  }
  memories.setDataDir(path.join(ROOT, 'data'));
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
