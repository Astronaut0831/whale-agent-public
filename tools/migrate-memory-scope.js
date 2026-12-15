'use strict';

/**
 * 记忆 scope 迁移工具。
 *
 * 默认 dry-run，不写真实数据。
 * 用法：
 *   node tools/migrate-memory-scope.js
 *   node tools/migrate-memory-scope.js --from=wechat:u:<scope> --to=gui:whale
 *   node tools/migrate-memory-scope.js --apply --yes
 *   node tools/migrate-memory-scope.js --rollback=<backup.json> --yes
 *   node tools/migrate-memory-scope.js --data-dir=<tmpdir> ...
 *
 * 只迁移 active facts；episodes 不动。
 */

const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const getArg = (name, fallback = '') => {
  const hit = args.find((a) => a.startsWith(name + '='));
  return hit ? hit.slice(name.length + 1) : fallback;
};
const has = (name) => args.includes(name);
const apply = has('--apply');
const confirmed = has('--yes');
const target = getArg('--to', 'gui:whale');
const dataDir = path.resolve(getArg('--data-dir', path.join(__dirname, '..', 'data')));
const memoryFile = path.join(dataDir, 'memories.json');
const rollbackArg = getArg('--rollback', '');

if (apply && !confirmed) {
  console.error('refusing to write without --yes');
  process.exit(2);
}
if (rollbackArg) {
  if (!confirmed) {
    console.error('refusing rollback without --yes');
    process.exit(2);
  }
  const backup = path.resolve(rollbackArg);
  if (!fs.existsSync(backup)) {
    console.error('backup not found: ' + backup);
    process.exit(2);
  }
  const backupDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const safety = path.join(backupDir, 'memories-before-rollback-' + Date.now() + '.json');
  if (fs.existsSync(memoryFile)) fs.copyFileSync(memoryFile, safety);
  fs.copyFileSync(backup, memoryFile);
  console.log(JSON.stringify({ mode: 'rollback', backup: path.relative(path.join(__dirname, '..'), backup), safety: path.relative(path.join(__dirname, '..'), safety), memoryFile: path.relative(path.join(__dirname, '..'), memoryFile) }, null, 2));
  process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(memoryFile, 'utf8'));
const sessions = raw.sessions || {};
const active = (scope) => ((sessions[scope] || {}).items || [])
  .filter((x) => (x.state || 'active') === 'active' && String(x.text || '').trim());

const fromArg = getArg('--from', '');
const candidates = Object.keys(sessions)
  .filter((s) => s.startsWith('wechat:u:'))
  .sort((a, b) => active(b).length - active(a).length);
const from = fromArg || candidates[0] || '';
if (!from || !sessions[from]) {
  console.error('source scope not found');
  process.exit(2);
}
if (from === target) {
  console.error('source and target are the same');
  process.exit(2);
}

const source = active(from);
const existing = active(target);
const norm = (s) => String(s).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
const tri = (s) => {
  const set = new Set();
  for (let i = 0; i < Math.max(1, s.length - 2); i++) set.add(s.slice(i, i + 3));
  return set;
};
const jaccard = (a, b) => {
  const A = tri(a);
  const B = tri(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  return inter / (A.size + B.size - inter);
};

const existingText = new Set(existing.map((x) => norm(x.text)));
const existingIds = new Set(existing.map((x) => String(x.id || '')));
const additions = [];
let exact = 0;
let near = 0;
let idDup = 0;

for (const item of source) {
  const n = norm(item.text);
  if (existingText.has(n)) { exact += 1; continue; }
  if (existing.some((x) => jaccard(n, norm(x.text)) >= 0.8)) { near += 1; continue; }
  if (item.id && existingIds.has(String(item.id))) { idDup += 1; continue; }
  additions.push({ ...item, origin: item.origin || ('migrated:' + from) });
}

const mask = (s) => (s.length <= 14 ? s : s.slice(0, 12) + '…');
console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run',
  from: mask(from),
  to: target,
  sourceActive: source.length,
  targetActiveBefore: existing.length,
  exactDuplicates: exact,
  nearDuplicates: near,
  idDuplicates: idDup,
  toAdd: additions.length,
  targetActiveAfter: existing.length + additions.length,
}, null, 2));

if (!apply) {
  console.log('dry-run only; pass --apply --yes to write');
  process.exit(0);
}

const backupDir = path.join(dataDir, 'backups');
fs.mkdirSync(backupDir, { recursive: true });
const backupFile = path.join(backupDir, 'memories-before-scope-' + Date.now() + '.json');
fs.copyFileSync(memoryFile, backupFile);

const targetSession = sessions[target] || { items: [] };
targetSession.items = Array.isArray(targetSession.items) ? targetSession.items : [];
targetSession.items.push(...additions);
sessions[target] = targetSession;
raw.sessions = sessions;
raw.updatedAt = Date.now();
fs.writeFileSync(memoryFile, JSON.stringify(raw, null, 1), 'utf8');

console.log('backup=' + path.relative(path.join(__dirname, '..'), backupFile));
console.log('written=' + path.relative(path.join(__dirname, '..'), memoryFile));
