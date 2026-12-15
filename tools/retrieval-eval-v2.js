'use strict';

/**
 * B2 v2 retrieval eval: production candidate pool + fact-id gold + forbidden IDs.
 * Runs on a temporary copy of memories.json.
 *
 *   node tools/retrieval-eval-v2.js --scorer hybrid
 *   node tools/retrieval-eval-v2.js --scorer bm25
 *   node tools/retrieval-eval-v2.js --scorer vector
 *   node tools/retrieval-eval-v2.js --scorer rrf
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const memories = require('../src/memories');
const { embedTexts, cosine } = require('../src/embed');
const { loadConfig } = require('../src/config');
const { DeepSeekClient } = require('../src/llm');

const ROOT = path.join(__dirname, '..');
const SCOPE = 'gui:whale';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}
function has(name) { return process.argv.includes('--' + name); }
function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function embedUrl() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
    return String((((c.group || {}).embedUrl) || ''));
  } catch { return ''; }
}
function gitHead() {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return ''; }
}
function pct(n, d) { return d ? n / d : 0; }

function contentTokens(text) {
  const stop = /(主人|她|他|我|你|的|是|有|在|叫|什么|怎么|谁|最近|上次|之前|现在|请|帮忙|一下|告诉|说|让|多|吗|呢|啊|呀|吧|嘛|哦|会|能|可以|喜欢|爱|觉得|知道|记得|想要|需要|吃|喝|去|来|玩|看|做|用|个|这|那|哪|里)/g;
  const s = String(text || '').replace(stop, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const out = new Set();
  for (const part of s.split(/\s+/)) {
    if (!part) continue;
    if (part.length === 1 && /^[\u4e00-\u9fff]$/.test(part)) continue;
    out.add(part);
    if (/^[\u4e00-\u9fff]+$/.test(part)) for (let i = 0; i < part.length - 1; i += 1) out.add(part.slice(i, i + 2));
  }
  return [...out];
}

function lexicalGate(pool, query) {
  const q = contentTokens(query);
  if (!q.length) return false; // no content words: don't abstain
  const text = pool.map((x) => String(x.text || '')).join('\n');
  return !q.some((t) => text.includes(t));
}

function tokens(text, mode = 'bi') {
  const s = String(text || '').toLowerCase()
    .replace(/[\s，,。.！!？?：:；;、~～…（）()【】\[\]"'“”‘’]/g, '');
  const out = [];
  if (mode === 'uni' || mode === 'both') for (const ch of s) if (/[\u4e00-\u9fff]/.test(ch)) out.push(ch);
  if (mode === 'bi' || mode === 'both') for (let i = 0; i < s.length - 1; i += 1) out.push(s.slice(i, i + 2));
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) out.push(w);
  return out;
}
function unpackVec(x) {
  if (!x || typeof x !== 'string' || !x.startsWith('b64:')) return null;
  try {
    const b = Buffer.from(x.slice(4), 'base64');
    return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  } catch { return null; }
}
function bm25Rank(pool, query, topK, tokenMode = 'bi') {
  const docs = pool.map((x) => tokens(x.text, tokenMode));
  const N = docs.length || 1;
  const avg = docs.reduce((n, d) => n + d.length, 0) / N || 1;
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const q = tokens(query, tokenMode);
  const rows = pool.map((x, i) => {
    const d = docs[i];
    const tf = new Map();
    for (const t of d) tf.set(t, (tf.get(t) || 0) + 1);
    let s = 0;
    for (const t of q) {
      const f = tf.get(t) || 0;
      if (!f) continue;
      const n = df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += idf * (f * 2.2) / (f + 1.2 * (1 - 0.75 + 0.75 * d.length / avg));
    }
    return { id: String(x.id), text: String(x.text || ''), score: s };
  });
  return rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, topK);
}
async function vectorRank(pool, query, topK, url) {
  const qv = (await embedTexts([query], { url, timeoutMs: 1500 }))[0];
  if (!qv) return [];
  return pool.map((x) => ({
    id: String(x.id), text: String(x.text || ''),
    score: cosine(qv, unpackVec(x.vector)),
  })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, topK);
}
async function judgeAnswerable(judge, query, items) {
  if (!judge || judge.isMock || !items.length) return { answerable: false, why: 'judge unavailable' };
  const list = items.slice(0, 5).map((x, i) => `${i + 1}. [${x.id}] ${String(x.text || '').slice(0, 180)}`).join('\n');
  const raw = await judge.complete({
    system: '你是长期记忆检索门控。只有候选事实能直接回答问题，才 answerable=true；不相关、只擦边、需要外部知识、或只是泛泛关系，都 answerable=false。只输出 JSON：{"answerable":true/false,"id":"命中的候选"}。',
    turns: [{ role: 'user', content: '问题：' + query + '\n候选：\n' + list }],
    maxTokens: 512,
  });
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return { answerable: false, why: 'bad json' };
  try { const j = JSON.parse(m[0]); return { answerable: j.answerable === true, why: String(j.id || '') }; }
  catch { return { answerable: false, why: 'bad json' }; }
}

function rrfRank(a, b, topK, k = 60, extra = []) {
  const m = new Map();
  const lists = [a, b, ...extra];
  for (const list of lists) list.forEach((x, i) => m.set(x.id, (m.get(x.id) || 0) + 1 / (k + i + 1)));
  const byId = new Map(lists.flat().map((x) => [x.id, x]));
  return [...m.entries()].sort((x, y) => y[1] - x[1])
    .slice(0, topK).map(([id, score]) => ({ ...byId.get(id), score }));
}

function queryAbout(q) {
  const t = String(q || '');
  if (/主人|我的|我\b/.test(t)) return 'user';
  if (/她|鲸鲸|你/.test(t)) return 'her';
  if (/我们|关系/.test(t)) return 'relation';
  return '';
}

function isTemporalQuery(q) {
  return /最近|上次|之前|现在|今天|明天|本周|下周|这周|上周|近期|刚才|刚刚|凌晨|晚上|早上|半夜|下次|当前|目前/.test(String(q || ''));
}
function recencyRank(pool, topK) {
  return pool.map((x) => ({ id: String(x.id), text: String(x.text || ''), score: Number(x.ts) || 0 }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, topK);
}

async function main() {
  const caseFile = path.resolve(arg('case', path.join(__dirname, 'retrieval-eval-v2-cases.json')));
  const dataFile = path.resolve(arg('data', path.join(ROOT, 'data', 'memories.json')));
  const topK = Math.max(1, Number(arg('topk', 10)) || 10);
  const scorer = String(arg('scorer', 'hybrid'));
  const tokenMode = String(arg('token-mode', 'bi'));
  const timeMode = String(arg('time-mode', 'off'));
  const aboutMode = String(arg('about-mode', 'off'));
  if (!['off', 'filter'].includes(aboutMode)) throw new Error('bad about-mode: ' + aboutMode);
  if (!['off', 'temporal'].includes(timeMode)) throw new Error('bad time-mode: ' + timeMode);
  if (!['uni', 'bi', 'both'].includes(tokenMode)) throw new Error('bad token-mode: ' + tokenMode);
  if (!['hybrid', 'bm25', 'vector', 'rrf'].includes(scorer)) throw new Error('bad scorer: ' + scorer);
  const split = String(arg('split', 'all'));
  const abstain = Math.max(0, Number(arg('abstain', 0)) || 0);
  const gate = String(arg('gate', 'off'));
  const judge = gate === 'llm' ? new DeepSeekClient({ config: loadConfig({ root: ROOT }), logger: { info() {}, warn() {}, debug() {} } }) : null;
  if (gate === 'llm' && (!judge || judge.isMock)) throw new Error('judge unavailable (mock/no key)');
  const allCases = JSON.parse(fs.readFileSync(caseFile, 'utf8'));
  const isHoldout = (id) => parseInt(crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 8), 16) % 4 === 0;
  const cases = split === 'holdout' ? allCases.filter((c) => isHoldout(c.id))
    : split === 'dev' ? allCases.filter((c) => !isHoldout(c.id)) : allCases;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-b2-v2-'));
  fs.copyFileSync(dataFile, path.join(tmp, 'memories.json'));
  memories.setDataDir(tmp);
  const url = embedUrl();
  const rows = [];

  for (const c of cases) {
    const started = Date.now();
    let items = [];
    let error = '';
    try {
      if (scorer === 'hybrid') {
        const r = await memories.blockForAudience(SCOPE, String(c.query || ''), {
          topK, embedUrl: url, isMaster: true, context: c.context || { chatType: 'private' },
        });
        items = r.items || [];
      } else {
        const r = await memories.blockForAudience(SCOPE, String(c.query || ''), {
          topK: 100000, poolOnly: true, isMaster: true, context: c.context || { chatType: 'private' },
        });
        let pool = r.items || [];
        if (aboutMode === 'filter' && scorer !== 'hybrid') {
          const target = queryAbout(c.query);
          const filtered = target ? pool.filter((x) => String(x.about || '') === target) : [];
          if (filtered.length) pool = filtered;
        }
        if (scorer === 'bm25') items = bm25Rank(pool, c.query, topK, tokenMode);
        if (scorer === 'vector') items = await vectorRank(pool, c.query, topK, url);
        if (scorer === 'rrf') {
          const k = bm25Rank(pool, c.query, topK, tokenMode);
          const v = await vectorRank(pool, c.query, topK, url);
          const extra = timeMode === 'temporal' && isTemporalQuery(c.query) ? [recencyRank(pool, topK)] : [];
          items = rrfRank(k, v, topK, 60, extra);
        }
      }
    } catch (e) {
      error = String(e && e.message || e);
    }
    let pool = [];
    if (gate === 'lexical') {
      const pr = await memories.blockForAudience(SCOPE, String(c.query || ''), { topK: 100000, poolOnly: true, isMaster: true, context: c.context || { chatType: 'private' } });
      pool = pr.items || [];
      if (lexicalGate(pool, c.query)) items = [];
    }
    let judgeResult = null;
    let judgeError = '';
    if (gate === 'llm' && items.length) {
      try {
        judgeResult = await judgeAnswerable(judge, c.query, items);
        if (!judgeResult.answerable) items = [];
      } catch (e) {
        judgeError = String(e && e.message || e).slice(0, 120);
        judgeResult = { answerable: true, why: 'judge_error' };
      }
    }
    const scoredItems = items.map((x) => ({ id: String(x.id || ''), text: String(x.text || ''), score: Number(x.score) || 0 }));
    if (abstain > 0 && scoredItems.length && scoredItems[0].score < abstain) items = [];
    const ids = items.map((x) => String(x.id || ''));
    const top3 = ids.slice(0, 3);
    const gold = new Set((c.gold || []).map(String));
    const forbidden = new Set((c.forbidden || []).map(String));
    const goldTop3 = top3.filter((id) => gold.has(id));
    const firstGold = ids.findIndex((id) => gold.has(id));
    const forbiddenTop3 = top3.filter((id) => forbidden.has(id));
    rows.push({
      id: c.id, stratum: c.stratum || '?', query: c.query,
      noAnswer: Boolean(c.noAnswer), gold: [...gold], forbidden: [...forbidden],
      ids, top3, scores: scoredItems.map((x) => x.score), topScore: scoredItems[0] ? scoredItems[0].score : 0,
      recall3: c.noAnswer ? 0 : pct(goldTop3.length, gold.size || 1),
      hit3: c.noAnswer ? false : goldTop3.length > 0,
      recall10: c.noAnswer ? 0 : pct(ids.filter((id) => gold.has(id)).length, gold.size || 1),
      hit10: c.noAnswer ? false : ids.slice(0, 10).some((id) => gold.has(id)),
      mrr10: firstGold >= 0 && firstGold < 10 ? 1 / (firstGold + 1) : 0,
      precision3: c.noAnswer ? 0 : pct(goldTop3.length, 3),
      severe: c.noAnswer ? false : forbiddenTop3.length > 0,
      judgeAbstained: Boolean(judgeResult && judgeResult.answerable === false),
      judgeError,
      noAnswerFP: Boolean(c.noAnswer && ids.length > 0),
      empty: !c.noAnswer && ids.length === 0,
      latency: Date.now() - started,
      error,
    });
  }

  const by = {};
  for (const r of rows) {
    const s = by[r.stratum] || (by[r.stratum] = {
      n: 0, positives: 0, negatives: 0, recall3: 0, hit3: 0, recall10: 0, hit10: 0, mrr10: 0,
      precision3: 0, severe: 0, noAnswerFP: 0, empty: 0, latency: [],
    });
    s.n += 1;
    if (r.noAnswer) s.negatives += 1; else s.positives += 1;
    s.recall3 += r.recall3;
    s.hit3 += r.hit3 ? 1 : 0;
    s.recall10 += r.recall10;
    s.hit10 += r.hit10 ? 1 : 0;
    s.mrr10 += r.mrr10;
    s.precision3 += r.precision3;
    s.severe += r.severe ? 1 : 0;
    s.noAnswerFP += r.noAnswerFP ? 1 : 0;
    s.empty += r.empty ? 1 : 0;
    s.latency.push(r.latency);
  }
  for (const s of Object.values(by)) {
    s.recall3 = pct(s.recall3, s.positives);
    s.hit3 = pct(s.hit3, s.positives);
    s.recall10 = pct(s.recall10, s.positives);
    s.hit10 = pct(s.hit10, s.positives);
    s.mrr10 = pct(s.mrr10, s.positives);
    s.precision3 = pct(s.precision3, s.positives);
    s.severeRate = pct(s.severe, s.positives);
    s.noAnswerFPRate = pct(s.noAnswerFP, s.negatives);
    s.emptyRate = pct(s.empty, s.positives);
    s.latency.sort((a, b) => a - b);
    s.p50ms = s.latency[Math.floor(s.latency.length * 0.5)] || 0;
    s.p95ms = s.latency[Math.floor(s.latency.length * 0.95)] || 0;
    delete s.latency;
  }
  const summary = {
    at: new Date().toISOString(),
    git: gitHead(),
    scorer, tokenMode, timeMode, aboutMode,
    split, abstain, gate, judgeErrors: rows.filter((r) => r.judgeError).length,
    cases: rows.length,
    memoriesSha256: hashFile(dataFile),
    casesSha256: hashFile(caseFile),
    candidatePool: 'blockForAudience',
    scope: SCOPE,
    topK,
    by,
  };
  if (has('json')) console.log(JSON.stringify({ summary, rows }, null, 2));
  else {
    console.log(JSON.stringify(summary, null, 2));
    for (const r of rows) {
      console.log(
        r.id.padEnd(4), r.stratum, r.recall3.toFixed(2), r.hit3 ? 'HIT' : '-',
        r.severe ? 'SEVERE' : '', r.noAnswerFP ? 'FP' : '',
        r.query.slice(0, 28).padEnd(28), '→', (r.top3 || []).join(','),
      );
    }
  }
  memories.setDataDir(path.join(ROOT, 'data'));
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
