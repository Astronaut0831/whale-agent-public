/**
 * 黑话运行检查：adapter health + start marker + API + candidate count。
 * 用法：node tools/check-slang-runtime.mjs
 * 退出码：0 通过；1 关键项失败。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.ADAPTER_URL || 'http://127.0.0.1:8788';
const logFile = path.join(ROOT, 'data', 'adapter.log');

async function main() {
  const out = { ok: false, checks: [] };
  const check = (name, ok, detail = '') => {
    out.checks.push({ name, ok, detail });
    return ok;
  };

  let health = null;
  try {
    const r = await fetch(BASE + '/healthz', { signal: AbortSignal.timeout(5000) });
    health = await r.json();
    check('healthz', r.ok && health.ok === true, r.status + ' ' + JSON.stringify(health));
  } catch (e) {
    check('healthz', false, String(e?.message || e));
  }

  let api = null;
  try {
    const r = await fetch(BASE + '/api/slang', { signal: AbortSignal.timeout(5000) });
    api = await r.json();
    check('slang-api', r.ok && api.ok === true, 'entries=' + (api.entries || []).length);
  } catch (e) {
    check('slang-api', false, String(e?.message || e));
  }

  let ready = null;
  try {
    const text = fs.readFileSync(logFile, 'utf8');
    const tail = text.slice(-200000);
    const lines = tail.trim().split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const row = JSON.parse(line);
        if (row.kind === 'slang-ingest-ready') ready = row;
      } catch { /* ignore */ }
    }
    check('slang-ingest-ready', Boolean(ready), ready ? JSON.stringify(ready) : 'missing in adapter.log tail');
  } catch (e) {
    check('slang-ingest-ready', false, String(e?.message || e));
  }

  const dataFile = path.join(ROOT, 'data', 'slang.json');
  const entries = api?.entries?.length || 0;
  check('candidate-store', fs.existsSync(dataFile), fs.existsSync(dataFile) ? 'exists' : 'missing (allowed before first extraction)');

  out.ok = out.checks.filter((c) => c.name !== 'candidate-store').every((c) => c.ok);
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: String(e?.message || e) }, null, 2));
  process.exit(1);
});
