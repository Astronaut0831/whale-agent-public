'use strict';

/**
 * Extract no-answer classifier features from the B2 v2 cases.
 * Temporary memories copy; never writes production memory.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const memories = require('../src/memories');
const { embedTexts, cosine } = require('../src/embed');

const ROOT = path.join(__dirname, '..');
const SCOPE = 'gui:whale';
const CASES = path.join(__dirname, 'retrieval-eval-v2-cases.json');
const OUT = path.join(ROOT, 'data', 'noanswer-features.json');

function tokens(text) {
  const s = String(text || '').toLowerCase().replace(/[\s，,。.！!？?：:；;、~～…（）()【】\[\]"'“”‘’]/g, '');
  const out = [];
  for (let i = 0; i < s.length - 1; i += 1) out.push(s.slice(i, i + 2));
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) out.push(w);
  return out;
}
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
function unpackVec(x) {
  if (!x || typeof x !== 'string' || !x.startsWith('b64:')) return null;
  try { const b = Buffer.from(x.slice(4), 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); } catch { return null; }
}
function bm25(pool, query) {
  const docs = pool.map((x) => tokens(x.text));
  const N = docs.length || 1;
  const avg = docs.reduce((n, d) => n + d.length, 0) / N || 1;
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const q = tokens(query);
  return pool.map((x, i) => {
    const d = docs[i]; const tf = new Map();
    for (const t of d) tf.set(t, (tf.get(t) || 0) + 1);
    let s = 0;
    for (const t of q) {
      const f = tf.get(t) || 0; if (!f) continue;
      const n = df.get(t) || 0;
      s += Math.log(1 + (N - n + 0.5) / (n + 0.5)) * (f * 2.2) / (f + 1.2 * (1 - 0.75 + 0.75 * d.length / avg));
    }
    return { id: x.id, score: s };
  }).sort((a, b) => b.score - a.score);
}
function margin(ranked) {
  if (!ranked.length) return 0;
  return ranked[0].score - (ranked[1] ? ranked[1].score : 0);
}
function configUrl() {
  try { const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')); return String((((c.group || {}).embedUrl) || '')); } catch { return ''; }
}

async function main() {
  const cases = JSON.parse(fs.readFileSync(CASES, 'utf8'));
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'memories.json'), 'utf8'));
  const poolAll = [];
  for (const sess of Object.values(data.sessions || {})) for (const it of sess.items || []) {
    if ((it.state || 'active') === 'active') poolAll.push(it);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-noanswer-'));
  fs.copyFileSync(path.join(ROOT, 'data', 'memories.json'), path.join(tmp, 'memories.json'));
  memories.setDataDir(tmp);
  const url = configUrl();
  const qvCache = new Map();
  const rows = [];
  for (const c of cases) {
    const r = await memories.blockForAudience(SCOPE, String(c.query || ''), { topK: 100000, poolOnly: true, isMaster: true, context: { chatType: 'private' } });
    const pool = r.items || [];
    const b = bm25(pool, c.query);
    let qv = qvCache.get(String(c.query));
    if (!qv) { qv = (await embedTexts([String(c.query)], { url, timeoutMs: 1500 }))[0]; qvCache.set(String(c.query), qv); }
    const v = pool.map((x) => ({ id: x.id, score: qv ? cosine(qv, unpackVec(x.vector)) : 0 })).sort((a, b2) => b2.score - a.score);
    const h = await memories.blockForAudience(SCOPE, String(c.query || ''), { topK: 3, embedUrl: url, isMaster: true, context: { chatType: 'private' } });
    const hRanked = (h.items || []).map((x) => ({ id: x.id, score: Number(x.score) || 0 }));
    const ct = contentTokens(c.query);
    const poolText = pool.map((x) => String(x.text || '')).join('\n');
    const overlap = ct.length ? ct.filter((t) => poolText.includes(t)).length / ct.length : 0;
    const gold = new Set((c.gold || []).map(String));
    const hTop3 = hRanked.slice(0, 3).map((x) => x.id);
    rows.push({
      id: c.id, stratum: c.stratum, subtype: c.subtype || '', label: c.noAnswer ? 0 : 1,
      hit3: c.noAnswer ? false : hTop3.some((id) => gold.has(id)),
      hit10: c.noAnswer ? false : hRanked.slice(0, 10).some((x) => gold.has(x.id)),
      features: {
        queryLen: String(c.query || '').length,
        isQuestion: /[吗呢？?]|什么|怎么|哪|谁|多少|是否/.test(String(c.query || '')) ? 1 : 0,
        personalAnchor: /主人|她|他|我|你|记得|说过|上次|最近|名字|咱们|我们/.test(String(c.query || '')) ? 1 : 0,
        poolSize: pool.length,
        contentOverlap: overlap,
        bm25Top: b[0] ? b[0].score : 0,
        bm25Margin: margin(b),
        vectorTop: v[0] ? Math.max(0, v[0].score) : 0,
        vectorMargin: margin(v),
        hybridTop: hRanked[0] ? hRanked[0].score : 0,
        hybridMargin: margin(hRanked),
      },
    });
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), cases: rows }, null, 2), 'utf8');
  memories.setDataDir(path.join(ROOT, 'data'));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(JSON.stringify({ out: OUT, rows: rows.length, negatives: rows.filter((x) => x.label === 0).length }, null, 2));
}
main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
