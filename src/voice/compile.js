'use strict';

/**
 * Voice prompt compiler（fish-slop voice compiler Task 3）。
 *
 * 默认不启用；只有 plugins/whale-persona 收到 voice.compiler.enabled=true 时才调用。
 * 这里不做任何 I/O 之外的副作用，也不写日志、不改 config。
 */

const fs = require('node:fs');

const { loadRoleCard } = require('./role-card.js');
const { renderReplyPolicy, selectExamples, POLICY_VERSION } = require('../reply-policy.js');

const CARD_MAX = 6000;
const POLICY_MAX = 1500;
const EXAMPLES_MAX = 2500;
const COMPILER_VERSION = '1';

const RUNTIME_ROLE_FIELDS = new Set([
  'schema_version',
  'id',
  'name',
  'identity',
  'relationship',
  'personality',
  'reply_format',
  'voice',
  'expression',
  'memory_boundary',
  'capabilities',
]);

function runtimeRole(role) {
  const out = {};
  for (const key of RUNTIME_ROLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(role, key)) out[key] = role[key];
  }
  return out;
}

function ensureBudget(name, text, max) {
  const chars = String(text || '').length;
  if (chars > max) {
    const err = new Error(`${name} prompt section over budget: ${chars} > ${max}`);
    err.code = 'VOICE_PROMPT_BUDGET';
    throw err;
  }
}

function compileVoicePrompt({ role, examples = {}, version = 'voice-1', contextBudget = 0 } = {}) {
  if (!role || typeof role !== 'object') throw new TypeError('compileVoicePrompt requires role object');

  // 只拼运行时字段：examples/counterexamples 单独拼一次，legacy 只做迁移说明，不进 prompt。
  const roleText = JSON.stringify(runtimeRole(role));
  ensureBudget('role card', roleText, CARD_MAX);

  const policyText = renderReplyPolicy();
  ensureBudget('reply policy', policyText, POLICY_MAX);

  const examplesText = JSON.stringify({
    examples: examples.examples || [],
    counterexamples: examples.counterexamples || [],
  });
  ensureBudget('examples', examplesText, EXAMPLES_MAX);

  const text = [roleText, policyText, examplesText].filter(Boolean).join('\n\n');
  if (Number(contextBudget) > 0 && text.length > Number(contextBudget)) {
    const err = new Error(`voice prompt over context budget: ${text.length} > ${contextBudget}`);
    err.code = 'VOICE_PROMPT_BUDGET';
    throw err;
  }
  const fullVersion = `${version}|policy-${POLICY_VERSION}|compiler-${COMPILER_VERSION}`;
  return { text, version: fullVersion, chars: text.length, truncated: false };
}

function loadCompiledVoice({ roleCardFile, intent = null, maxExamples = 8, contextBudget = 0 } = {}) {
  if (!roleCardFile) throw new Error('voice.compiler.roleCardFile is required');
  if (!fs.existsSync(roleCardFile)) throw new Error(`role card not found: ${roleCardFile}`);
  const role = loadRoleCard(roleCardFile);
  // 没有按轮 intent 时宁可不带示例，也不要把 share 示例注入所有场景。
  const picked = intent
    ? selectExamples(role, intent, maxExamples)
    : { examples: [], counterexamples: [] };
  const exampleTag = intent ? `${intent}-${(picked.examples || []).length + (picked.counterexamples || []).length}` : 'none';
  return compileVoicePrompt({
    role,
    examples: picked,
    version: `role-${role.schema_version || '1'}-${intent || 'all'}-examples-${exampleTag}`,
    contextBudget,
  });
}

module.exports = {
  CARD_MAX,
  POLICY_MAX,
  EXAMPLES_MAX,
  compileVoicePrompt,
  loadCompiledVoice,
};
