'use strict';

/**
 * Episode raw sidecar 生命周期：
 * - raw 超过 rawRetentionDays → gzip 到 episode-raw-archive
 * - archive 超过 archiveRetentionDays → 删除
 *
 * 索引里的 rawRef 不改；读取层会从 archive/<hash>.json.gz 回落。
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function ageDays(mtimeMs, now) {
  return (Number(now) - Number(mtimeMs || 0)) / 86400000;
}

function runEpisodeRawMaintenance({
  dataDir,
  rawRetentionDays = 30,
  archiveRetentionDays = 180,
  now = Date.now(),
} = {}) {
  const dir = dataDir || path.join(__dirname, '..', 'data');
  const rawDir = path.join(dir, 'episode-raw');
  const archiveDir = path.join(dir, 'episode-raw-archive');
  const result = { archived: 0, deleted: 0, failed: 0, raw: 0, archive: 0 };
  if (Number(rawRetentionDays) < 0 || Number(archiveRetentionDays) < 0) return result;

  let rawFiles = [];
  try { rawFiles = fs.readdirSync(rawDir).filter((x) => x.endsWith('.json')); } catch { /* none */ }
  for (const name of rawFiles) {
    const src = path.join(rawDir, name);
    let st;
    try { st = fs.statSync(src); } catch { result.failed += 1; continue; }
    if (ageDays(st.mtimeMs, now) < Number(rawRetentionDays)) continue;
    const hash = name.replace(/\.json$/, '');
    const dst = path.join(archiveDir, hash + '.json.gz');
    try {
      fs.mkdirSync(archiveDir, { recursive: true });
      if (!fs.existsSync(dst)) {
        const raw = fs.readFileSync(src);
        fs.writeFileSync(dst, zlib.gzipSync(raw));
      }
      fs.unlinkSync(src);
      result.archived += 1;
    } catch {
      result.failed += 1;
    }
  }

  let archiveFiles = [];
  try { archiveFiles = fs.readdirSync(archiveDir).filter((x) => x.endsWith('.json.gz')); } catch { /* none */ }
  for (const name of archiveFiles) {
    const file = path.join(archiveDir, name);
    let st;
    try { st = fs.statSync(file); } catch { result.failed += 1; continue; }
    if (ageDays(st.mtimeMs, now) < Number(archiveRetentionDays)) continue;
    try { fs.unlinkSync(file); result.deleted += 1; } catch { result.failed += 1; }
  }

  try { result.raw = fs.readdirSync(rawDir).filter((x) => x.endsWith('.json')).length; } catch { /* none */ }
  try { result.archive = fs.readdirSync(archiveDir).filter((x) => x.endsWith('.json.gz')).length; } catch { /* none */ }
  return result;
}

module.exports = { runEpisodeRawMaintenance };
