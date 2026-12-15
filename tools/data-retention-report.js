#!/usr/bin/env node
'use strict';

/**
 * Read-only data retention report.
 * Never deletes; prints totals and the largest files so cleanup can be approved.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dataDir = process.env.WHALE_DATA_DIR || path.join(root, 'data');
const minBytes = Math.max(1, Number(process.env.WHALE_DATA_LIST_MB) || 1) * 1024 * 1024;

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    if (st.isDirectory()) walk(file, out);
    else out.push({ file, size: st.size, mtime: st.mtimeMs });
  }
  return out;
}

try {
  const files = walk(dataDir);
  const total = files.reduce((n, x) => n + x.size, 0);
  const large = files.filter((x) => x.size >= minBytes).sort((a, b) => b.size - a.size);
  const now = Date.now();
  console.log(JSON.stringify({
    ok: true,
    dataDir,
    totalBytes: total,
    totalMB: Math.round(total / 1024 / 1024 * 10) / 10,
    fileCount: files.length,
    largeThresholdMB: minBytes / 1024 / 1024,
    large: large.slice(0, 40).map((x) => ({
      file: path.relative(root, x.file),
      MB: Math.round(x.size / 1024 / 1024 * 10) / 10,
      ageDays: Math.round((now - x.mtime) / 86400000 * 10) / 10,
    })),
  }, null, 2));
} catch (e) {
  console.error(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
  process.exitCode = 1;
}
