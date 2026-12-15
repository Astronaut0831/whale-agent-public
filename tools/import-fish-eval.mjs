#!/usr/bin/env node
/**
 * fish-eval 显式导入与旧 style 数据候选统计。
 *
 * 契约（plan 2026-11-26-fish-slop-eval-foundation Task 3）：
 * - importCases 只接受显式 JSON 数组；完整 case 才允许落盘，缺字段/非法枚举整批拒绝；
 * - id 缺省为 sha256("intent|input|response")，同一内容跨运行稳定；
 * - 同一 id 已存在时跳过，不覆盖不可变 case；
 * - scanLegacy 只读旧 style-feedback.json / style-corpus.json，报告
 *   { total, complete, incomplete }，不生成 case、不伪造 input。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFishEval } from '../plugins/platform-adapter/lib/fish-eval.js';

const INTENTS = new Set(['farewell', 'share', 'request', 'fact', 'emotion', 'group']);
const SOURCES = new Set(['live', 'synthetic', 'feedback', 'corpus']);
const SPLITS = new Set(['dev', 'holdout', 'unassigned']);
const DEFAULT_SOURCE = 'synthetic';
const DEFAULT_SPLIT = 'unassigned';

const moduleFile = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(moduleFile), '..');

class UsageError extends Error {}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function requireNonEmptyString(value, field, where) {
  if (!nonEmptyString(value)) {
    throw new TypeError('importCases: ' + where + ' ' + field + ' must be a non-empty string');
  }
  return value;
}

function optionalString(value, field, where) {
  if (value === undefined) return '';
  if (typeof value !== 'string') {
    throw new TypeError('importCases: ' + where + ' ' + field + ' must be a string');
  }
  return value;
}

function requireEnum(value, field, allowed, where) {
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new TypeError(
      'importCases: ' + where + ' ' + field + ' must be one of ' + [...allowed].join(', '),
    );
  }
  return value;
}

function readJsonFile(file, label) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(label + ': cannot read ' + file + ': ' + error.message, { cause: error });
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(label + ': invalid JSON in ' + file + ': ' + error.message, { cause: error });
  }
}

function legacyItems(parsed, file) {
  if (Array.isArray(parsed)) return parsed;
  if (isPlainObject(parsed) && Array.isArray(parsed.items)) return parsed.items;
  throw new TypeError('scanLegacy: ' + file + ' must contain a JSON array or { items: [] }');
}

/** 稳定 case id：完整 sha256 hex，不依赖时间或文件位置。 */
export function stableCaseId({ intent, input, response }) {
  return crypto.createHash('sha256').update(intent + '|' + input + '|' + response, 'utf8').digest('hex');
}

function normalizeCase(entry, index) {
  const where = 'entry at index ' + index;
  if (!isPlainObject(entry)) {
    throw new TypeError('importCases: ' + where + ' must be an object');
  }

  const intent = requireNonEmptyString(entry.intent, 'intent', where);
  if (!INTENTS.has(intent)) {
    throw new TypeError(
      'importCases: ' + where + ' intent must be one of ' + [...INTENTS].join(', '),
    );
  }
  const input = requireNonEmptyString(entry.input, 'input', where);
  const response = requireNonEmptyString(entry.response, 'response', where);
  const context = optionalString(entry.context, 'context', where);
  const source = entry.source === undefined
    ? DEFAULT_SOURCE
    : requireEnum(entry.source, 'source', SOURCES, where);
  const split = entry.split === undefined
    ? DEFAULT_SPLIT
    : requireEnum(entry.split, 'split', SPLITS, where);
  const id = entry.id === undefined
    ? stableCaseId({ intent, input, response })
    : requireNonEmptyString(entry.id, 'id', where);

  return { id, intent, context, input, response, source, split };
}

/**
 * 从显式 JSON 数组导入完整 case。
 * 所有条目先校验，全部合法后才开始写盘；按 id 幂等，已存在则跳过。
 * @returns {{ total: number, imported: number, skipped: number }}
 */
