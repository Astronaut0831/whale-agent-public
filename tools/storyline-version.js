'use strict';

/** M07 block versions: create/approve/rollback. Never injects into prompts. */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function load(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { current: String(d.current || ''), versions: Array.isArray(d.versions) ? d.versions : [] };
  } catch (e) {
    return { current: '', versions: [] };
  }
}

function save(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function validBlocks(blocks) {
  return (Array.isArray(blocks) ? blocks : []).filter((b) => b && b.valid === true && b.text).map((b) => ({
    month: String(b.month || ''), text: String(b.text || ''),
    citations: Array.isArray(b.citations) ? b.citations : [],
  }));
}

function createVersion({ file, blocksFile, source = 'storyline-blocks.json' } = {}) {
  const target = file || path.join(__dirname, '..', 'data', 'storyline-block-versions.json');
  const sourceData = JSON.parse(fs.readFileSync(blocksFile || path.join(__dirname, '..', 'data', 'storyline-blocks.json'), 'utf8'));
  const blocks = validBlocks(sourceData.blocks);
  if (!blocks.length) throw new Error('no valid storyline blocks');
  const data = load(target);
  const n = data.versions.length + 1;
  const version = { version: 'v' + n, createdAt: new Date().toISOString(), status: 'draft', source, hash: crypto.createHash('sha256').update(JSON.stringify(blocks)).digest('hex'), blockCount: blocks.length, blocks };
  data.versions.push(version);
  save(target, data);
  return version;
}

function approve({ file, version } = {}) {
  const target = file || path.join(__dirname, '..', 'data', 'storyline-block-versions.json');
  const data = load(target);
  const found = data.versions.find((x) => x.version === version);
  if (!found) throw new Error('version not found: ' + version);
  for (const x of data.versions) if (x.status === 'approved') x.status = 'superseded';
  found.status = 'approved';
  found.approvedAt = new Date().toISOString();
  data.current = found.version;
  save(target, data);
  return { current: data.current, version: found.version, blockCount: found.blockCount };
}

function rollback({ file, version } = {}) {
  const target = file || path.join(__dirname, '..', 'data', 'storyline-block-versions.json');
  const data = load(target);
  const found = data.versions.find((x) => x.version === version);
  if (!found) throw new Error('version not found: ' + version);
  data.current = found.version;
  save(target, data);
  return { current: data.current, status: found.status, blockCount: found.blockCount };
}

function list({ file } = {}) {
  const target = file || path.join(__dirname, '..', 'data', 'storyline-block-versions.json');
  const d = load(target);
  return { current: d.current, versions: d.versions.map((x) => ({ version: x.version, status: x.status, hash: x.hash, blockCount: x.blockCount, createdAt: x.createdAt })) };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
  const file = arg('file');
  try {
    if (args.includes('--create')) console.log(JSON.stringify(createVersion({ file, blocksFile: arg('blocks'), source: arg('source') }), null, 2));
    else if (args.includes('--approve')) console.log(JSON.stringify(approve({ file, version: arg('approve') }), null, 2));
    else if (args.includes('--rollback')) console.log(JSON.stringify(rollback({ file, version: arg('rollback') }), null, 2));
    else console.log(JSON.stringify(list({ file }), null, 2));
  } catch (e) { console.error('storyline version failed:', e.message); process.exitCode = 1; }
}

module.exports = { load, createVersion, approve, rollback, list };
