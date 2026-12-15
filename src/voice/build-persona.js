'use strict';

/**
 * Persona prompt 选择器：默认旧路径，启用时走 voice compiler。
 * 依赖注入 readPersona/notes，便于在 commonjs 测试中验证，不直接 import ESM 插件。
 */

const path = require('node:path');

const { loadCompiledVoice } = require('./compile.js');

function buildPersonaPrompt({ file, config = {}, readPersona, notes, repoRoot, query = '' }) {
  const compiler = (config.voice && config.voice.compiler) || {};
  if (!compiler.enabled) {
    return {
      text: [readPersona(file), notes(query)].filter(Boolean).join('\n\n'),
      version: 'legacy',
      enabled: false,
    };
  }
  const roleCardFile = String(
    compiler.roleCardFile || path.join(repoRoot || process.cwd(), 'personas', 'whale.card.json'),
  );
  // 没有显式 intent 时不注入任何示例；不要默认 share 污染所有场景。
  const intent = compiler.intent ? String(compiler.intent) : null;
  const compiled = loadCompiledVoice({
    roleCardFile,
    intent,
    maxExamples: compiler.maxExamples || 8,
    contextBudget: Number(compiler.contextBudget) || 0,
  });
  return { text: compiled.text, version: compiled.version, enabled: true };
}

function buildPersonaText(args) {
  return buildPersonaPrompt(args).text;
}

function loadDefaultRoleCardPath(repoRoot) {
  return path.join(repoRoot || process.cwd(), 'personas', 'whale.card.json');
}

module.exports = { buildPersonaPrompt, buildPersonaText, loadDefaultRoleCardPath };