export function importCases({ file, dataDir } = {}) {
  if (!nonEmptyString(file)) throw new TypeError('importCases: file is required');
  if (!nonEmptyString(dataDir)) throw new TypeError('importCases: dataDir is required');

  const parsed = readJsonFile(file, 'importCases');
  if (!Array.isArray(parsed)) {
    throw new TypeError('importCases: ' + file + ' must contain a JSON array');
  }
  const cases = parsed.map((entry, index) => normalizeCase(entry, index));

  const store = createFishEval({ dataDir });
  const existing = new Set(store.listCases().map((item) => item.id));
  let imported = 0;
  let skipped = 0;
  for (const item of cases) {
    if (existing.has(item.id)) {
      skipped += 1;
      continue;
    }
    store.addCase(item);
    existing.add(item.id);
    imported += 1;
  }
  return { total: cases.length, imported, skipped };
}

/**
 * 旧 style 数据只做候选统计：
 * complete 要求同时有非空 input 和 response/text；旧数据通常缺 input，因此不能直接当 case。
 * @returns {{ total: number, complete: number, incomplete: number }}
 */
export function scanLegacy({ feedbackFile, corpusFile } = {}) {
  if (!nonEmptyString(feedbackFile) && !nonEmptyString(corpusFile)) {
    throw new TypeError('scanLegacy: feedbackFile or corpusFile is required');
  }
  const items = [];
  if (nonEmptyString(feedbackFile)) {
    items.push(...legacyItems(readJsonFile(feedbackFile, 'scanLegacy'), feedbackFile));
  }
  if (nonEmptyString(corpusFile)) {
    items.push(...legacyItems(readJsonFile(corpusFile, 'scanLegacy'), corpusFile));
  }

  let complete = 0;
  for (const item of items) {
    if (!isPlainObject(item)) continue;
    const hasInput = nonEmptyString(item.input);
    const hasResponse = nonEmptyString(item.response) || nonEmptyString(item.text);
    if (hasInput && hasResponse) complete += 1;
  }
  return { total: items.length, complete, incomplete: items.length - complete };
}

function usage() {
  return [
    'Usage:',
    '  node tools/import-fish-eval.mjs --file <import.json> --data <fish-eval-dir>',
    '  node tools/import-fish-eval.mjs --scan [--data <data-dir>] [--feedback <file>] [--corpus <file>]',
    '',
    'Import fields: id?, intent, context?, input, response, source?, split?',
    '  intent: farewell | share | request | fact | emotion | group',
    '  source: live | synthetic | feedback | corpus (default synthetic)',
    '  split:  dev | holdout | unassigned (default unassigned)',
    'Legacy scan only reports counts; it never writes cases or invents input.',
  ].join('\n');
}

function pushOption(options, arg, value) {
  if (arg === '--file') options.file = value;
  else if (arg === '--data') options.dataDir = value;
  else if (arg === '--feedback') options.feedback = value;
  else options.corpus = value;
}

function parseArgs(argv) {
  const options = { scan: false, help: false, file: '', dataDir: '', feedback: '', corpus: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--scan') {
      options.scan = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--file' || arg === '--data' || arg === '--feedback' || arg === '--corpus') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError('missing value for ' + arg);
      }
      pushOption(options, arg, value);
      index += 1;
    } else {
      throw new UsageError('unknown argument: ' + arg);
    }
  }
  return options;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(usage());
    console.error('import-fish-eval: ' + error.message);
    return 2;
  }
  if (options.help) {
    console.log(usage());
    return 0;
  }

  try {
    if (options.scan) {
      const scanDir = options.dataDir ? path.resolve(options.dataDir) : path.join(repoRoot, 'data');
      const feedbackFile = options.feedback
        ? path.resolve(options.feedback)
        : path.join(scanDir, 'style-feedback.json');
      const corpusFile = options.corpus
        ? path.resolve(options.corpus)
        : path.join(scanDir, 'style-corpus.json');
      const result = scanLegacy({ feedbackFile, corpusFile });
      console.log(
        'scan: total=' + result.total + ' complete=' + result.complete
        + ' incomplete=' + result.incomplete,
      );
      return 0;
    }

    if (!options.file) throw new UsageError('--file is required unless --scan is used');
    if (!options.dataDir) throw new UsageError('--data is required when importing');
    const result = importCases({ file: path.resolve(options.file), dataDir: options.dataDir });
    console.log(
      'import: total=' + result.total + ' imported=' + result.imported
      + ' skipped=' + result.skipped + ' data=' + path.resolve(options.dataDir),
    );
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(usage());
      console.error('import-fish-eval: ' + error.message);
      return 2;
    }
    console.error('import-fish-eval: ' + error.message);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === moduleFile) {
  process.exitCode = main(process.argv.slice(2));
}
