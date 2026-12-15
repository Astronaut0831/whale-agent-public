'use strict';

/**
 * Deterministic no-answer logistic classifier eval.
 * Train on dev only; choose threshold on dev; verify on holdout.
 * No LLM is used.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'noanswer-features.json');
const FEATURES = [
  'queryLen', 'isQuestion', 'personalAnchor', 'poolSize', 'contentOverlap',
  'bm25Top', 'bm25Margin', 'vectorTop', 'vectorMargin', 'hybridTop', 'hybridMargin',
];

function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }
function isHoldout(id) {
  return parseInt(crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 8), 16) % 4 === 0;
}
function metrics(rows, pred, threshold) {
  const pos = rows.filter((x) => x.label === 1);
  const neg = rows.filter((x) => x.label === 0);
  const p = (x) => pred(x) >= threshold;
  const hit = (x) => x.hit3 === true;
  const retained = pos.filter(p);
  const gatedHit = retained.filter(hit).length;
  const nfp = neg.filter(p).length;
  return {
    threshold,
    positiveRetention: pos.length ? retained.length / pos.length : 0,
    gatedHit3: pos.length ? gatedHit / pos.length : 0,
    falsePositive: nfp,
    falsePositiveRate: neg.length ? nfp / neg.length : 0,
    abstainedNeg: neg.length - nfp,
  };
}
function auc(rows, pred) {
  const pos = rows.filter((x) => x.label === 1).map(pred);
  const neg = rows.filter((x) => x.label === 0).map(pred);
  let s = 0;
  for (const p of pos) for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0;
  return pos.length && neg.length ? s / (pos.length * neg.length) : 0;
}

function train(rows) {
  const n = rows.length;
  const mean = FEATURES.map((f) => rows.reduce((s, x) => s + Number(x.features[f] || 0), 0) / n);
  const sd = FEATURES.map((f, i) => {
    const v = rows.reduce((s, x) => s + (Number(x.features[f] || 0) - mean[i]) ** 2, 0) / n;
    return Math.sqrt(v) || 1;
  });
  const X = rows.map((x) => FEATURES.map((f, i) => (Number(x.features[f] || 0) - mean[i]) / sd[i]));
  const y = rows.map((x) => x.label);
  const pos = y.filter((v) => v === 1).length;
  const neg = y.length - pos;
  const wNeg = pos / Math.max(1, neg);
  const w = new Array(FEATURES.length).fill(0);
  let b = 0;
  const lr = 0.08;
  const l2 = 0.02;
  for (let epoch = 0; epoch < 3000; epoch += 1) {
    const gw = new Array(FEATURES.length).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i += 1) {
      const z = b + X[i].reduce((s, v, j) => s + v * w[j], 0);
      const err = sigmoid(z) - y[i];
      for (let j = 0; j < w.length; j += 1) gw[j] += err * X[i][j];
      gb += err;
    }
    for (let j = 0; j < w.length; j += 1) w[j] -= lr * (gw[j] / n + l2 * w[j]);
    b -= lr * (gb / n);
  }
  return {
    mean, sd, w, b,
    predict(x) {
      const z = b + FEATURES.reduce((s, f, j) => s + ((Number(x.features[f] || 0) - mean[j]) / sd[j]) * w[j], 0);
      return sigmoid(z);
    },
  };
}

function negativeBySubtype(rows, pred, threshold) {
  const out = {};
  for (const r of rows.filter((x) => x.label === 0)) {
    const k = r.subtype || 'unknown';
    const o = out[k] || (out[k] = { n: 0, falsePositive: 0 });
    o.n += 1;
    if (pred(r) >= threshold) o.falsePositive += 1;
  }
  for (const o of Object.values(out)) o.rate = o.n ? o.falsePositive / o.n : 0;
  return out;
}

function main() {
  const all = JSON.parse(fs.readFileSync(FILE, 'utf8')).cases;
  const dev = all.filter((x) => !isHoldout(x.id));
  const holdout = all.filter((x) => isHoldout(x.id));
  const model = train(dev);
  const sweep = [];
  for (let t = 0.05; t <= 0.951; t += 0.05) sweep.push(metrics(dev, model.predict, t));
  // Choose threshold maximizing gated hit3 - false-positive rate, then lower NFP.
  sweep.sort((a, b) => (b.gatedHit3 - b.falsePositiveRate) - (a.gatedHit3 - a.falsePositiveRate)
    || a.falsePositiveRate - b.falsePositiveRate || b.gatedHit3 - a.gatedHit3);
  const chosen = sweep[0];
  const devBase = metrics(dev, () => 1, 0.5);
  const holdBase = metrics(holdout, () => 1, 0.5);
  const hold = metrics(holdout, model.predict, chosen.threshold);
  const result = {
    file: FILE,
    dev: { n: dev.length, auc: auc(dev, model.predict), baseline: devBase, chosen },
    holdout: { n: holdout.length, auc: auc(holdout, model.predict), baseline: holdBase, chosen: hold, negativeBySubtype: negativeBySubtype(holdout, model.predict, chosen.threshold) },
    devNegativeBySubtype: negativeBySubtype(dev, model.predict, chosen.threshold),
    features: FEATURES,
    weights: Object.fromEntries(FEATURES.map((f, i) => [f, Number(model.w[i].toFixed(4))])),
    bias: Number(model.b.toFixed(4)),
    sweep,
  };
  console.log(JSON.stringify(result, null, 2));
}
main();
