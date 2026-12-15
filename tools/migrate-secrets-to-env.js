#!/usr/bin/env node
'use strict';

/**
 * Move provider keys from local JSON files to user environment variables.
 * Default: dry-run; prints only field paths/env names/lengths, never values.
 * --apply: set user env vars, then remove keys from config/settings.
 *
 * Deliberately does not touch gateway inbound tokens: those are independent
 * service-to-service secrets and have their own lifecycle.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { writeFileAtomic } = require('../src/atomic-write.js');

const ROOT = path.resolve(__dirname, '..');
const CONFIG = path.join(ROOT, 'config.json');
const SETTINGS = path.join(ROOT, 'data', 'settings.json');
const APPLY = process.argv.includes('--apply');

const envName = {
  deepseek: 'WHALE_DEEPSEEK_API_KEY',
  zhipu: 'WHALE_ZHIPU_API_KEY',
  qwen: 'WHALE_QWEN_API_KEY',
  siliconflow: 'WHALE_SILICONFLOW_API_KEY',
  cfff: 'WHALE_CFFF_API_KEY',
  custom: 'WHALE_API_KEY',
};

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function pick(cfg, settings) {
  const provider = String(settings.provider || cfg.provider || (cfg.deepseek || {}).provider || 'deepseek');
  const rows = [];
  const add = (field, env, value, providerName) => {
    const v = String(value || '').trim();
    if (v) rows.push({ field, env, provider: providerName || provider, len: v.length });
  };
  const keys = settings.keys || {};
  for (const [name, value] of Object.entries(keys)) add('settings.keys.' + name, envName[name] || 'WHALE_' + name.toUpperCase() + '_API_KEY', value, name);
  if (settings.apiKey) add('settings.apiKey', envName[provider] || envName.custom, settings.apiKey, provider);
  if (cfg.deepseek && cfg.deepseek.apiKey) add('config.deepseek.apiKey', envName.deepseek, cfg.deepseek.apiKey, 'deepseek');
  if (cfg.memory && cfg.memory.conflictJudge && cfg.memory.conflictJudge.apiKey) add('config.memory.conflictJudge.apiKey', 'WHALE_CONFLICT_JUDGE_API_KEY', cfg.memory.conflictJudge.apiKey, 'conflictJudge');
  if (cfg.vision && cfg.vision.apiKey) add('config.vision.apiKey', 'WHALE_VISION_API_KEY', cfg.vision.apiKey, 'vision');
  return rows;
}

function setUserEnv(name, value) {
  // Pass the secret through the child environment, never through argv.
  const script = '$n=$env:WHALE_SET_NAME; $v=$env:WHALE_SET_VALUE; [Environment]::SetEnvironmentVariable($n,$v,\'User\'); if ([Environment]::GetEnvironmentVariable($n,\'User\') -ne $v) { exit 2 }';
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, WHALE_SET_NAME: name, WHALE_SET_VALUE: value },
    encoding: 'utf8',
    timeout: 20000,
  });
  if (r.status !== 0) throw new Error('set env failed: ' + name);
}

function remove(obj, keys) {
  for (const key of keys) {
    if (obj && Object.prototype.hasOwnProperty.call(obj, key)) delete obj[key];
  }
}

const cfg = readJson(CONFIG);
const settings = readJson(SETTINGS) || {};
if (!cfg) {
  console.error(JSON.stringify({ ok: false, error: 'config.json unreadable' }));
  process.exit(1);
}
const rows = pick(cfg, settings);
const unique = [...new Map(rows.map((x) => [x.env, x])).values()];
console.log(JSON.stringify({
  ok: true,
  apply: APPLY,
  providers: unique.map((x) => ({ env: x.env, fields: rows.filter((r) => r.env === x.env).map((r) => r.field), len: x.len })),
  note: APPLY ? 'setting user env and removing keys' : 'dry-run only; no files changed',
}, null, 2));

if (!APPLY) process.exit(0);

for (const row of unique) {
  const source = rows.find((r) => r.env === row.env);
  const value = (source.field.startsWith('settings.keys.')
    ? settings.keys[source.field.slice('settings.keys.'.length)]
    : source.field === 'settings.apiKey' ? settings.apiKey
      : source.field === 'config.deepseek.apiKey' ? cfg.deepseek.apiKey
        : source.field === 'config.memory.conflictJudge.apiKey' ? cfg.memory.conflictJudge.apiKey
          : cfg.vision.apiKey);
  setUserEnv(row.env, String(value));
}

// Remove only provider keys; keep gateway tokens and persona untouched.
if (settings.keys) {
  for (const name of Object.keys(settings.keys)) delete settings.keys[name];
  if (!Object.keys(settings.keys).length) delete settings.keys;
}
delete settings.apiKey;
if (cfg.deepseek) delete cfg.deepseek.apiKey;
if (cfg.memory && cfg.memory.conflictJudge) delete cfg.memory.conflictJudge.apiKey;
if (cfg.vision) delete cfg.vision.apiKey;
writeFileAtomic(SETTINGS, JSON.stringify(settings, null, 2));
writeFileAtomic(CONFIG, JSON.stringify(cfg, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, applied: unique.map((x) => x.env) }));
