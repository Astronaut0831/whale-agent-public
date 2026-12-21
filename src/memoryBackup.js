'use strict';

/**
 * 记忆备份 / 恢复。
 *
 * 为什么需要：以前的更新方式是把文件夹整个换掉，新目录里没有 data\，
 * 用户看起来就是「更新完记忆全没了」。现在每份记忆都能导出成一个 json，
 * 换机器、换目录、重装都能搬回去；启动时也会自动留一份快照。
 */
const fs = require('node:fs');
const path = require('node:path');

const restore = require('./memory-restore');
const snapshot = require('./memory-snapshot');
const { analyze } = require('./memory-consistency');
const { createHash } = require('node:crypto');
const { writeFileAtomic } = require('./atomic-write');
const BUNDLE_VERSION = 1; // Portable exports keep the existing contract.
/** 要带走的都在 data\ 下：store=聊天记忆，persona=调教台覆盖，settings=Key/称呼/群设置 */
const FILES = [
  { key: 'store', name: 'store.json' },
  { key: 'persona', name: 'persona.json' },
  { key: 'settings', name: 'settings.json' },
  { key: 'careState', name: 'care-state.json' },
  { key: 'shareState', name: 'share-state.json' },
  // 记忆模块的其余数据（事实/规矩/自省/墓碑）
  { key: 'memories', name: 'memories.json' },
  { key: 'preferences', name: 'preferences.json' },
  { key: 'selfnotes', name: 'selfnotes.json' },
  { key: 'tombstones', name: 'tombstones.json' },
  // 原始回合/摘要/叙事线必须一起带走，否则恢复后无法续接 digest
  { key: 'episodes', name: 'memory-episodes.jsonl', raw: true },
  { key: 'digestState', name: 'memory-digest-state.json' },
  { key: 'narrative', name: 'narrative.json' },
  { key: 'consolidateState', name: 'memory-consolidate-state.json' },
  { key: 'selfnoteState', name: 'selfnote-state.json' },
];
const LOCAL_FILES = [...FILES, ...snapshot.extra];
const KEEP = 20;
/** 快照总量上限（MB）：记忆特别大时只留最近几份，别把盘塞满 */
const MAX_TOTAL_MB = 200;

function stampMs(date = new Date()) {
  return stamp(date) + '-' + String(date.getMilliseconds()).padStart(3, '0');
}

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function dataDir(root) {
  return path.join(root, 'data');
}

function backupDir(root) {
  return path.join(dataDir(root), 'backups');
}

/** 打包记忆（不落盘），返回 bundle 对象 */
const SECRET_SETTING_KEYS = ['apiKey', 'keys', 'visionApiKey', 'voiceApiKey'];

/** 把 settings 里的 Key / token 抹掉，导出的文件可以放心发给别人 */
function scrubSecrets(settings) {
  if (!settings || typeof settings !== 'object') return settings;
  const copy = JSON.parse(JSON.stringify(settings));
  for (const k of SECRET_SETTING_KEYS) delete copy[k];
  return copy;
}

function collect(root, { withSecrets = false } = {}) {
  const dir = dataDir(root);
  const bundle = {
    kind: 'whale-girl-memory',
    version: BUNDLE_VERSION,
    createdAt: new Date().toISOString(),
    withSecrets: Boolean(withSecrets),
    files: {},
  };
  for (const item of FILES) {
    const full = path.join(dir, item.name);
    let value;
    if (item.raw) {
      try { value = fs.readFileSync(full, 'utf8'); } catch { value = null; }
    } else {
      value = readJson(full);
    }
    if (value === null) continue;
    if (item.key === 'settings' && !withSecrets) value = scrubSecrets(value);
    bundle.files[item.key] = value;
  }
  return bundle;
}

