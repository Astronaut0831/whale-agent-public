'use strict';

/**
 * 鲸鲸角色卡 schema/validator（fish-slop voice compiler Task 1）。
 *
 * 实现格式是 JSON，不引入额外运行时依赖。角色卡是运行时 prompt 的结构化来源，
 * 因此这里只做严格校验：非法字段、未知字段、超限、缺 why 一律拒绝，不静默截断。
 */

const fs = require('node:fs');

const { INTENTS } = require('../reply-policy.js');

const ROLE_CARD_SCHEMA_VERSION = '1.0';
const ROLE_CARD_MAX_CHARS = 6000;
const ROLE_CARD_TRAITS_MAX = 15;
const ROLE_CARD_EXAMPLES_MAX = 20;

const TOP_LEVEL_FIELDS = new Set([
  'schema_version',
  'id',
  'name',
  'identity',
  'relationship',
  'personality',
  'reply_format',
  'voice',
  'expression',
  'examples',
  'counterexamples',
  'memory_boundary',
  'capabilities',
  // 迁移辅助字段：只保存来源/待办说明，不进入运行时语义；允许缺省。
  'legacy',
]);

const REQUIRED_TOP_LEVEL_FIELDS = [
  'schema_version',
  'id',
  'name',
  'identity',
  'relationship',
  'personality',
  'reply_format',
  'voice',
  'expression',
  'examples',
  'counterexamples',
  'memory_boundary',
  'capabilities',
];

const INTENT_KEYS = new Set(['intent', 'user', 'reply', 'why']);
const INTENT_VALUES = new Set(INTENTS);
const TRAIT_KEYS = new Set(['trait', 'when', 'behavior', 'reconsider']);
const EXPRESSION_KEYS = new Set(['when', 'effect', 'exception']);
const LEGACY_KEYS = new Set(['source', 'notes']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function checkKeys(object, allowed, path, errors) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) errors.push(`${path}: unknown field: ${key}`);
  }
}

function requireString(object, key, path, errors) {
  const value = object[key];
  if (typeof value !== 'string') {
    errors.push(`${path}.${key}: must be a string`);
    return;
  }
  if (value.trim() === '') errors.push(`${path}.${key}: must not be empty`);
}

function requireBoolean(object, key, path, errors) {
  if (typeof object[key] !== 'boolean') {
    errors.push(`${path}.${key}: must be a boolean`);
  }
}

function checkObject(parent, key, path, errors, allowedKeys) {
  const value = parent[key];
  const valuePath = `${path}.${key}`;
  if (!isPlainObject(value)) {
    errors.push(`${valuePath}: must be an object`);
    return null;
  }
  checkKeys(value, allowedKeys, valuePath, errors);
  return value;
}