// Internal snapshots include append-only audit records. Never call this from /memory/export.
function collectSnapshot(root) {
  const dir = dataDir(root);
  const before = snapshot.stamps(dir, LOCAL_FILES);
  const bundle = collect(root);
  for (const item of LOCAL_FILES) {
    const file = path.join(dir, item.name);
    if (!fs.existsSync(file)) continue;
    if (!Object.hasOwn(bundle.files, item.key)) {
      const raw = fs.readFileSync(file, 'utf8');
      try { bundle.files[item.key] = item.raw ? raw : JSON.parse(raw.replace(/^\uFEFF/, '')); }
      catch { throw new Error('无法备份 ' + item.name); }
    }
    if (item.raw) snapshot.parseRows(bundle.files[item.key], item.key);
    if (item.key === 'settings') bundle.files.settings = scrubSecrets(bundle.files.settings);
    if (bundle.files[item.key] === null) throw new Error('无法备份 ' + item.name);
  }
  if (snapshot.stamps(dir, LOCAL_FILES) !== before) throw new Error('备份期间源文件发生变化，请重试');
  return { ...bundle, version: 2, manifest: snapshot.manifest(bundle.files) };
}

function consistency(files) {
  return analyze(files, restore.facts(files.memories ?? { sessions: {} }), restore.markers(files.tombstones ?? { items: [] }));
}

function appendVerified(files, { counts, repairs }) {
  const raw = files.claims;
  const suffix = repairs.map(c => JSON.stringify(c)).join('\n') + '\n';
  const updated = raw + (raw.endsWith('\n') ? '' : '\n') + suffix;
  const after = consistency({ ...files, claims: updated });
  if (after.counts.missingClaims !== counts.missingClaims - repairs.length || after.counts.repairable)
    throw new Error('修复后校验失败');
  return { updated, counts: after.counts };
}

// Mutating callers must be the memory server. Preview tokens bind a repair to
// the exact source files, without serializing user content into an API response.
function reviewConsistency(root, approvedDigest = '') {
  const dir = dataDir(root);
  const bundle = collectSnapshot(root);
  const { counts, repairs } = consistency(bundle.files);
  const digest = snapshot.checksum(bundle.manifest);
  const report = { counts, digest, appended: 0 };
  if (!approvedDigest) return report;
  if (digest !== approvedDigest) return { ...report, conflict: true };
  if (!repairs.length) return report;
  if (counts.ledgerMismatch || counts.claimConflicts || counts.missingLedger)
    return { ...report, conflict: true };
  writeSnapshot(root, 'before-repair');
  if (snapshot.checksum(collectSnapshot(root).manifest) !== digest) return { ...report, conflict: true };
  const after = appendVerified(bundle.files, { counts, repairs });
  restore.commit(dir, new Map([['memory-claims.jsonl', after.updated]]));
  return { counts: after.counts, appended: repairs.length };
}

/** 统计一下，给页面/命令行看得懂的数字 */
function summarize(bundle) {
  const store = bundle && bundle.files && bundle.files.store;
  const sessions = store && store.sessions ? Object.keys(store.sessions) : [];
  let messages = 0;
  let notes = 0;
  for (const key of sessions) {
    const s = store.sessions[key] || {};
    if (Array.isArray(s.messages)) messages += s.messages.length;
    const profiles = s.profiles || {};
    for (const uid of Object.keys(profiles)) {
      if (Array.isArray(profiles[uid].notes)) notes += profiles[uid].notes.length;
    }
  }
  return { sessions: sessions.length, messages, notes };
}

/** 写一份快照到 data\backups\，保留最近 KEEP 份 */
function writeSnapshot(root, reason = 'manual') {
  const bundle = collectSnapshot(root);
  const { sessions, messages } = summarize(bundle);
  // 空库不占位（第一次启动时 data 是干净的）
  if (!sessions && !messages && !bundle.files.memories && !bundle.files.claims && !['manual', 'before-restore', 'before-repair'].includes(reason)) return null;

  const dir = backupDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `memory-${stampMs()}-${reason}.json`);
  // Publish the JSON last so readers never see an unfinished database pair.
  const db = path.join(dataDir(root), 'bot.db');
  if (fs.existsSync(db) && reason !== 'before-repair') {
    const name = path.basename(file, '.json') + '.db';
    const result = require('./usb').snapshotDb(db, dir, name);
    if (!result || result.degraded) throw new Error('数据库快照不完整，未发布备份');
    bundle.databaseDigest = createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex');
  }
  writeFileAtomic(file, JSON.stringify(bundle, null, 2));

  // Do not rotate away the selected input or its sidecar during a restore.
  if (reason === 'before-restore' || reason === 'before-repair') return file;

  // 只留最近 KEEP 份，别把盘塞满
  const all = fs
    .readdirSync(dir)
    .filter((n) => n.startsWith('memory-') && n.endsWith('.json'))
    .map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const old of all.slice(KEEP)) {
    try {
      fs.unlinkSync(path.join(dir, old.n));
    } catch (e) {
      console.error('[memory-backup] old snapshot delete failed:', old.n, e && e.message);
    }
  }

  // 再按总量收一次：记忆很大（比如几 MB）时，20 份可能就是几百 MB
  try {
    let files = fs
      .readdirSync(dir)
      .filter((n) => n.startsWith('memory-') && n.endsWith('.json'))
      .map((n) => ({ n, size: fs.statSync(path.join(dir, n)).size, t: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    let total = files.reduce((sum, x) => sum + x.size, 0);
    while (files.length > 3 && total > MAX_TOTAL_MB * 1024 * 1024) {
      const victim = files.pop();
      try {
        fs.unlinkSync(path.join(dir, victim.n));
        total -= victim.size;
      } catch (e) {
        console.error('[memory-backup] size-cap delete failed:', victim.n, e && e.message);
        break;
      }
    }
  } catch (e) {
    console.error('[memory-backup] size-cap cleanup failed:', e && e.message);
  }
  return file;
}

/** 导出到指定路径（用户自己选位置，比如桌面/U 盘） */
function exportTo(root, destFile, { withSecrets = false } = {}) {
  const bundle = collect(root, { withSecrets });
  bundle.reason = 'export';
  fs.mkdirSync(path.dirname(path.resolve(destFile)), { recursive: true });
  fs.writeFileSync(destFile, JSON.stringify(bundle, null, 2), 'utf8');
  return { file: destFile, ...summarize(bundle) };
}

function listBackups(root) {
  const dir = backupDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => n.startsWith('memory-') && n.endsWith('.json'))
    .map((n) => {
      const full = path.join(dir, n);
      const st = fs.statSync(full);
      const bundle = readJson(full);
      return { name: n, file: full, size: st.size, mtime: st.mtime, ...summarize(bundle) };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

/**
 * 从 bundle 恢复。恢复前先把「当前的样子」另存一份，避免误操作把新记忆也弄没。
 * 返回恢复了哪些文件。
 */
function restoreFrom(root, bundle, { dryRun = false, sidecar } = {}) {
  if (!bundle || bundle.kind !== 'whale-girl-memory') {
    throw new Error('这个文件不是鲸鲸的记忆备份（缺少 kind=whale-girl-memory）');
  }
  const files = bundle.files || {};
  const keys = Object.keys(files);
  if (!keys.length) throw new Error('备份里没有可恢复的内容');
  if (files.store && (!files.store.sessions || typeof files.store.sessions !== 'object' || Array.isArray(files.store.sessions))) {
    throw new Error('备份里的 store 结构不对（没有 sessions），为了不毁掉现在的记忆，已取消恢复');
  }
  if (files.settings && typeof files.settings !== 'object') {
    throw new Error('备份里的 settings 不是对象，已取消恢复');
  }

  const dir = dataDir(root);
  const local = snapshot.verify(bundle, LOCAL_FILES);
  const writes = new Map();
  for (const item of local ? LOCAL_FILES : FILES) {
    if (!Object.hasOwn(files, item.key)) continue;
    let value = files[item.key];
    if (item.raw) {
      snapshot.parseRows(value, item.key === 'episodes' ? '事件流' : item.key);
      writes.set(item.name, value);
      continue;
    }
    if (!value || typeof value !== 'object') throw new Error('备份格式错误 ' + item.name);
    if (item.key === 'settings') {
      if (Array.isArray(value)) throw new Error('备份中的 settings 格式错误');
      const file = path.join(dir, item.name);
      const current = fs.existsSync(file) ? readJson(file) : {};
      if (!current) throw new Error('当前 settings 无法读取');
      value = { ...current, ...value };
    }
    writes.set(item.name, JSON.stringify(value, null, 2));
  }
  if (!writes.size) throw new Error('没有可识别的备份文件');
  const plan = local ? consistency(files) : null;
  if (plan) plan.logConflicts = snapshot.conflicts(dir, files);
  const report = restore.inspect(dir, files, plan);
  if (plan) report.consistency = plan.counts;
  if (plan?.repairs.length && report.safe) {
    // Only rebuild an empty target. A populated service must use the digest-bound repair.
    if (report.currentFacts || plan.counts.missingLedger ||
        fs.existsSync(path.join(dir, 'memory-claims.jsonl')) || fs.existsSync(path.join(dir, 'tombstones.json'))) {
      report.safe = false;
      report.risks.incompleteClaimIndex = plan.counts.missingClaims;
    } else {
      const after = appendVerified(files, plan);
      writes.set('memory-claims.jsonl', after.updated);
      report.rebuiltClaims = plan.repairs.length;
    }
  }
  if (local && Boolean(bundle.databaseDigest) !== Boolean(sidecar)) throw new Error('备份数据库配对失败');
  if (sidecar) {
    const db = path.join(dir, 'bot.db');
    if ([db, sidecar].some(f => ['-wal', '-shm', '-journal'].some(ext => fs.existsSync(f + ext)))) {
      report.safe = false;
      report.risks.databaseBusy = 1;
    }
    const bytes = fs.readFileSync(sidecar);
    if (local && createHash('sha256').update(bytes).digest('hex') !== bundle.databaseDigest)
      throw new Error('备份数据库校验失败');
    if (bytes.subarray(0, 16).toString() !== 'SQLite format 3\0') throw new Error('备份数据库格式错误');
    writes.set('bot.db', bytes);
  }
  if (dryRun) return report;
  if (fs.existsSync(path.join(dir, '.memory-restore'))) throw new Error('存在未处理的恢复工作目录');
  if (!report.safe) throw Object.assign(new Error('恢复预检未通过，未写入数据'), { report });
  writeSnapshot(root, 'before-restore');
  restore.commit(dir, writes);
  return { restored: [...writes.keys()], ...summarize(bundle), rebuiltClaims: report.rebuiltClaims || 0,
    ...(sidecar ? { dbRestored: true, note: '数据库已回滚，重启服务后生效' } : {}) };
}

function restoreFromFile(root, file, { dryRun = false } = {}) {
  const bundle = readJson(file);
  if (!bundle || !/\.json$/i.test(file)) throw new Error('无法读取 JSON 备份');
  const side = String(file).replace(/\.json$/i, '.db');
  return restoreFrom(root, bundle, { dryRun, sidecar: fs.existsSync(side) ? side : null });
}

function recoverInterrupted(dir) {
  return restore.recover(dir, [...LOCAL_FILES.map(f => f.name), 'bot.db']);
}

module.exports = {
  collect,
  collectSnapshot,
  consistency,
  reviewConsistency,
  summarize,
  writeSnapshot,
  exportTo,
  listBackups,
  restoreFrom,
  restoreFromFile,
  recoverInterrupted,
  backupDir,
  FILES,
  KEEP,
};