function checkStringArray(value, path, errors) {
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array of strings`);
    return;
  }
  value.forEach((item, index) => {
    if (typeof item !== 'string') {
      errors.push(`${path}[${index}]: must be a string`);
    } else if (item.trim() === '') {
      errors.push(`${path}[${index}]: must not be empty`);
    }
  });
}

function checkExamples(value, path, errors) {
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array`);
    return;
  }
  value.forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${itemPath}: must be an object`);
      return;
    }
    checkKeys(item, INTENT_KEYS, itemPath, errors);
    for (const key of INTENT_KEYS) requireString(item, key, itemPath, errors);
    // 示例意图必须属于通用回复策略的 INTENTS，否则 compiler 永远选不到它。
    if (typeof item.intent === 'string' && !INTENT_VALUES.has(item.intent)) {
      errors.push(
        `${itemPath}.intent: must be one of ${INTENTS.join(', ')} (got ${JSON.stringify(item.intent)})`,
      );
    }
  });
}

function checkIdentity(role, errors) {
  const identity = checkObject(
    role,
    'identity',
    'role',
    errors,
    new Set(['self_description', 'stable_facts', 'unknowns']),
  );
  if (!identity) return;
  requireString(identity, 'self_description', 'role.identity', errors);
  if (!hasOwn(identity, 'stable_facts')) {
    errors.push('role.identity.stable_facts: missing field');
  } else {
    checkStringArray(identity.stable_facts, 'role.identity.stable_facts', errors);
  }
  if (!hasOwn(identity, 'unknowns')) {
    errors.push('role.identity.unknowns: missing field');
  } else {
    checkStringArray(identity.unknowns, 'role.identity.unknowns', errors);
  }
}

function checkRelationship(role, errors) {
  const relationship = checkObject(
    role,
    'relationship',
    'role',
    errors,
    new Set(['owner', 'friend', 'stranger', 'group']),
  );
  if (!relationship) return;
  for (const key of ['owner', 'friend', 'stranger', 'group']) {
    requireString(relationship, key, 'role.relationship', errors);
  }
}

function checkPersonality(role, errors) {
  const personality = checkObject(role, 'personality', 'role', errors, new Set(['traits']));
  if (!personality) return;
  const traits = personality.traits;
  if (!Array.isArray(traits)) {
    errors.push('role.personality.traits: must be an array');
    return;
  }
  if (traits.length > ROLE_CARD_TRAITS_MAX) {
    errors.push(
      `role.personality.traits: must have <= ${ROLE_CARD_TRAITS_MAX} items (got ${traits.length})`,
    );
  }
  traits.forEach((trait, index) => {
    const traitPath = `role.personality.traits[${index}]`;
    if (!isPlainObject(trait)) {
      errors.push(`${traitPath}: must be an object`);
      return;
    }
    checkKeys(trait, TRAIT_KEYS, traitPath, errors);
    for (const key of TRAIT_KEYS) requireString(trait, key, traitPath, errors);
  });
}

function checkReplyFormat(role, errors) {
  const replyFormat = checkObject(
    role,
    'reply_format',
    'role',
    errors,
    new Set(['default_length', 'allow_multi_bubble', 'ask_when', 'stop_when', 'group_default']),
  );
  if (!replyFormat) return;
  for (const key of ['default_length', 'ask_when', 'stop_when', 'group_default']) {
    requireString(replyFormat, key, 'role.reply_format', errors);
  }
  requireBoolean(replyFormat, 'allow_multi_bubble', 'role.reply_format', errors);
}

function checkVoice(role, errors) {
  const voice = checkObject(
    role,
    'voice',
    'role',
    errors,
    new Set(['rhythm', 'lexicon', 'imperfection', 'bubble_habit', 'anti_assistant']),
  );
  if (!voice) return;

  const rhythm = checkObject(
    voice,
    'rhythm',
    'role.voice',
    errors,
    new Set(['sentence_mix', 'fragments', 'pauses', 'unevenness']),
  );
  if (rhythm) {
    for (const key of ['sentence_mix', 'fragments', 'pauses', 'unevenness']) {
      requireString(rhythm, key, 'role.voice.rhythm', errors);
    }
  }

  const lexicon = checkObject(
    voice,
    'lexicon',
    'role.voice',
    errors,
    new Set(['preferred', 'forbidden']),
  );
  if (lexicon) {
    for (const key of ['preferred', 'forbidden']) {
      if (!hasOwn(lexicon, key)) {
        errors.push(`role.voice.lexicon.${key}: missing field`);
      } else {
        checkStringArray(lexicon[key], `role.voice.lexicon.${key}`, errors);
      }
    }
  }

  const imperfection = checkObject(
    voice,
    'imperfection',
    'role.voice',
    errors,
    new Set(['allow_incomplete', 'allow_tangent', 'allow_short_reply']),
  );
  if (imperfection) {
    for (const key of ['allow_incomplete', 'allow_tangent', 'allow_short_reply']) {
      requireBoolean(imperfection, key, 'role.voice.imperfection', errors);
    }
  }

  const bubbleHabit = checkObject(
    voice,
    'bubble_habit',
    'role.voice',
    errors,
    new Set(['private', 'group']),
  );
  if (bubbleHabit) {
    for (const key of ['private', 'group']) {
      requireString(bubbleHabit, key, 'role.voice.bubble_habit', errors);
    }
  }

  const antiAssistant = checkObject(
    voice,
    'anti_assistant',
    'role.voice',
    errors,
    new Set(['no_forced_closing', 'no_unsolicited_offer', 'can_skip']),
  );
  if (antiAssistant) {
    for (const key of ['no_forced_closing', 'no_unsolicited_offer', 'can_skip']) {
      requireBoolean(antiAssistant, key, 'role.voice.anti_assistant', errors);
    }
  }
}

function checkExpression(role, errors) {
  if (!hasOwn(role, 'expression')) return;
  const expression = role.expression;
  if (!Array.isArray(expression)) {
    errors.push('role.expression: must be an array');
    return;
  }
  expression.forEach((item, index) => {
    const itemPath = `role.expression[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${itemPath}: must be an object`);
      return;
    }
    checkKeys(item, EXPRESSION_KEYS, itemPath, errors);
    requireString(item, 'when', itemPath, errors);
    requireString(item, 'effect', itemPath, errors);
    if (hasOwn(item, 'exception')) requireString(item, 'exception', itemPath, errors);
  });
}

function checkMemoryBoundary(role, errors) {
  const boundary = checkObject(
    role,
    'memory_boundary',
    'role',
    errors,
    new Set(['attribution', 'correction', 'experience_confirmation']),
  );
  if (!boundary) return;
  for (const key of ['attribution', 'correction', 'experience_confirmation']) {
    requireString(boundary, key, 'role.memory_boundary', errors);
  }
}

function checkCapabilities(role, errors) {
  const capabilities = checkObject(
    role,
    'capabilities',
    'role',
    errors,
    new Set(['tools', 'limits']),
  );
  if (!capabilities) return;
  for (const key of ['tools', 'limits']) {
    if (!hasOwn(capabilities, key)) {
      errors.push(`role.capabilities.${key}: missing field`);
    } else {
      checkStringArray(capabilities[key], `role.capabilities.${key}`, errors);
    }
  }
}

function checkLegacy(role, errors) {
  if (!hasOwn(role, 'legacy')) return;
  const legacy = checkObject(role, 'legacy', 'role', errors, LEGACY_KEYS);
  if (!legacy) return;
  if (hasOwn(legacy, 'source')) requireString(legacy, 'source', 'role.legacy', errors);
  if (!hasOwn(legacy, 'notes')) {
    errors.push('role.legacy.notes: missing field');
  } else {
    checkStringArray(legacy.notes, 'role.legacy.notes', errors);
  }
}

/**
 * 序列化长度。角色卡预算按 JSON.stringify 后的字符数计。
 * @param {unknown} role
 * @returns {number}
 */
function roleCardChars(role) {
  try {
    const text = JSON.stringify(role);
    return typeof text === 'string' ? text.length : 0;
  } catch {
    return Infinity;
  }
}

/**
 * 校验角色卡结构。返回 {ok, errors}，不抛错；parseRoleCard 会在失败时抛出。
 * @param {unknown} role
 * @returns {{ok: boolean, errors: string[]}}
 */
function validateRoleCard(role) {
  if (!isPlainObject(role)) {
    return { ok: false, errors: ['role card: must be a JSON object'] };
  }

  const errors = [];
  checkKeys(role, TOP_LEVEL_FIELDS, 'role', errors);

  for (const key of REQUIRED_TOP_LEVEL_FIELDS) {
    if (!hasOwn(role, key)) errors.push(`role: missing field: ${key}`);
  }

  if (hasOwn(role, 'schema_version') && role.schema_version !== ROLE_CARD_SCHEMA_VERSION) {
    errors.push(
      `role.schema_version: must be "${ROLE_CARD_SCHEMA_VERSION}" (got ${JSON.stringify(role.schema_version)})`,
    );
  }
  if (hasOwn(role, 'id')) requireString(role, 'id', 'role', errors);
  if (hasOwn(role, 'name')) requireString(role, 'name', 'role', errors);

  if (hasOwn(role, 'identity')) checkIdentity(role, errors);
  if (hasOwn(role, 'relationship')) checkRelationship(role, errors);
  if (hasOwn(role, 'personality')) checkPersonality(role, errors);
  if (hasOwn(role, 'reply_format')) checkReplyFormat(role, errors);
  if (hasOwn(role, 'voice')) checkVoice(role, errors);
  checkExpression(role, errors);

  if (hasOwn(role, 'examples')) {
    checkExamples(role.examples, 'role.examples', errors);
  }
  if (hasOwn(role, 'counterexamples')) {
    checkExamples(role.counterexamples, 'role.counterexamples', errors);
  }
  const exampleCount =
    (Array.isArray(role.examples) ? role.examples.length : 0) +
    (Array.isArray(role.counterexamples) ? role.counterexamples.length : 0);
  if (exampleCount > ROLE_CARD_EXAMPLES_MAX) {
    errors.push(
      `role.examples: examples + counterexamples must have <= ${ROLE_CARD_EXAMPLES_MAX} items (got ${exampleCount})`,
    );
  }

  if (hasOwn(role, 'memory_boundary')) checkMemoryBoundary(role, errors);
  if (hasOwn(role, 'capabilities')) checkCapabilities(role, errors);
  checkLegacy(role, errors);

  const chars = roleCardChars(role);
  if (chars > ROLE_CARD_MAX_CHARS) {
    errors.push(
      `role: role card is ${chars} characters (max ${ROLE_CARD_MAX_CHARS}); refusing to load without silent truncation`,
    );
  }

  return { ok: errors.length === 0, errors };
}

/**
 * 在已通过 JSON.parse 的文本中扫描重复 key。
 *
 * JSON.parse 对重复 key 会静默保留最后一个，角色卡要求拒绝，因此这里保留一份
 * 轻量递归扫描器（不替代 JSON.parse，只在解析成功后定位重复键）。返回每个重复键
 * 的路径；不同对象里的同名 key 不算重复。
 *
 * @param {string} jsonText
 * @returns {string[]}
 */
function findDuplicateJsonKeys(jsonText) {
  const text = String(jsonText);
  const duplicates = [];
  let index = 0;

  function skipWhitespace() {
    while (index < text.length && /\s/.test(text[index])) index += 1;
  }

  function readString() {
    const start = index;
    index += 1; // opening quote
    while (index < text.length) {
      const ch = text[index];
      if (ch === '"') {
        index += 1;
        return JSON.parse(text.slice(start, index));
      }
      if (ch === '\\') {
        index += 1;
        // \uXXXX consumes u + four hex digits; other escapes consume one char.
        if (text[index] === 'u') index += 5;
        else index += 1;
        continue;
      }
      index += 1;
    }
    throw new Error('unterminated JSON string');
  }

  function skipPrimitive() {
    while (index < text.length && !/[\s,\]}]/.test(text[index])) index += 1;
  }

  function readValue(pathPrefix) {
    skipWhitespace();
    const ch = text[index];
    if (ch === '{') {
      readObject(pathPrefix);
      return;
    }
    if (ch === '[') {
      readArray(pathPrefix);
      return;
    }
    if (ch === '"') {
      readString();
      return;
    }
    skipPrimitive();
  }

  function readArray(pathPrefix) {
    index += 1; // [
    skipWhitespace();
    if (text[index] === ']') {
      index += 1;
      return;
    }
    let itemIndex = 0;
    while (index < text.length) {
      readValue(`${pathPrefix}[${itemIndex}]`);
      skipWhitespace();
      if (text[index] === ',') {
        index += 1;
        itemIndex += 1;
        continue;
      }
      if (text[index] === ']') {
        index += 1;
        return;
      }
      throw new Error('invalid JSON array');
    }
    throw new Error('unterminated JSON array');
  }

  function readObject(pathPrefix) {
    index += 1; // {
    const seen = new Set();
    skipWhitespace();
    if (text[index] === '}') {
      index += 1;
      return;
    }
    while (index < text.length) {
      skipWhitespace();
      if (text[index] !== '"') throw new Error('invalid JSON object key');
      const key = readString();
      const keyPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (seen.has(key)) duplicates.push(keyPath);
      else seen.add(key);

      skipWhitespace();
      if (text[index] !== ':') throw new Error('invalid JSON object');
      index += 1;
      readValue(keyPath);

      skipWhitespace();
      if (text[index] === ',') {
        index += 1;
        continue;
      }
      if (text[index] === '}') {
        index += 1;
        return;
      }
      throw new Error('invalid JSON object');
    }
    throw new Error('unterminated JSON object');
  }

  skipWhitespace();
  readValue('');
  return duplicates;
}

/**
 * 解析并严格校验角色卡 JSON 文本。失败抛错。
 * @param {string} jsonText
 * @returns {object}
 */
function parseRoleCard(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.trim() === '') {
    throw new Error('role card: expected JSON text');
  }
  let role;
  try {
    role = JSON.parse(jsonText);
  } catch (error) {
    throw new Error(`role card: invalid JSON: ${error.message}`);
  }
  const duplicateKeys = findDuplicateJsonKeys(jsonText);
  if (duplicateKeys.length > 0) {
    throw new Error(`role card: duplicate JSON key:\n- ${duplicateKeys.join('\n- ')}`);
  }
  const result = validateRoleCard(role);
  if (!result.ok) {
    throw new Error(`role card: invalid:\n- ${result.errors.join('\n- ')}`);
  }
  return role;
}

/**
 * 从文件读取并校验角色卡。
 * @param {string} filePath
 * @returns {object}
 */
function loadRoleCard(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`role card: cannot read ${filePath}: ${error.message}`);
  }
  // 容忍编辑器写入的 UTF-8 BOM；JSON.parse 本身不接受 BOM。
  return parseRoleCard(text.replace(/^\uFEFF/, ''));
}

module.exports = {
  ROLE_CARD_SCHEMA_VERSION,
  ROLE_CARD_MAX_CHARS,
  ROLE_CARD_TRAITS_MAX,
  ROLE_CARD_EXAMPLES_MAX,
  parseRoleCard,
  validateRoleCard,
  roleCardChars,
  loadRoleCard,
};
