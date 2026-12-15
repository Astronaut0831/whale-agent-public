/**
 * 微信适配器：自己监听 HTTP（不依赖宿主的 webServer 服务）。
 * off/legacy 代理旧 bot；shadow 旁路记录；active 交给 DSH agent。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { checkToken, createSeen } from './lib/inbound.js';
import { splitBubbles } from './lib/bubbles.js';
import { createGuiBroker, extractTokenFromLog } from './lib/gui-broker.js';
import { createGuiInputStore } from './lib/gui-input-store.js';
import { withLease } from './lib/session-lease.js';
import { buildCycleControl, collectCompletedTurns, findExternalSessionInput, followupBelongsToCycle } from './lib/session-watch.js';
import { readRuntime, repoRoot, scopeOfChatId } from '../lib/runtime.js';
import { setSessionKind } from '../lib/session-kinds.js';
import * as careCooldown from '../lib/care-cooldown.js';
import trace from '../../src/trace.js';
import { resolveScope as resolveSharedScope } from '../lib/scope.js';
import * as behavior from '../lib/behavior.js';
import * as styleLearning from '../lib/style-learning.js';
import { installCrashHandlers } from './lib/crash-handlers.js';
installCrashHandlers({ repoRoot });
/** 调度优先级：聊天 cycle 高于 system（proactive/reminder）。 */
/**
 * synthetic GUI / system prompt：和主人私聊共用 GUI session，但不是聊天消息。
 * 典型来源：/api/gui/input、proactive、care、群主动话题。
 * 它们只经过 SessionScheduler，不进入 chat cycle，避免出现 wechat:gui 这种假会话。
 */
/**
 * Adapter 侧 chat cycle 编排（平台无关，可注入 broker/outbox 便于测试）。
 *
 * 职责：
 * - 入站时 dedupe.accept → coordinator.ingest → 由 adapter timer 在 settle/maxCollect
 *   后触发 coordinator.start；群聊由 handleGuiBroker 在 judge 前完成 dedupe，
 *   调用 ingest 时传 { preAccepted: true } 跳过第二次去重；
 * - 生成整个包在 scheduler.run(..., { priority: 0 }) 里执行，caller 必须把
 *   withLease + broker.prompt 一起放进 context.run；
 * - 生成完成只有 complete.action === 'publish' 才调用 context.publish（唯一 outbox 写入点）；
 * - 过期输出 discard 后重新排队；transient failure 恢复 snapshot + dedupe.release；
 * - 新 admitted 消息打断 publishing 时取消旧 cycle 未发送气泡（cancelUnsent）。
 */
import { createChatCycleWiring, CHAT_CYCLE_PRIORITY, SYSTEM_CYCLE_PRIORITY } from './lib/cycle-wiring.js';
export { createChatCycleWiring, CHAT_CYCLE_PRIORITY, SYSTEM_CYCLE_PRIORITY };
import * as corpus from '../lib/corpus.js';
import * as tasksStore from '../lib/tasks.js';
import * as bilibili from '../lib/bilibili.js';
import * as proactive from '../lib/proactive.js';
import * as care from '../lib/care.js';
import * as vision from '../lib/vision.js';
import { recentUserTexts } from './lib/recent-context.js';
import {
  setOutboxFile, enqueue, enqueueMany, OutboxStorageError, cancelUnsent, deliveredIdsForCycle,
} from './lib/outbox.js';
import { createGroupHistory } from './lib/group-history.js';
import { selectGroupContext, loadGroupContext, saveGroupContext } from './lib/group-context.js';
import { createGroupPolicy } from './lib/group-policy.js';
import { normalizeInbound as normalizeInboundEnvelope, inboundKey, createInboundDedupe } from './lib/inbound-envelope.js';
import { createCycleStore } from './lib/cycle-store.js';
import { createCycleCoordinator, cycleKey } from './lib/cycle-coordinator.js';
import { createJudgeBarrier } from './lib/judge-barrier.js';
import { createJudgeQueue } from './lib/judge-queue.js';
import { createSessionScheduler } from './lib/session-scheduler.js';
import { setAccessFiles, getAccess, updateAccess, loadSeen, recordSeen } from './lib/platform-access.js';
import { helpText } from './lib/commands.js';
import { createFishEval } from './lib/fish-eval.js';
import { createSlangStore } from '../lib/slang-store.js';
import { downloadImageForSend } from './lib/outbound-media.js';
import * as workingMemory from './lib/working-memory-client.js';
import * as storylineContext from './lib/storyline-context.js';
import { modelImageFor as buildModelImage, sweepMediaTemp as sweepMediaCache } from './lib/media-cache.js';
import { buildCyclePromptText, buildGroupHistoryBlock, buildQuoteRefsBlock, buildCleanGroupTranscript, formatCycleEnvelopeLine, isControlText } from './lib/cycle-text.js';
import { withImageMapping, mergeCyclePromptImages } from './lib/cycle-images.js';
import { saveInboundImage } from './lib/inbound-media.js';
import { createQuoteRefStore } from './lib/quote-refs.js';
import { parseInlineQuote } from './lib/quote-text.js';
import { acquireSingleInstance } from './lib/single-instance.js';
import { saveOriginalImage } from './lib/current-image-download.js';
import { resolveQuoteHit } from './lib/quote-hit.js';
import { loadChatSessions, saveChatSessions } from './lib/chat-sessions.js';
import { rememberSlangSession } from './lib/slang-session-map.js';
import { writePromptContext as writePromptContextStore, appendPromptContext as appendPromptContextStore } from './lib/prompt-context-store.js';
import { readBody, sendJson, proxyRaw } from './lib/http-utils.js';
import { collectHistoryImages } from './lib/history-images.js';
import { createGroupJudgeAdmission } from './lib/group-admission.js';
export { createGroupJudgeAdmission };
import { recoverInterruptedCycles } from './lib/cycle-recovery.js';
export { recoverInterruptedCycles };
import { createBridgeRoutes } from './lib/bridge-routes.js';
export { applyOutboxAck } from './lib/outbox-ack.js';
import { readWhaleConfig, readMode } from './lib/config-read.js';
import { isSkipReply, pingPayload } from './lib/misc.js';
import { enqueueLocalMedia } from './lib/local-media.js';
import { installImageApproval } from './lib/image-approval.js';
export { pingPayload };
import {
  clipEvalText, formatEvalCase, formatQuickEvalRating, summarizeEvalCases,
  formatEvalStats, formatEvalList, formatEvalRatingConfirm,
} from './lib/eval-summary.js';
import { extractCommand, EVAL_USAGE, parseQuickEval, parseEvalTags, parseEvalRatingArgs } from './lib/eval-parse.js';
import { readSessionAsOfSeq, readSessionRecords } from './lib/gui-session-read.js';
import { detectExternalGuiInput as detectExternalGuiInputStore } from './lib/gui-session-input.js';
import { isSyntheticGuiInput, taskChatType } from './lib/payload.js';
export { isSyntheticGuiInput };
import { createSlangIngest } from './lib/slang-ingest.js';
import { createChatBatcher } from './lib/wechat-batch.js';
import { getTaskSession, saveTaskSession } from './lib/task-sessions.js';
const localRequire = createRequire(import.meta.url);
let loadLegacyConfig = null;
let identityApi = null;
let identityStore = null;
let llmConfigApi = null;
let StickerService = null;
let DeepSeekClient = null;
let legacyPrefs = null;
let legacyUsb = null;
let legacyStickers = null;
try {
  loadLegacyConfig = localRequire('../../src/config.js').loadConfig;
  llmConfigApi = localRequire('../../src/config.js');
  StickerService = localRequire('../../src/stickerService.js').StickerService;
  legacyStickers = localRequire('../../src/stickers.js');
  DeepSeekClient = localRequire('../../src/llm.js').DeepSeekClient;
  identityApi = localRequire('../../src/identity.js');
  identityStore = localRequire('../../tools/identity-store.js');
  legacyPrefs = localRequire('../../src/prefs.js');
  legacyUsb = localRequire('../../src/usb.js');
} catch { /* optional legacy features */ }
export const name = 'platform-adapter';
export const inject = [];
const DEFAULTS = {
  host: '127.0.0.1',
  port: 8788,
  legacyEnabled: false,
  legacyBase: '',
  coreSendUrl: '',
  outboxFile: path.join(repoRoot, 'data', 'outbox.json'),
  seenFile: path.join(repoRoot, 'data', 'inbound-seen.json'),
  dataDir: path.join(repoRoot, 'data'),
  root: repoRoot,
  selfnoteStateFile: path.join(repoRoot, 'data', 'selfnote-state.json'),
  taskTimeoutMs: 600000,
  taskSessionsFile: path.join(repoRoot, 'data', 'task-sessions.json'),
  taskWorkspaceId: '',
  groupHistoryFile: path.join(repoRoot, 'data', 'group-history.jsonl'),
  groupStateFile: path.join(repoRoot, 'data', 'group-state.json'),
  groupEnabled: false,
  whaleConfigPath: path.join(repoRoot, 'config.json'),
  modeFile: path.join(repoRoot, 'data', 'core-mode.json'),
  sessionsFile: path.join(repoRoot, 'data', 'core-sessions.json'),
  logFile: path.join(repoRoot, 'data', 'adapter.log'),
  personaFile: path.join(repoRoot, 'personas', 'whale-agent.md'),
  botDbFile: path.join(repoRoot, 'data', 'bot.db'),
  workspace: path.resolve(repoRoot, '..', 'whale'),
  memoryUrl: 'http://127.0.0.1:8791',
  timeoutMs: 60000,
  headlessTimeoutMs: 180000,
  runner: 'resident',
  headlessProfile: 'whale-headless',
  taskProfile: 'whale-headless-task',
  guiBroker: {
    enabled: false,
    guiInput: false,
    url: 'http://127.0.0.1:3080',
    token: '',
    tokenFile: path.join(repoRoot, 'data', 'gui-3080.log'),
    routes: ['master', 'groups'],
    sessionId: '',
    timeoutMs: 120000,
  },
  // Image payloads arrive as base64; bridge caps raw at 25MB (~34MB base64).
  maxBodyBytes: 40 * 1024 * 1024,
  // Cycle coordinator：同一 chat 同时只有一轮生成；状态从第一版起持久化。
  cycle: {
    file: path.join(repoRoot, 'data', 'cycles.json'),
    dedupeFile: path.join(repoRoot, 'data', 'cycle-inbound-seen.json'),
    settleMs: 300,
    maxCollectMs: 2000,
    retryBaseMs: 1000,
    retryMaxMs: 30000,
  },
};
export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...(config || {}) };
  styleLearning.setStyleDataDir(cfg.dataDir);
  // fish-eval 只落本地 data/fish-eval；命令层不直接读写 JSONL。
  const fishEval = createFishEval({ dataDir: path.join(cfg.dataDir, 'fish-eval') });
  // 多端共享黑话库：adapter 是唯一写入者；QQ/微信只提交候选，控制台审核。
  const slangStore = createSlangStore({ dataDir: cfg.dataDir });
  // 简版评测：记住每个主人私聊当前发出的 case；不持久化，adapter 重启后重新 /eval next。
  const evalActive = new Map();
  cfg.guiBroker = { ...DEFAULTS.guiBroker, ...((config && config.guiBroker) || {}) };
  cfg.cycle = { ...DEFAULTS.cycle, ...((config && config.cycle) || {}) };
  const runtime = readRuntime({ runtimeFile: cfg.runtimeFile });
  if (runtime.guiSessionId) {
    try { setSessionKind(String(runtime.guiSessionId), { kind: 'chat', scope: 'gui:whale', title: '鲸鲸', source: 'adapter' }, cfg); } catch { /* kind best effort */ }
  }
  // Runtime state is authoritative for the live GUI token file; a stale profile
  // tokenFile must not shadow the token written by the current `dsh web` process.
  if (runtime.guiTokenFile) cfg.guiBroker.tokenFile = String(runtime.guiTokenFile);
  const whale = readWhaleConfig(cfg.whaleConfigPath);
  let visionConfig = whale;
  try {
    if (loadLegacyConfig) visionConfig = loadLegacyConfig({ root: cfg.root });
  } catch { /* keep raw config */ }
  let stickerService = null;
  try {
    if (StickerService) stickerService = new StickerService(visionConfig);
  } catch { /* sticker library optional */ }
  let careLlm = null;
  try {
    if (DeepSeekClient) careLlm = new DeepSeekClient({ config: visionConfig, logger: { info() {}, warn() {}, debug() {} } });
  } catch { /* care falls back to templates */ }
  // 根 config.json 的 slang 是本地运行配置；profile patch 不承载该字段。
  let rootConfig = {};
  try { rootConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'config.json'), 'utf8')) || {}; } catch { rootConfig = {}; }
  const buildJudgeLlm = (input = {}) => {
    try {
      const provider = String(input.provider || '').trim();
      const preset = llmConfigApi && llmConfigApi.PROVIDERS ? llmConfigApi.PROVIDERS[provider] : null;
      if (!provider || !preset) return null;
      const apiKey = String(input.apiKey || '').trim();
      if (!apiKey) return null;
      const clone = JSON.parse(JSON.stringify(visionConfig || {}));
      clone.llm = {
        provider,
        baseUrl: String(input.baseUrl || preset.baseUrl || '').trim(),
        model: String(input.model || preset.model || '').trim(),
        apiKey,
      };
      clone.paths = { ...(clone.paths || {}), settingsFile: path.join(cfg.dataDir, 'judge-settings.json') };
      clone.deepseek = { ...(clone.deepseek || {}), timeoutMs: Math.max(1000, Number(input.timeoutMs) || 8000), maxTokens: 512 };
      return new DeepSeekClient({ config: clone, logger: { info() {}, warn() {}, debug() {} } });
    } catch { return null; }
  };
  let judgeLlm = buildJudgeLlm(rootConfig.judge || {});
  const judgeModel = () => judgeLlm || careLlm;
  // 风格归纳使用独立模型，避免 care 切到短超时网关后把长 prompt 截断。
  const styleLlm = (() => {
    const s = rootConfig.styleLlm || {};
    const d = rootConfig.deepseek || {};
    const apiKey = String(s.apiKey || d.apiKey || '').trim();
    const baseUrl = String(s.baseUrl || d.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
    const model = String(s.model || 'deepseek-chat');
    if (!apiKey) return null;
    return {
      isMock: false,
      complete: async ({ system, turns = [], maxTokens = 900 } = {}) => {
        const messages = [];
        if (system) messages.push({ role: 'system', content: system });
        for (const t of turns) if (t && t.role) messages.push({ role: t.role, content: String(t.content || '') });
        const r = await fetch(baseUrl + '/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.2 }),
          signal: AbortSignal.timeout(120000),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error('style LLM HTTP ' + r.status + (data.error?.message ? ': ' + data.error.message : ''));
        const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (!String(out || '').trim()) throw new Error('style LLM empty response');
        return String(out);
      },
    };
  })();
  const slangConfig = cfg.slang || rootConfig.slang || {};
  const slangIngest = slangConfig.enabled === true && judgeModel() && !judgeModel().isMock
    ? createSlangIngest({ store: slangStore, complete: (input) => judgeModel().complete(input), logger: (entry) => log(entry) })
    : null;
  const groupHistory = createGroupHistory(cfg.groupHistoryFile);
  const groupContextFile = path.join(cfg.dataDir, 'group-context.json');
  const groupContext = loadGroupContext(groupContextFile);
  const groupJudge = judgeModel() && !judgeModel().isMock
    ? async ({ history: hist, senderName, text }) => {
      const recent = (hist || []).slice(-8)
        .map((m) => (m.role === 'assistant' ? '鲸鲸' : (m.name || '群友')) + '：' + String(m.text || '').slice(0, 80))
        .join('\n');
      const system = '你是群聊语境判断器。根据最近几条消息，判断【最新一句】主要是在说给“鲸鲸”听，还是在说给群里其他人听。'
        + '只输出 JSON：{"toBot":true,"reason":"不超过15字"} 或 {"toBot":false,"reason":"..."}。不要输出别的字。';
      const out = await judgeModel().complete({
        system,
        turns: [{ role: 'user', content: '【最近消息】\n' + recent + '\n\n【最新一句】\n' + (senderName || '群友') + '：' + String(text || '').slice(0, 120) }],
        maxTokens: 300,
        skipGovernor: true,
      });
      const m = String(out || '').match(/\{[\s\S]*\}/);
      if (!m) return { toBot: true, reason: '没读懂' };
      const o = JSON.parse(m[0]);
      return { toBot: o.toBot !== false, reason: String(o.reason || '').slice(0, 20) };
    }
    : null;
  const groupPolicy = createGroupPolicy({
    config: visionConfig,
    history: groupHistory,
    stateFile: cfg.groupStateFile,
    judge: groupJudge,
    behavior: behavior,
  });
  const masterWxid = String(((whale.persona || {}).master || {}).wxids?.[0] || '');
  const qqOwner = () => String(cfg.qqOwner || process.env.WHALE_QQ_OWNER || getAccess('qq')?.owner || '');
  const token = String(process.env.WHALE_WECHAT_INBOUND_TOKEN || ((whale.gateway || {}).wechat || {}).inboundToken || '');
  // Cheap first-stage gate: full recent group context, tiny output. The full
  // GUI agent is only invoked when this decides the message is worth answering.
  async function judgeGroupReply({ chatId, text, senderName, senderId = '', atMe, replyToBot, images = [], msgId = '' }) {
    const t = String(text || '');
    const addressedText = /[@＠]\s*(哦鲸鲸|鲸鲸)/.test(t) || /(哦鲸鲸|鲸鲸).*(在吗|在不在|出来|回我)/.test(t);
    if (atMe || replyToBot || addressedText) return { reply: true, reason: 'addressed' };
    // If the cheap judge is unavailable, default to SKIP for non-addressed
    // traffic: failing open would send every group message through the full agent.
    if (!judgeModel() || judgeModel().isMock) return { reply: false, reason: 'judge_unavailable' };
    const build = (limit, cap) => {
      const hist = (groupHistory.load(chatId, limit) || [])
        .filter((m) => !msgId || String(m.msgId || '') !== String(msgId));
      let transcript = hist
        .map((m) => {
          const who = m.role === 'assistant' ? '鲸鲸' : (m.name || '群友') + (m.uid ? '（' + m.uid + '）' : '');
          return who + '：' + String(m.text || '').replace(/\s+/g, ' ').slice(0, 260);
        })
        .join('\n') || (senderName || '群友') + (senderId ? '（' + senderId + '）' : '') + '：' + String(text || '').slice(0, 300);
      if (transcript.length > cap) transcript = transcript.slice(-cap);
      return transcript;
    };
    const system = '你是群聊里的鲸鲸的接话判断器。根据群聊上下文判断：鲸鲸现在该不该接这句话。'
      + '【群聊上下文】只是背景，末尾【最新一句】才是现在要判断的消息；背景里出现过的内容不代表对方在复读。'
      + '被点名、被引用、有人直接问她、向她求助或情绪明显需要回应 → REPLY。'
      + '普通群聊、别人互聊、刷屏、无意义重复、她插不上话 → SKIP。'
      + '只输出 REPLY 或 SKIP，不要解释，不要加标点。';
    const tryOnce = async (limit, cap, useImage = true) => {
      const userText = '【群聊上下文】\n' + build(limit, cap)
        + '\n\n【最新一句】\n' + (senderName || '群友') + (senderId ? '（' + senderId + '）' : '') + '：' + String(text || '').slice(0, 1000)
        + (useImage && images.length ? '\n【当前图片发送者】' + (senderName || '群友') + (senderId ? '（' + senderId + '）' : '') : '');
      const content = (useImage && images.length)
        ? [
          { type: 'text', text: userText },
          { type: 'image_url', image_url: { url: 'data:' + String(images[0].mediaType || 'image/jpeg') + ';base64,' + String(images[0].data || '') } },
        ]
        : userText;
      const out = await judgeModel().complete({
        system,
        turns: [{ role: 'user', content }],
        maxTokens: 256,
        skipGovernor: true,
      });
      const raw = String(out || '').trim().toUpperCase();
      return { reply: raw.includes('REPLY'), raw: raw.slice(0, 20) };
    };
    try {
      const first = await tryOnce(60, 16000, true);
      log({ kind: 'group-judge', chatId, reply: first.reply, raw: first.raw, image: Boolean(images.length) });
      return first.reply ? { reply: true, reason: 'judge_reply' } : { reply: false, reason: 'judge_skip' };
    } catch (firstError) {
      try {
        const second = await tryOnce(20, 6000, false);
        log({ kind: 'group-judge-retry', chatId, reply: second.reply, raw: second.raw });
        return second.reply ? { reply: true, reason: 'judge_reply' } : { reply: false, reason: 'judge_skip' };
      } catch (e) {
        log({ kind: 'group-judge-fail', chatId, error: String(e && e.message).slice(0, 120) });
        return { reply: false, reason: 'judge_fail' };
      }
    }
  }
  async function observeGroupMessage({ platform, chatId, senderName, text, msgId, ts }) {
    try {
      if (!cfg.memoryUrl) return;
      const scope = String(platform || 'wechat') + ':g:' + String(chatId || '');
      const stable = String(msgId || '').trim()
        || crypto.createHash('sha1').update(scope + ':' + senderName + ':' + text + ':' + ts).digest('hex');
      await fetch(String(cfg.memoryUrl).replace(/\/+$/, '') + '/observe', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
        body: JSON.stringify({
          scope,
          user: (senderName || '群友') + '：' + String(text || ''),
          assistant: '',
          ts: Number(ts) || Date.now(),
          episodeId: String(platform || 'wechat') + ':group:' + String(chatId || '') + ':' + stable,
        }),
        signal: AbortSignal.timeout(3000),
      });
    } catch (e) { log({ kind: 'group-episode-fail', chatId, error: String(e && e.message).slice(0, 120) }); }
  }
  const writeWhaleConfig = (obj) => {
    try {
      localRequire('../../src/atomic-write.js').writeFileAtomic(cfg.whaleConfigPath, JSON.stringify(obj, null, 2));
      return true;
    } catch (e) {
      log({ kind: 'whale-config-write-fail', error: String(e && e.message || e).slice(0, 200) });
      return false;
    }
  };
  const snowlumaAction = async (action, params = {}) => {
    const qqRoot = String(process.env.QQ_BRIDGE_ROOT || cfg.qqRoot || path.resolve(path.dirname(repoRoot), '..', 'research', 'qq-bridge'));
    const cfgFile = path.join(qqRoot, 'config.json');
    let bridgeCfg = {};
    try { bridgeCfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch { /* optional */ }
    const base = String((bridgeCfg.snowluma && bridgeCfg.snowluma.httpUrl) || 'http://127.0.0.1:3000').replace(/\/+$/, '');
    const dir = String(process.env.SNOWLUMA_CONFIG_DIR || 'D:/SnowLuma/config');
    let tokens = [];
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!/^onebot_.*\.json$/.test(f)) continue;
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        for (const s of (j.networks && j.networks.httpServers) || []) if (s.accessToken) tokens.push(String(s.accessToken));
      }
    } catch { /* no token dir */ }
    let lastErr = 'no snowluma http token';
    for (const token of [...new Set(tokens)]) {
      try {
        const r = await fetch(base + '/', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
          body: JSON.stringify({ action, params }),
          signal: AbortSignal.timeout(10000),
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d && d.status === 'ok') return d.data;
        lastErr = String(d && d.wording || ('snowluma HTTP ' + r.status));
      } catch (e) { lastErr = String(e && e.message || e); }
    }
    throw new Error(lastErr);
  };
  const lastMediaByScope = new Map();
  const quoteStore = createQuoteRefStore({ file: path.join(cfg.dataDir, 'quote-refs.json'), log: (x) => log(x) });
  let lastQqPrivateChatId = '';
  let lastActiveChat = null;
  const writePromptContext = (sessionId, text) => writePromptContextStore(cfg.dataDir, sessionId, text, { log });
  const appendPromptContext = (sessionId, text) => appendPromptContextStore(cfg.dataDir, sessionId, text, { log });
  const quoteScopeOf = (platform, chatType, chatId) => String(platform) + ':' + (chatType === 'group' ? 'g' : 'u') + ':' + String(chatId);
  const rememberQuoteRefs = (scope, chatId, currentMsgId = '') => quoteStore.remember(scope, groupHistory.load(chatId, 20) || [], currentMsgId);
  const resolveQuoteRef = (scope, ref) => quoteStore.resolve(scope, ref);
  const mediaTempRoot = path.join(cfg.dataDir, 'media-temp');
  const modelImageFor = (src) => buildModelImage(src, { repoRoot, log });
  const sweepMediaTemp = () => sweepMediaCache(mediaTempRoot);
  sweepMediaTemp();
  setInterval(sweepMediaTemp, 3600 * 1000).unref?.();
  const memoryFetch = async (pathName, body = null, method = 'POST') => {
    const r = await fetch(String(cfg.memoryUrl).replace(/\/+$/, '') + pathName, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { 'x-bot-token': token } : {}) },
      body: method === 'GET' || body === null ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.ok === false) throw new Error(d.error || ('memory HTTP ' + r.status));
    return d;
  };
  corpus.setDataDir(cfg.dataDir)
  proactive.setDataDir(cfg.dataDir)
    if (behavior) { try { behavior.setDataDir(cfg.dataDir); } catch { /* ignore */ } }
  if (legacyPrefs) { try { legacyPrefs.setDataDir(cfg.dataDir); } catch { /* ignore */ } }
  if (legacyUsb) {
    try {
      legacyUsb.startAuto(() => visionConfig, {
        info: (m) => log({ kind: 'usb-backup', message: String(m) }),
        warn: (m) => log({ kind: 'usb-backup-warn', message: String(m) }),
      });
    } catch { /* ignore */ }
  }
  const seen = createSeen(undefined, { file: cfg.seenFile });

  const log = (entry) => {
    try { fs.appendFileSync(cfg.logFile, JSON.stringify({ ts: Date.now(), component: 'adapter', traceId: trace.current() || undefined, ...entry }) + '\n'); } catch { /* ignore */ }
  };
  if (slangIngest) log({ kind: 'slang-ingest-ready', minMessages: slangConfig.extractMinMessages, cooldownMs: slangConfig.extractCooldownMs });

  setOutboxFile(cfg.outboxFile);
  setAccessFiles(cfg.dataDir);
  const sendBubbles = async ({
    platform = 'wechat', chatId, chatType, bubbles, quoteText = '', sourceTs = 0, cycle = null,
    bubbleIndexStart = 0,
  }) => {
    let first = true;
    const quote = String(quoteText || '')
      .replace(/（引用了你之前说的话：[\s\S]*?）/g, '')
      .replace(/^wxid_[^:\n]+:\s*/, '').trim().slice(0, 500);
    const cycleId = cycle ? String(cycle.cycleId || '') : '';
    const chatKey = cycle ? String(cycle.key || '') : '';
    const cycleVersion = cycle ? Number(cycle.version) || 0 : 0;
    const items = []; let bubbleIndex = Math.max(0, Number(bubbleIndexStart) || 0);
    const qqAnchor = platform === 'qq' ? String((cycle && cycle.anchorMessageId) || ((cycle && cycle.snapshot || []).slice(-1)[0] || {}).messageId || '') : '';
    for (const text of (bubbles || []).filter((x) => !isControlText(x))) {
      items.push({
        platform, chatId, chatType: chatType || 'private', kind: 'text', text: String(text || ''),
        replyTo: first && qqAnchor ? qqAnchor : '',
        meta: { quoteText: first ? quote : '', sourceTs: Number(sourceTs) || 0 },
        cycleId: cycle ? cycleId : '',
        cycleVersion: cycle ? cycleVersion : 0,
        chatKey: cycle ? chatKey : '',
        bubbleIndex: cycle ? bubbleIndex : -1,
      });
      first = false;
      bubbleIndex += 1;
    }
    return enqueueMany(items);
  };

  /** 一条 snapshot 消息在合并 prompt 里的来源行（与单条主 prompt 的格式保持一致）。 */
  // ---- Cycle coordinator wiring（Task 7）------------------------------------
  // 进程内只有一份 SessionScheduler：chat cycle(priority 0) 与 proactive/reminder
  // (priority 1) 共用，按 effectiveSession 串行。
  const sessionScheduler = createSessionScheduler();
  const cycleStore = createCycleStore({ file: cfg.cycle.file });
  const cycleCoordinator = createCycleCoordinator({
    store: cycleStore,
    settleMs: cfg.cycle.settleMs,
    maxCollectMs: cfg.cycle.maxCollectMs,
  });
  const cycleDedupe = createInboundDedupe({ file: cfg.cycle.dedupeFile });
  // 群聊 judge 的 barrier/queue 都是进程内状态：重启时在飞 judge 已丢失，无需持久化。
  const judgeQueue = createJudgeQueue();
  const judgeBarrier = createJudgeBarrier();
  const groupAdmission = createGroupJudgeAdmission({
    dedupe: cycleDedupe,
    queue: judgeQueue,
    barrier: judgeBarrier,
  });
  const cycleWiring = createChatCycleWiring({
    coordinator: cycleCoordinator,
    dedupe: cycleDedupe,
    scheduler: sessionScheduler,
    retryBaseMs: cfg.cycle.retryBaseMs,
    retryMaxMs: cfg.cycle.retryMaxMs,
    writePromptContext,
    log,
  });
  try {
    const recovered = recoverInterruptedCycles({ coordinator: cycleCoordinator, store: cycleStore, log });
    if (recovered.length) log({ kind: 'cycle-recovery', recovered });
  } catch (e) {
    log({ kind: 'cycle-recovery-fail', error: String(e && e.message || e).slice(0, 200) });
  }

  // A GUI prompt can end after the first turn/end while a subagent keeps
  // running. The child result then arrives as a new turn in the same session.
  // doPrompt only returns the first turn, so those follow-up turns would never
  // reach outbox. Keep a small per-session watcher after the reply is queued.
  const sessionWatchers = new Map();
  let adapterDisposed = false;
  const stopSessionWatcher = (sessionId) => {
    const state = sessionWatchers.get(String(sessionId || ''));
    if (!state) return;
    state.cancelled = true;
    sessionWatchers.delete(String(sessionId || ''));
  };
  const startSessionWatcher = ({
    broker, sessionId, platform, chatId, chatType, afterTurn, afterSeq, sourceTs = 0,
    cycleId = '', cycleVersion = 0, chatKey = '', bubbleIndexStart = 0,
  }) => {
    const sid = String(sessionId || '');
    if (!sid || !broker || adapterDisposed) return;
    stopSessionWatcher(sid);
    // watcher 只是当前 cycle 的后续输出来源（spec §13）：
    // version 变了就说明用户补充了新消息，旧 follow-up 必须丢弃。
    const state = {
      cancelled: false,
      nextBubbleIndex: Math.max(0, Number(bubbleIndexStart) || 0),
    };
    sessionWatchers.set(sid, state);
    const pollMs = 1500;
    const ttlMs = 15 * 60 * 1000;
    const deadline = Date.now() + ttlMs;
    log({
      kind: 'session-watch-start', sessionId: sid, chatType, cycleId, cycleVersion,
      afterTurn: Number(afterTurn) || 0, afterSeq: Number(afterSeq) || 0,
    });
    (async () => {
      let cursor = Number(afterSeq) || 0;
      while (!state.cancelled && Date.now() < deadline) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, pollMs);
          if (timer && typeof timer.unref === 'function') timer.unref();
        });
        if (state.cancelled) return;
        try {
          const list = await broker.call('session/list', { _request: {} });
          const item = ((list && list.items) || []).find((x) => x && x.sessionId === sid);
          const asOf = Number(item && item.projections && item.projections.asOfSeq || 0);
          if (!asOf || asOf <= cursor) continue;
          const page = await broker.call('session/page', {
            request: {
              address: { kind: 'session', sessionId: sid },
              throughSeq: asOf,
              beforeSeq: asOf + 1,
              maxMessages: 300,
            },
          });
          const completed = collectCompletedTurns(page.records || [], {
            afterTurn: Number(afterTurn) || 0,
            afterSeq: cursor,
          });
          for (const turn of completed) {
            if (state.cancelled) return;
            if (Number(turn.seq || 0) <= cursor) continue;
            cursor = Number(turn.seq || cursor);
            const text = String(turn.text || '').trim();
            if (!text) continue;
            const current = cycleCoordinator.status(chatKey);
            if (!followupBelongsToCycle(current, { cycleId, cycleVersion })) {
              log({
                kind: 'session-watch-stale', sessionId: sid, turn: turn.turn, seq: turn.seq,
                cycleId, cycleVersion,
                currentCycleId: current && current.cycleId,
                currentVersion: current && current.version,
              });
              continue;
            }
            const bubbles = splitBubbles(text);
            log({ kind: 'session-watch-forward', sessionId: sid, turn: turn.turn, seq: turn.seq, cycleId, text: text.slice(0, 80) });
            await sendBubbles({
              platform, chatId, chatType, bubbles, sourceTs,
              cycle: { cycleId, key: chatKey, version: cycleVersion },
              bubbleIndexStart: state.nextBubbleIndex,
            });
            state.nextBubbleIndex += bubbles.length;
          }
        } catch (e) {
          log({ kind: 'session-watch-error', sessionId: sid, error: String(e && e.message || e).slice(0, 160) });
        }
      }
    })().finally(() => {
      if (sessionWatchers.get(sid) === state) sessionWatchers.delete(sid);
    });
  };

  // coordinator 自己发出的 prompt 的 rpcId（每个 session 一份）。
  // session/prompt 的 requestId 会作为 source.rpcId 记到该条 user/message 上；
  // 不在集合里的新 user/message 才是 GUI 人工输入（spec §20.5）。
  const coordinatorRpcIdsBySession = new Map();
  const rememberCoordinatorRpcId = (sessionId, rpcId) => {
    const sid = String(sessionId || '');
    const id = String(rpcId || '');
    if (!sid || !id) return;
    let set = coordinatorRpcIdsBySession.get(sid);
    if (!set) {
      set = new Set();
      coordinatorRpcIdsBySession.set(sid, set);
    }
    set.add(id);
    if (set.size > 300) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
  };
  const coordinatorRpcIdsFor = (sessionId) => coordinatorRpcIdsBySession.get(String(sessionId || '')) || new Set();

  const detectExternalGuiInput = (args) => detectExternalGuiInputStore({
    ...args,
    coordinatorRpcIds: coordinatorRpcIdsFor(args.sessionId),
  });

  if (tasksStore) {
    try {
      tasksStore.setDataDir(cfg.dataDir);
      const n = tasksStore.markInterrupted();
      if (n) log({ kind: 'task-interrupted', count: n });
    } catch { /* ignore */ }
  }

  const taskReply = (chatId, chatType, text, platform) => {
    const p = platform || (/^\d+$/.test(String(chatId || '')) ? 'qq' : 'wechat');
    enqueue({ platform: p, chatId, chatType, kind: 'text', text: String(text || '') });
    return { ok: true, bubbles: [String(text || '')] };
  };
  const scopeFor = (platform, chatType, chatId, senderId) => {
    const isMaster = platform === 'qq'
      ? Boolean(qqOwner()) && String(senderId) === qqOwner()
      : String(senderId) === masterWxid;
    return resolveSharedScope({ platform, chatType, chatId, isMaster, scope: 'gui:whale' });
  };
  const wechatBatchMsRaw = cfg.wechatBatchMs;
  // 缺省 0：连发合并交给 cycle settle；老的 900ms 合批只作为显式配置保留。
  const wechatBatchMs = (wechatBatchMsRaw === undefined || wechatBatchMsRaw === null || wechatBatchMsRaw === '')
    ? 0
    : Math.max(0, Number(wechatBatchMsRaw) || 0);
  const wechatBatcher = createChatBatcher({ windowMs: wechatBatchMs });
  const canBatchWechat = (payload) => {
    if (payload.image || payload.image_base64 || payload.file_path || payload.is_sticker) return false;
    if (payload.at_me || payload.atMe || payload.reply_to_bot || payload.replyToBot) return false;
    const text = String(payload.text || payload.content || '').trim();
    return Boolean(text) && !text.startsWith('/');
  };
  const inboundAllowed = (platform, payload) => {
    const access = getAccess(platform);
    if (!access) return true;
    const chatId = String(payload.chat_id || payload.chatId || '');
    const chatType = taskChatType(payload);
    const sender = String(payload.sender_id || payload.senderId || '');
    if (platform === 'wechat' && sender === masterWxid) return true;
    if (platform === 'qq' && chatType === 'private' && qqOwner() && sender === qqOwner()) return true;
    if (chatType === 'group' && access.allowAllGroups === true) return true;
    const list = chatType === 'group' ? access.groups : access.privates;
    if (!Array.isArray(list) || list.length === 0) return true; // legacy fallback until configured
    return list.includes(chatId);
  };

  const onlineFile = path.join(cfg.dataDir, 'bot-online.json');
  const ONLINE_TTL_MS = 120000;
  function readOnline(platform = 'wechat') {
    try {
      const d = JSON.parse(fs.readFileSync(onlineFile, 'utf8'));
      const value = typeof d[platform] === 'boolean' ? d[platform] : d.online;
      if (typeof value !== 'boolean') return false;
      const atByPlatform = d.atByPlatform && typeof d.atByPlatform === 'object' ? d.atByPlatform : {};
      const at = Number(atByPlatform[platform] || d.at || 0);
      if (!Number.isFinite(at) || at <= 0 || Date.now() - at > ONLINE_TTL_MS) return false;
      return value;
    } catch {
      return false;
    }
  }
  function touchOnline(platform = 'wechat') {
    try {
      const p = String(platform || 'wechat');
      const d = JSON.parse(fs.readFileSync(onlineFile, 'utf8'));
      if (typeof d[p] !== 'boolean' && typeof d.online !== 'boolean') return;
      const now = Date.now();
      const next = { ...d, at: now, atByPlatform: { ...(d.atByPlatform || {}), [p]: now } };
      fs.mkdirSync(cfg.dataDir, { recursive: true });
      fs.writeFileSync(onlineFile, JSON.stringify(next), 'utf8');
    } catch { /* heartbeat is best effort */ }
  }
  function writeOnline(platform, online) {
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(onlineFile, 'utf8')); } catch { /* ignore */ }
    const now = Date.now();
    const next = { ...prev, [platform]: Boolean(online), at: now, atByPlatform: { ...(prev.atByPlatform || {}), [String(platform)]: now } };
    if (typeof next.online === 'boolean') delete next.online;
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.writeFileSync(onlineFile, JSON.stringify(next), 'utf8');
  }
  async function handleOnlineControl(payload) {
    const text = String(payload.text || payload.content || '').trim();
    const m = text.match(/^\/(online|offline|上线|下线)(?:\s|$)/i);
    if (!m) return null;
    const sender = String(payload.sender_id || payload.senderId || '');
    if (sender !== masterWxid) return null;
    const chatId = String(payload.chat_id || payload.chatId || '');
    const chatType = taskChatType(payload);
    return taskReply(chatId, chatType, '上线/下线改到控制台 http://127.0.0.1:3100 的接入页操作。');
  }

  async function handleTaskCommand(payload) {
    if (!tasksStore) return null;
    const text = String(payload.text || payload.content || '').trim();
    if (!/^\/task(?:\s|$)/i.test(text)) return null;
    const chatId = String(payload.chat_id || payload.chatId || '');
    const chatType = taskChatType(payload);
    const sender = String(payload.sender_id || payload.senderId || '');
    if (sender !== masterWxid) return taskReply(chatId, chatType, '派活只有主人能做。');
    const arg = text.replace(/^\/task\s*/i, '').trim();
    if (!arg || arg === 'list' || arg === '列表') {
      const items = tasksStore.list(5);
      if (!items.length) return taskReply(chatId, chatType, '现在没有任务。');
      const body = items.map((t) => t.id.slice(-6) + ' [' + t.status + '] ' + String(t.instruction).slice(0, 30)).join('\n');
      return taskReply(chatId, chatType, '最近的任务：\n' + body);
    }
    if (arg === 'cancel' || arg === '取消') {
      const n = tasksStore.cancelAll();
      return taskReply(chatId, chatType, n ? '停了 ' + n + ' 个任务。' : '没有在跑的任务。');
    }
    const idMatch = arg.match(/^(cancel|取消)\s+(\w+)/i);
    if (idMatch) {
      const hit = tasksStore.list(20).find((t) => String(t.id).endsWith(idMatch[2]));
      if (!hit) return taskReply(chatId, chatType, '没找到这个任务。');
      tasksStore.cancel(hit.id);
      return taskReply(chatId, chatType, '停了：' + String(hit.instruction).slice(0, 30));
    }
    const t = tasksStore.enqueue({ chatId, chatType, ownerId: sender, instruction: arg });
    return taskReply(chatId, chatType, '行，我后台弄（' + t.id.slice(-6) + '），好了叫你。');
  }

  let groupProactiveArmed = Boolean(
    visionConfig && visionConfig.proactive && visionConfig.proactive.group
      && visionConfig.proactive.group.enabled !== false
  );
  let careDecision = { at: 0, due: false, reason: '' };
// 主人最近一次开口的时间：判断「冷场多久」要用它，不然模型不知道你是不是刚聊完。
let lastMasterInboundAt = 0;

  function extractQuotedText(text) {
    const m = String(text || '').match(/（引用了[^：:\n]*[：:]([\s\S]*?)）/);
    return m ? String(m[1]).trim().slice(0, 500) : '';
  }

  async function handleMiscCommand(payload) {
    const text = String(payload.text || payload.content || '').trim();
    // 群消息的 bridge 文本可能带 `wxid_xxx:` 前缀和 `@鲸鲸`；只提取命令，不改原文。
    const extracted = extractCommand(text);
    if (!extracted) return null;
    const cmd = extracted.cmd;
    if (cmd === 'task') return null;
    const chatId = String(payload.chat_id || payload.chatId || '');
    const chatType = taskChatType(payload);
    const sender = String(payload.sender_id || payload.senderId || '');
    const platform = String(payload.platform || 'wechat').toLowerCase();
    const ownerId = qqOwner();
    const isMaster = platform === 'wechat' ? sender === masterWxid : Boolean(ownerId) && sender === ownerId;
    const arg = extracted.arg;
    const imageCmd = imageApproval.command(payload); if (imageCmd) return imageCmd;
    const REMOVED = new Set(['agent', 'ls', 'sendfile', 'dl', 'run']);
    const CONSOLE_ONLY = new Set(['persona', 'online', 'offline']);
    if (REMOVED.has(cmd)) {
      return taskReply(chatId, chatType, '这个命令已移除；文件/脚本操作交给 agent。', platform);
    }
    if (CONSOLE_ONLY.has(cmd)) {
      return taskReply(chatId, chatType, '这个操作在控制台 http://127.0.0.1:3100 里做。', platform);
    }
    // QQ 与微信共用命令面；owner/group-owner 权限由各命令自己校验。

    if (cmd === 'help') {
      const body = helpText({
        platform,
        chatType,
        isMaster,
        capabilities: new Set(['text', 'image', 'file', 'memory']),
      });
      return taskReply(chatId, chatType, body || '没有可用命令。');
    }

    if (cmd === 'rate') {
      if (!isMaster) return taskReply(chatId, chatType, '只有主人能打分。', platform);
      const mm = String(arg || '').match(/^([1-5])(?:\s*([\s\S]*))?$/);
      if (!mm) return taskReply(chatId, chatType, '格式：引用她一条消息，然后 /rate 1-5 [原因，可省略]', platform);
      const target = extractQuotedText(arg) || String(payload.reply_text || payload.replyText || '').trim().slice(0, 500) || (() => {
        try {
          const rows = groupHistory.load(chatId, 20) || [];
          const last = [...rows].reverse().find((m) => m.role === 'assistant' && String(m.text || '').trim());
          return last ? String(last.text).trim().slice(0, 500) : '';
        } catch { return ''; }
      })();
      if (!target) return taskReply(chatId, chatType, '先引用她的一条消息，再 /rate 分数 [原因，可省略]；文字里没有找到引用内容。', platform);
      const reason = String(mm[2] || '').replace(/（引用了[\s\S]*）$/, '').trim();
      const item = styleLearning.recordFeedback({ score: Number(mm[1]), reason, text: target, chatId, chatType, msgId: String(payload.msg_id || payload.msgId || '') });
      return taskReply(chatId, chatType, '记下了：' + item.score + ' 分｜' + (item.reason || '（没写原因）'), platform);
    }

    if (cmd === 'style') {
      if (!isMaster) return taskReply(chatId, chatType, '只有主人能管风格学习。', platform);
      const parts = String(arg || '').trim().split(/\s+/);
      const sub = String(parts.shift() || '').toLowerCase();
      try {
        if (sub === 'status') {
          const st = styleLearning.stats();
          return taskReply(chatId, chatType, '反馈 ' + st.feedback + '（高 ' + st.high + ' / 低 ' + st.low + '）｜语料 ' + st.corpus + '｜已应用 v' + st.version + '｜候选 ' + (st.candidate ? '有' : '无'), platform);
        }
        if (sub === 'undo') {
          const cur = styleLearning.undo();
          return taskReply(chatId, chatType, '已回滚到 v' + (cur.version || 0) + '。', platform);
        }
        return taskReply(chatId, chatType, '风格学习已移到控制台「风格」页；聊天只保留 /style status、/style undo。', platform);
      } catch (e) {
        return taskReply(chatId, chatType, '风格学习失败：' + String(e && e.message || e).slice(0, 200), platform);
      }
    }

    if (cmd === 'eval') {
      // 评测只允许主人私聊：群聊/非主人只回拒绝，不读 store、不发 case、不写标签。
      if (chatType !== 'private') {
        return taskReply(chatId, chatType, '评测只在私聊做，群里不发 case。', platform);
      }
      if (!isMaster) return taskReply(chatId, chatType, '评测只有主人能用。', platform);
      const body = String(arg || '').trim();
      if (!body) {
        const item = fishEval.nextCase();
        if (!item) return taskReply(chatId, chatType, '没有待评测的 case。', platform);
        evalActive.set(chatId, item.id);
        return taskReply(chatId, chatType, formatEvalCase(item), platform);
      }
      const sub = body.split(/\s+/)[0].toLowerCase();
      try {
        const quick = parseQuickEval(body);
        if (quick) {
          const activeId = evalActive.get(chatId);
          if (!activeId) return taskReply(chatId, chatType, '还没有发 case；先 /eval next。', platform);
          const item = fishEval.listCases().find((entry) => entry.id === activeId);
          if (!item) {
            evalActive.delete(chatId);
            return taskReply(chatId, chatType, '刚才那条 case 不在了；先 /eval next。', platform);
          }
          const rating = fishEval.rateCase({
            caseId: activeId,
            label: quick.label,
            aiLike: 'none',
            aiTags: [],
            blocking: false,
            warmth: 'unknown',
            reason: quick.reason,
          });
          evalActive.delete(chatId);
          return taskReply(chatId, chatType, formatQuickEvalRating(item, rating.label, quick.reason), platform);
        }
        if (sub === 'next') {
          const item = fishEval.nextCase();
          if (!item) return taskReply(chatId, chatType, '没有待评测的 case。', platform);
          evalActive.set(chatId, item.id);
          return taskReply(chatId, chatType, formatEvalCase(item), platform);
        }
        if (sub === 'list') {
          return taskReply(chatId, chatType, formatEvalList(fishEval.listCases()), platform);
        }
        if (sub === 'stats') {
          return taskReply(chatId, chatType, formatEvalStats(fishEval.listCases()), platform);
        }
        if (sub === 'skip') {
          const caseId = body.slice(4).trim().split(/\s+/)[0] || evalActive.get(chatId) || '';
          if (!caseId) return taskReply(chatId, chatType, '用法：先 /eval next，再 /eval skip', platform);
          const known = fishEval.listCases().find((item) => item.id === caseId);
          if (!known) return taskReply(chatId, chatType, '找不到 ' + caseId + '。', platform);
          if (known.status === 'rated') {
            return taskReply(chatId, chatType, caseId + ' 已经评过了，skip 不会覆盖已有标签。', platform);
          }
          if (!fishEval.skipCase(caseId)) {
            return taskReply(chatId, chatType, '跳过失败：' + caseId + '。', platform);
          }
          if (evalActive.get(chatId) === caseId) evalActive.delete(chatId);
          return taskReply(chatId, chatType, '已跳过（不写质量标签）。', platform);
        }
        if (sub === 'purge') {
          const rest = body.slice(5).trim();
          if (!rest) {
            return taskReply(chatId, chatType, '用法：/eval purge <caseId> 或 /eval purge --all confirm', platform);
          }
          if (/^--all(?:\s|$)/i.test(rest)) {
            // 设计 §9.8：清空不可恢复，必须显式 confirm，不能只发 --all 就清库。
            const confirm = rest.replace(/^--all/i, '').trim().toLowerCase();
            if (confirm !== 'confirm') {
              return taskReply(chatId, chatType, '清空评测库会删除全部 case 和标签，不可恢复。确认请发：/eval purge --all confirm', platform);
            }
            const ids = fishEval.listCases().map((item) => item.id);
            let removed = 0;
            for (const id of ids) if (fishEval.purge(id)) removed += 1;
            return taskReply(chatId, chatType, removed
              ? '已清空评测库：' + removed + ' 条 case（含标签和队列）。'
              : '评测库已经是空的。', platform);
          }
          const parts = rest.split(/\s+/);
          if (parts.length > 1) {
            return taskReply(chatId, chatType, '用法：/eval purge <caseId> 或 /eval purge --all confirm', platform);
          }
          const caseId = parts[0];
          if (!fishEval.purge(caseId)) return taskReply(chatId, chatType, '找不到 ' + caseId + '。', platform);
          return taskReply(chatId, chatType, '已删除 ' + caseId + '（含标签和队列记录）。', platform);
        }

        // 其余形式：/eval <caseId> pass|fail|borderline ...；校验失败不落盘。
        const parsed = parseEvalRatingArgs(body);
        if (parsed.error) return taskReply(chatId, chatType, parsed.error, platform);
        if (!fishEval.listCases().some((item) => item.id === parsed.caseId)) {
          return taskReply(chatId, chatType, '找不到 ' + parsed.caseId + '，先 /eval list 看 id。', platform);
        }
        const rating = fishEval.rateCase({
          caseId: parsed.caseId,
          label: parsed.label,
          aiLike: parsed.aiLike,
          aiTags: parsed.aiTags,
          blocking: parsed.blocking,
          warmth: parsed.warmth,
          reason: parsed.reason,
        });
        if (evalActive.get(chatId) === parsed.caseId) evalActive.delete(chatId);
        return taskReply(chatId, chatType, formatEvalRatingConfirm(rating), platform);
      } catch (e) {
        return taskReply(chatId, chatType, '评测操作失败：' + String((e && e.message) || e).slice(0, 200), platform);
      }
    }

    if (cmd === 'status') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能看。');
      let factLine = 'fact：无失败记录';
      try {
        const st = JSON.parse(fs.readFileSync(path.join(cfg.dataDir, 'memory-fact-state.json'), 'utf8')) || {};
        const rows = Object.values(st.byScope || {});
        const failed = rows.reduce((n, x) => n + Number((x && x.failedBatches) || 0), 0);
        const last = rows.map((x) => x && x.lastError).filter(Boolean).slice(-1)[0] || '';
        factLine = 'fact：失败批次 ' + failed + (last ? '｜最近 ' + String(last).slice(0, 80) : '');
      } catch { /* no state yet */ }
      return taskReply(chatId, chatType, [
        '模式：' + readMode(cfg.modeFile),
        '运行：' + Math.round(process.uptime()) + 's',
        '工作区：' + cfg.workspace,
        '记忆：' + cfg.memoryUrl,
        factLine,
      ].join('\n'));
    }

    if (cmd === 'mute' || cmd === 'unmute') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      if (cmd === 'mute') {
        const minutes = Math.max(1, Math.min(1440, Number(arg) || Number((visionConfig.group || {}).muteDefaultMinutes) || 30));
        groupPolicy.mute(chatId, minutes);
        return taskReply(chatId, chatType, '好，闭嘴 ' + minutes + ' 分钟。想提前放我出来就发 /unmute');
      }
      groupPolicy.unmute(chatId);
      return taskReply(chatId, chatType, '行，我回来了');
    }

    if (cmd === 'talk') {
      if (!isMaster) return taskReply(chatId, chatType, '频率档位只有主人能改。');
      if (chatType !== 'group') return taskReply(chatId, chatType, '说话频率只在群里用。');
      const map = { 少: 'quiet', 少说: 'quiet', quiet: 'quiet', 正常: 'normal', normal: 'normal', 多: 'chatty', 多说: 'chatty', chatty: 'chatty' };
      if (!arg) return taskReply(chatId, chatType, '这个群的说话频率：' + groupPolicy.getTalk(chatId));
      const val = map[arg.toLowerCase()] || map[arg];
      if (!val) return taskReply(chatId, chatType, '只认：少 / 正常 / 多。');
      groupPolicy.setTalk(chatId, val);
      const label = val === 'quiet' ? '少说' : val === 'chatty' ? '多说' : '正常';
      return taskReply(chatId, chatType, '好，这个群改成「' + label + '」。');
    }

    if (cmd === 'listen') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      const readData = (name) => {
        try { return JSON.parse(fs.readFileSync(cfg.dataDir + '/' + name, 'utf8')) || {}; } catch { return {}; }
      };
      const blocked = Array.isArray(readData('listen-blocked.json').items) ? readData('listen-blocked.json').items : [];
      const chats = Array.isArray(readData('chats.json').items) ? readData('chats.json').items : [];
      const conf = readWhaleConfig(cfg.whaleConfigPath);
      conf.wechat = conf.wechat || {};
      const cur = conf.wechat.listen || { enabled: false, groups: [], privates: [] };
      const groups = new Set((cur.groups || []).map(String));
      const privates = new Set((cur.privates || []).map(String));
      const save = () => {
        const listen = { enabled: Boolean(cur.enabled), groups: [...groups], privates: [...privates] };
        conf.wechat.listen = listen;
        if (writeWhaleConfig(conf) && visionConfig.wechat) visionConfig.wechat.listen = listen;
        return listen;
      };
      const resolve = (raw) => {
        const t = String(raw || '').trim();
        if (!t) return null;
        if (/^\d+@chatroom$/.test(t)) return { kind: 'group', id: t };
        if (/^wxid_[A-Za-z0-9_\-]+$/.test(t)) return { kind: 'private', id: t };
        if (/^\d+$/.test(t)) {
          const i = Number(t) - 1;
          const b = blocked[i] || chats[i];
          if (b) return { kind: b.kind === 'group' ? 'group' : 'private', id: b.id };
        }
        for (const item of blocked.concat(chats)) {
          if (item.name && String(item.name).includes(t)) return { kind: item.kind === 'group' ? 'group' : 'private', id: item.id };
        }
        return null;
      };
      const render = () => [
        '听消息：[' + (cur.enabled ? '开' : '关') + ']',
        '群：' + ([...groups].join('、') || '（空）'),
        '私聊：' + ([...privates].join('、') || '（空，主人始终放行）'),
        '改：/listen add 群名或wxid、/listen del …、/listen on|off',
      ].join('\n');
      const sub = (arg.split(/\s+/)[0] || '').toLowerCase();
      const rest = arg.slice(sub.length).trim();
      if (sub === 'chats' || sub === '会话') {
        if (!chats.length) return taskReply(chatId, chatType, '还没拿到会话目录，等几秒再试。');
        return taskReply(chatId, chatType, chats.map((x, i) => (i + 1) + '. ' + (x.kind === 'group' ? '群' : '私聊') + ' ' + x.name + ' (' + x.id + ')').join('\n'));
      }
      if (sub === 'blocked' || sub === '被挡') {
        if (!blocked.length) return taskReply(chatId, chatType, '最近没有被挡住的会话。');
        return taskReply(chatId, chatType, blocked.map((x, i) => (i + 1) + '. ' + (x.kind === 'group' ? '群' : '私聊') + ' ' + (x.name || x.id) + ' (' + x.id + ')').join('\n'));
      }
      if (!sub || sub === 'list') return taskReply(chatId, chatType, render());
      if (sub === 'on') { cur.enabled = true; save(); return taskReply(chatId, chatType, '好，开始按名单听消息了。\n' + render()); }
      if (sub === 'off') { cur.enabled = false; save(); return taskReply(chatId, chatType, '关掉了，现在只按旧白名单走。\n' + render()); }
      if (sub === 'add' || sub === 'del') {
        const hit = resolve(rest);
        if (!hit) return taskReply(chatId, chatType, '找不到「' + rest + '」。可以直接发群 id（…@chatroom）或 wxid。');
        const set = hit.kind === 'group' ? groups : privates;
        if (sub === 'add') { set.add(hit.id); cur.enabled = true; } else set.delete(hit.id);
        save();
        return taskReply(chatId, chatType, (sub === 'add' ? '加上了：' : '去掉了：') + hit.id + '\n' + render());
      }
      return taskReply(chatId, chatType, render());
    }

    if (cmd === 'corpus') {
      if (!isMaster) return taskReply(chatId, chatType, '语料开关只有主人能改。');
      const conf = readWhaleConfig(cfg.whaleConfigPath);
      conf.wechat = conf.wechat || {};
      conf.wechat.groupSettings = conf.wechat.groupSettings || {};
      const cur = { ...(conf.wechat.groupSettings[chatId] || {}) };
      const rawArg = String(arg || '').trim();
      const first = rawArg.match(/^(add|bad)\s+([\s\S]+)$/i);
      const last = rawArg.match(/^([\s\S]+)\s+(add|bad)$/i);
      if (first || last) {
        const kind = String((first ? first[1] : last[2]) || '').toLowerCase();
        const sample = String(first ? first[2] : last[1]).trim();
        const item = styleLearning.addCorpus({ text: sample, kind: kind === 'bad' ? 'bad' : 'positive' });
        return taskReply(chatId, chatType, '语料已收（' + item.kind + '）：' + item.text.slice(0, 60));
      }
      const sub = rawArg.toLowerCase();
      if (chatType !== 'group') return taskReply(chatId, chatType, 'on/off 只按群收集；add/bad 可以在私聊喂。');
      if (sub === 'on' || sub === '开') cur.collect = true;
      if (sub === 'off' || sub === '关') cur.collect = false;
      if (sub === 'on' || sub === '开' || sub === 'off' || sub === '关') {
        conf.wechat.groupSettings[chatId] = cur;
        writeWhaleConfig(conf);
        if (visionConfig.wechat) visionConfig.wechat.groupSettings = conf.wechat.groupSettings;
        return taskReply(chatId, chatType, sub === 'on' || sub === '开' ? '开了，这个群的语料我开始攒（不影响回话）。' : '关了，不攒这个群的语料了。');
      }
      const st = corpus.stats(chatId);
      return taskReply(chatId, chatType, '这个群的语料：' + (cur.collect !== false ? '收集中' : '已关闭') + '\n'
        + (st.exists ? '已存 ' + st.lines + ' 条 / ' + (st.bytes / 1024).toFixed(1) + ' KB' : '还没有数据')
        + '\n（/corpus on 或 off）');
    }

    if (cmd === 'proactive') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      const conf = readWhaleConfig(cfg.whaleConfigPath);
      conf.proactive = conf.proactive || {};
      conf.proactive.group = conf.proactive.group || {};
      const sub = String(arg || '').trim().toLowerCase();
      if (sub === 'on' || sub === '开') {
        conf.proactive.group.enabled = true;
        writeWhaleConfig(conf);
        if (visionConfig) visionConfig.proactive = conf.proactive;
        groupProactiveArmed = true;
        return taskReply(chatId, chatType, '开了，群冷场时她会自己起话头。');
      }
      if (sub === 'off' || sub === '关') {
        conf.proactive.group.enabled = false;
        writeWhaleConfig(conf);
        if (visionConfig) visionConfig.proactive = conf.proactive;
        groupProactiveArmed = false;
        return taskReply(chatId, chatType, '关了，群里她不再主动起话题。');
      }
      const cur = Boolean((conf.proactive.group || {}).enabled);
      return taskReply(chatId, chatType, '群聊主动起话题：' + (cur ? '开' : '关') + '\n（/proactive on 或 off）');
    }

    if (cmd === 'care') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      const conf = readWhaleConfig(cfg.whaleConfigPath);
      conf.care = conf.care || {};
      const sub = String(arg || '').trim().toLowerCase();
      if (sub === 'on' || sub === '开') {
        conf.care.enabled = true;
        writeWhaleConfig(conf);
        if (visionConfig) visionConfig.care = conf.care;
        return taskReply(chatId, chatType, '开了，她会在时间窗内主动来关心你。');
      }
      if (sub === 'off' || sub === '关') {
        conf.care.enabled = false;
        writeWhaleConfig(conf);
        if (visionConfig) visionConfig.care = conf.care;
        return taskReply(chatId, chatType, '关了，她不会主动来关心你。');
      }
      return taskReply(chatId, chatType, '主动关心：' + (Boolean((conf.care || {}).enabled) ? '开' : '关') + '\n（/care on 或 off）');
    }

    if (cmd === 'remind') {
      if (!isMaster) return taskReply(chatId, chatType, '提醒只有主人能用。');
      if (!proactive) return taskReply(chatId, chatType, '提醒服务不可用。');
      const sub = String(arg || '').trim().toLowerCase();
      if (sub === 'cancel' || sub === '取消') {
        const list = proactive.listReminders();
        for (const x of list) proactive.cancelReminder(x.id);
        return taskReply(chatId, chatType, list.length ? '清了 ' + list.length + ' 条提醒。' : '没有待提醒的事。');
      }
      const list = proactive.listReminders();
      if (!list.length) return taskReply(chatId, chatType, '没有待提醒的事。');
      return taskReply(chatId, chatType, '待提醒：\n' + list.slice(0, 8).map((x) => {
        const d = new Date(x.due);
        return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' ' + x.what;
      }).join('\n'));
    }

    if (cmd === 'persona') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      const a = String(arg || '').trim();
      if (!a || /^(show|看看|看|当前)$/i.test(a)) {
        try {
          const cur = String(fs.readFileSync(cfg.personaFile, 'utf8')).trim();
          return taskReply(chatId, chatType, '现在的人设开头：\n' + cur.slice(0, 240) + (cur.length > 240 ? '…' : ''));
        } catch {
          return taskReply(chatId, chatType, '读不到人设文件。');
        }
      }
      if (a.length < 30) return taskReply(chatId, chatType, '太短了，人设至少给 30 字。');
      try {
        const old = String(fs.readFileSync(cfg.personaFile, 'utf8'));
        const marker = '## Agent 运行规则';
        const idx = old.indexOf(marker);
        const suffix = idx >= 0 ? '\n\n' + old.slice(idx) : '';
        fs.mkdirSync(cfg.dataDir + '/persona-backups', { recursive: true });
        fs.writeFileSync(cfg.dataDir + '/persona-backups/' + Date.now() + '.md', old, 'utf8');
        fs.writeFileSync(cfg.personaFile, a + suffix, 'utf8');
        return taskReply(chatId, chatType, '人设换了（' + a.length + ' 字），下一条消息生效。');
      } catch (e) {
        return taskReply(chatId, chatType, '写人设失败：' + String(e && e.message));
      }
    }

    if (cmd === 'behavior') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      if (!behavior) return taskReply(chatId, chatType, '行为参数不可用。');
      const a = String(arg || '').trim();
      if (a === 'reset' || a === '重置') {
        const all = behavior.reset();
        return taskReply(chatId, chatType, '行为参数已恢复默认：' + Object.entries(all).map(([k, v]) => k + '=' + v).join('，'));
      }
      const sm = a.match(/^set\s+(\S+)\s+(-?\d+)$/i);
      if (sm) {
        const r = behavior.set(sm[1], sm[2]);
        return taskReply(chatId, chatType, r.ok ? '已设置 ' + r.key + ' = ' + r.value : '设置失败：' + r.msg);
      }
      return taskReply(chatId, chatType, '当前行为参数：' + Object.entries(behavior.all()).map(([k, v]) => k + '=' + v).join('，') + '（改：/behavior set key value；恢复：/behavior reset）');
    }

    if (cmd === 'pref') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      if (!legacyPrefs) return taskReply(chatId, chatType, '偏好不可用。');
      const sub = String(arg || '').trim().match(/^(add|list|del|rm)\s*([\s\S]*)$/i);
      const action = sub ? sub[1].toLowerCase() : (arg ? 'add' : 'list');
      const rest = sub ? sub[2].trim() : String(arg || '').trim();
      if (action === 'list') {
        const list = legacyPrefs.all();
        if (!list.length) return taskReply(chatId, chatType, '还没有规矩。用法：/pref add 说话不超过两句');
        return taskReply(chatId, chatType, '现在生效的规矩（全局）：\n' + list.map((x, i) => (i + 1) + '. ' + x.text).join('\n'));
      }
      if (action === 'add') {
        if (!rest) return taskReply(chatId, chatType, '用法：/pref add 说话不超过两句');
        try {
          await legacyPrefs.add(rest, { source: 'command' });
          if (visionConfig) visionConfig.__prefsDirty = true;
          return taskReply(chatId, chatType, '记住这条规矩了：' + rest);
        } catch (e) {
          return taskReply(chatId, chatType, '加规矩失败：' + String(e && e.message));
        }
      }
      const gone = legacyPrefs.removeByIndex(rest);
      return taskReply(chatId, chatType, gone ? '删了规矩：' + gone.text : '没找到这条规矩。');
    }

    if (cmd === 'facts' || cmd === 'memory') {
      const scope = scopeFor(platform, chatType, chatId, sender);
      const a = String(arg || '').trim();
      const q = a.replace(/^(搜|搜索|找|查)[\s:：]*/i, '').trim();
      try {
        if (cmd === 'facts' && /^(删|删除|忘掉|forget)/i.test(a)) {
          if (!isMaster) return taskReply(chatId, chatType, '删记忆只有主人能做。');
          const ref = a.replace(/^(删|删除|忘掉|forget)[\s:：]*/i, '').trim();
          const d = await memoryFetch('/facts', { scope, op: 'remove', ref });
          return taskReply(chatId, chatType, d.item ? '删了（可恢复）：「' + String(d.item.text).slice(0, 40) + '」' : '没找到这条。');
        }
        if (cmd === 'facts' && /^(恢复|restore)/i.test(a)) {
          if (!isMaster) return taskReply(chatId, chatType, '恢复记忆只有主人能做。');
          const ref = a.replace(/^(恢复|restore)[\s:：]*/i, '').trim();
          const d = await memoryFetch('/facts', { scope, op: 'restore', ref });
          return taskReply(chatId, chatType, d.item ? '恢复了：「' + String(d.item.text).slice(0, 40) + '」' : '没找到这条。');
        }
        if (cmd === 'facts' && /^(详情|看看|detail)/i.test(a)) {
          const ref = a.replace(/^(详情|看看|detail)[\s:：]*/i, '').trim();
          const d = await memoryFetch('/facts', { scope, op: 'detail', ref });
          if (!d.item) return taskReply(chatId, chatType, '没找到这条。');
          const one = d.item;
          const p = one.provenance || {};
          return taskReply(chatId, chatType, [
            '「' + String(one.text).slice(0, 60) + '」',
            '状态：' + (one.state || 'active') + (one.reason ? '（' + one.reason + '）' : ''),
            '重要性：' + Math.round((Number(one.importance) || 0.5) * 10) + '/10 ｜ 被用过 ' + (one.useCount || 0) + ' 次',
            '来源：' + (p.kind || '未知') + (p.count ? ' ｜ ' + p.count + ' 条' : ''),
            '置信度：' + (p.confidence !== undefined ? p.confidence : '?'),
          ].join('\n'));
        }
        const d = await memoryFetch('/facts', { scope, op: 'list', q });
        if (!d.items || !d.items.length) return taskReply(chatId, chatType, q ? '没搜到和「' + q + '」有关的事。' : '记忆库还是空的。');
        return taskReply(chatId, chatType, '记着 ' + d.total + ' 条' + (q ? '（"' + q + '"）' : '') + '，最近：\n'
          + d.items.slice(-10).map((x) => x.index + '. ' + String(x.text).slice(0, 36)).join('\n'));
      } catch (e) {
        return taskReply(chatId, chatType, '查记忆失败：' + String(e && e.message));
      }
    }

    if (cmd === 'backup') {
      if (!isMaster) return taskReply(chatId, chatType, '备份只有主人能做。');
      const sub = String(arg || '').trim();
      try {
        if (sub === 'drives' || sub === '盘符') {
          if (!legacyUsb) return taskReply(chatId, chatType, '盘符读取不可用。');
          const list = legacyUsb.listDrives();
          return taskReply(chatId, chatType, list.length ? list.map((d) => d.letter + ' ' + d.type + (d.name ? '（' + d.name + '）' : '') + ' 剩 ' + d.freeGB + 'G').join('\n') : '没读到盘符。');
        }
        if (sub === 'status' || sub === '状态') {
          const d = await memoryFetch('/memory/backups', null, 'GET');
          return taskReply(chatId, chatType, '备份目录：' + d.dir + '\n已有 ' + (d.items || []).length + ' 份快照');
        }
        const rm = sub.match(/^(restore|恢复)\s+(\S+)$/i);
        if (rm) {
          const d = await memoryFetch('/memory/restore', { name: rm[2] });
          return taskReply(chatId, chatType, '恢复了：' + ((d.restored || []).join('、') || rm[2]));
        }
        if (sub === 'export' || sub === '导出') {
          const d = await memoryFetch('/memory/export', null, 'GET');
          const file = cfg.dataDir + '/backups/memory-export-' + Date.now() + '.json';
          fs.mkdirSync(cfg.dataDir + '/backups', { recursive: true });
          fs.writeFileSync(file, JSON.stringify(d.bundle || d, null, 2), 'utf8');
          return taskReply(chatId, chatType, '导出好了：' + file);
        }
        const r = await memoryFetch('/memory/backup', {});
        return taskReply(chatId, chatType, r.file ? '备份好了：' + r.file : '还没有记忆，不用备份');
      } catch (e) {
        return taskReply(chatId, chatType, '备份失败：' + String(e && e.message));
      }
    }

    if (cmd === 'set') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      const a = String(arg || '').trim();
      const table = {
        emoji: { path: 'persona.emojiLevel', label: '颜文字密度' },
        length: { path: 'chat.groupMaxChars', label: '群聊单条字数', min: 20, max: 300 },
        bubbles: { path: 'chat.maxBubbles', label: '最多连发几条', min: 1, max: 6 },
        mute: { path: 'group.muteDefaultMinutes', label: '默认闭麦分钟', min: 1, max: 1440 },
        requireAt: { path: 'group.requireAt', label: '群里必须 @', bool: true },
        freechat: { path: 'group.freeChat', label: '允许主动接话', bool: true },
        masterreply: { path: 'group.masterAlwaysReply', label: '主人不 @ 也回', bool: true },
        oname: { path: 'persona.ownerName', label: '她对你的称呼', text: true },
      };
      if (!a) {
        return taskReply(chatId, chatType, '主人专用开关（/set 名字 值）：\n' + Object.entries(table).map(([k, v]) => '/set ' + k + ' <值>  ' + v.label).join('\n'));
      }
      const mm = a.match(/^(\S+)\s+([\s\S]+)$/);
      if (!mm) return taskReply(chatId, chatType, '格式：/set 名字 值');
      const key = mm[1];
      const raw = mm[2].trim();
      const spec = table[key];
      if (!spec) return taskReply(chatId, chatType, '不支持的开关：' + key);
      let value = raw;
      if (spec.bool) value = !/^(off|false|0|关|不|否)$/i.test(raw);
      else if (spec.text) { if (!raw || raw.length > 12) return taskReply(chatId, chatType, '称呼要 1~12 个字。'); }
      else if (spec.min !== undefined) {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < spec.min || n > spec.max) return taskReply(chatId, chatType, '数值不合法。');
        value = Math.trunc(n);
      }
      const conf = readWhaleConfig(cfg.whaleConfigPath);
      const parts = spec.path.split('.');
      let node = conf;
      for (let i = 0; i < parts.length - 1; i += 1) { node[parts[i]] = node[parts[i]] || {}; node = node[parts[i]]; }
      node[parts[parts.length - 1]] = value;
      if (key === 'mute') { conf.group = conf.group || {}; conf.group.silentMinutes = value; }
      writeWhaleConfig(conf);
      try {
        if (key === 'bubbles' && behavior) behavior.set('maxBubbles', value);
        if (visionConfig) {
          let vn = visionConfig;
          for (let i = 0; i < parts.length - 1; i += 1) { vn[parts[i]] = vn[parts[i]] || {}; vn = vn[parts[i]]; }
          vn[parts[parts.length - 1]] = value;
        }
      } catch { /* ignore */ }
      return taskReply(chatId, chatType, '已设置 ' + spec.label + ' = ' + String(value));
    }

    if (cmd === 'digest') {
      const scope = scopeFor(platform, chatType, chatId, sender);
      try {
        const st = JSON.parse(fs.readFileSync(cfg.dataDir + '/memory-digest-state.json', 'utf8')) || {};
        const lines = (st[scope] && st[scope].digest) || [];
        return taskReply(chatId, chatType, lines.length ? '最近的摘要：\n' + lines.slice(-8).map((x) => '· ' + x).join('\n') : '这个会话还没有摘要。');
      } catch {
        return taskReply(chatId, chatType, '还没有摘要。');
      }
    }

    if (cmd === 'usage') {
      const f = cfg.dataDir + '/usage.json';
      let u = null;
      try { u = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* ignore */ }
      return taskReply(chatId, chatType, u
        ? '本地用量：\n' + Object.entries(u).slice(0, 8).map(([k, v]) => k + '：' + (typeof v === 'object' ? JSON.stringify(v) : v)).join('\n')
        : 'adapter 没有 DSH token 计数；模型用量请在 GUI 的用量/模型面板查看。');
    }

    if (cmd === 'ls') {
      const rel = String(arg || '').trim() || '.';
      const base = path.resolve(cfg.workspace);
      const full = path.resolve(base, rel);
      const r = path.relative(base, full);
      if (r.startsWith('..') || path.isAbsolute(r)) return taskReply(chatId, chatType, '只能看 workspace 内。');
      try {
        const items = fs.readdirSync(full, { withFileTypes: true }).slice(0, 50);
        return taskReply(chatId, chatType, items.length ? items.map((x) => (x.isDirectory() ? '[dir] ' : '      ') + x.name).join('\n') : '（空目录）');
      } catch (e) {
        return taskReply(chatId, chatType, '读不了：' + String(e && e.message));
      }
    }

    if (cmd === 'sendfile') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能让我做。');
      const rel = String(arg || '').trim();
      if (!rel) return taskReply(chatId, chatType, '用法：/sendfile workspace/笔记.md');
      const base = path.resolve(cfg.workspace);
      const full = path.resolve(base, rel.replace(/^workspace[\\/]/i, ''));
      const r = path.relative(base, full);
      if (r.startsWith('..') || path.isAbsolute(r)) return taskReply(chatId, chatType, '只能发 workspace 内的文件。');
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return taskReply(chatId, chatType, '找不到文件。');
      enqueue({ chatId, chatType, kind: 'file', file: full });
      return taskReply(chatId, chatType, '发你了：' + rel);
    }

    if (cmd === 'dl') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能做。');
      const u = String(arg || '').trim();
      if (!/^https?:\/\//i.test(u)) return taskReply(chatId, chatType, '用法：/dl https://…');
      try {
        const res = await fetch(u, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 20 * 1024 * 1024) throw new Error('文件超过 20MB');
        const dir = path.join(cfg.workspace, 'downloads');
        fs.mkdirSync(dir, { recursive: true });
        const name = path.basename(new URL(u).pathname).replace(/[^\w.\-]/g, '_') || ('download-' + Date.now());
        fs.writeFileSync(path.join(dir, name), buf);
        return taskReply(chatId, chatType, '下载好了：workspace/downloads/' + name);
      } catch (e) {
        return taskReply(chatId, chatType, '下载失败：' + String(e && e.message));
      }
    }

    if (cmd === 'run') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能跑。');
      const m = String(arg || '').trim().match(/^(--yes\s+)?(\S+)$/);
      if (!m) return taskReply(chatId, chatType, '用法：/run --yes <workspace 内脚本>');
      if (!m[1]) return taskReply(chatId, chatType, '危险操作：请加 --yes 再跑。');
      const rel = m[2];
      const base = path.resolve(cfg.workspace);
      const full = path.resolve(base, rel);
      const r = path.relative(base, full);
      if (r.startsWith('..') || path.isAbsolute(r)) return taskReply(chatId, chatType, '只能跑 workspace 内文件。');
      if (!fs.existsSync(full)) return taskReply(chatId, chatType, '找不到脚本。');
      const ext = path.extname(full).toLowerCase();
      const bin = ext === '.ps1' ? 'powershell.exe' : ext === '.bat' ? 'cmd.exe' : (ext === '.js' || ext === '.mjs') ? process.execPath : '';
      if (!bin) return taskReply(chatId, chatType, '只支持 .ps1/.bat/.js/.mjs。');
      const args = ext === '.ps1' ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', full] : ext === '.bat' ? ['/c', full] : [full];
      try {
        const out = await new Promise((resolve, reject) => {
          const child = spawn(bin, args, { cwd: cfg.workspace, windowsHide: true });
          let text = '';
          child.stdout.on('data', (c) => { text += c; });
          child.stderr.on('data', (c) => { text += c; });
          const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } reject(new Error('timeout')); }, 15000);
          child.on('error', reject);
          child.on('close', (code) => { clearTimeout(timer); resolve('exit=' + code + '\n' + text.slice(-3000)); });
        });
        return taskReply(chatId, chatType, String(out).slice(0, 1800));
      } catch (e) {
        return taskReply(chatId, chatType, '跑失败：' + String(e && e.message));
      }
    }

    if (cmd === 'reset') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能改。');
      if (cfg.guiBroker.enabled && chatType === 'private' && sender === masterWxid) {
        return taskReply(chatId, chatType, 'broker 固定在 GUI 会话，旧 /reset 不会清 GUI；请用 GUI 新建会话。');
      }
      const scope = 'wechat:' + (chatType === 'group' ? 'g' : 'u') + ':' + chatId;
      try { store.del(scope); } catch { /* ignore */ }
      return taskReply(chatId, chatType, '清了本会话的 adapter 映射，下条消息开新会话。');
    }

    if (cmd === 'agent') {
      if (!isMaster) return taskReply(chatId, chatType, '这个只有主人能看。');
      return taskReply(chatId, chatType, 'DSH 原生 agent 已接管；旧后台 agent 未启用。复杂后台任务用 /task。');
    }

    return null;
  }

  async function handleReminderIntent(payload) {
    if (!proactive || !careLlm || careLlm.isMock) return null;
    const text = String(payload.text || payload.content || '').trim();
    if (!/(提醒我|记得提醒|到点叫|叫我起来|别忘提醒)/.test(text)) return null;
    const chatType = taskChatType(payload);
    const sender = String(payload.sender_id || payload.senderId || '');
    if (chatType !== 'private' || sender !== masterWxid) return null;
    try {
      const parsed = await proactive.parseReminder(careLlm, text);
      if (!parsed) return null;
      const item = proactive.addReminder({
        chatId: String(payload.chat_id || payload.chatId || ''),
        ownerId: sender,
        due: parsed.due,
        what: parsed.what,
      });
      const d = new Date(item.due);
      const when = d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      return taskReply(String(payload.chat_id || payload.chatId || ''), chatType, '好，' + when + ' 提醒你：' + item.what);
    } catch { return null; }
  }

  if (proactive) {
    const reminderTimer = setInterval(() => {
      if (!readOnline()) return;
      let due = [];
      try { due = proactive.dueReminders(); } catch { return; }
      for (const r of due) {
        try {
          enqueue({ chatId: r.chatId, chatType: 'private', kind: 'text', text: '主人，到点了——' + r.what });
        } catch { /* ignore */ }
      }
    }, 20000);
    if (reminderTimer.unref) reminderTimer.unref();
  }

  let groupTopicBusy = false;
  const groupTopicTimer = setInterval(async () => {
    if (groupTopicBusy || !groupProactiveArmed || !proactive || !careLlm || careLlm.isMock) return;
    if (!((((visionConfig || {}).proactive || {}).group || {}).enabled)) return;
    if (!readOnline()) return;
    groupTopicBusy = true;
    try {
      const groups = (((visionConfig.wechat || {}).listen || {}).groups || []).map(String);
      for (const chatId of groups) {
        const hist = groupHistory.load(chatId, 30) || [];
        const lastAt = Number((hist[hist.length - 1] || {}).ts) || 0;
        if (!proactive.groupTopicAllowed(visionConfig, 'wechat:g:' + chatId, lastAt)) continue;
        const recent = hist.filter((m) => m.role === 'user' && m.text).slice(-8).map((m) => (m.name || '群友') + '：' + String(m.text).slice(0, 80)).join('\n');
        // 群话题也交给「这个群自己的会话」生成：它看过这个群的上下文，接得上茬。
        const direct = '（系统提示，不是群友说的话）群里刚安静下来。你自己想主动在群里说一句，一句就够，25 字以内，'
          + '像随口接话。别打招呼、别说教、别用引号、别解释。只输出这句话本身。';
        let line = '';
        try {
          const gg = cfg.guiBroker || {};
          let tk = String(gg.token || '');
          if (!tk && gg.tokenFile) {
            try { tk = extractTokenFromLog(fs.readFileSync(gg.tokenFile, 'utf8')); } catch { /* ignore */ }
          }
          const sid = await ensureChatSession(tk, gg, chatId, String(gg.sessionId || ''));
          const broker = getGuiBroker(tk, { ...gg, sessionId: sid });
          const outG = await sessionScheduler.run(
            'system',
            sid,
            () => withLease('gui-broker:' + sid, () => broker.prompt(direct, []), {
              dir: cfg.dataDir,
              owner: 'adapter-' + process.pid,
              ttlMs: Number(gg.leaseTtlMs) || 120000,
              waitMs: Number(gg.leaseWaitMs) || 30000,
            }),
            { priority: SYSTEM_CYCLE_PRIORITY },
          );
          line = String((outG && outG.text) || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(-1)[0] || '';
        } catch (e) {
          log({ kind: 'group-topic-main-fail', error: String(e && e.message).slice(0, 120) });
        }
        if (!line && careLlm && !careLlm.isMock) {
          const out = await careLlm.complete({
            system: '你是群聊里的鲸鲸。根据最近的群聊内容，只输出一句适合现在发到群里的话（不超过25字，像随口加入聊天，别打招呼，别说教，别用引号，不要解释）。',
            turns: [{ role: 'user', content: recent || '（群里很久没说话了）' }],
            maxTokens: 100,
            skipGovernor: true,
          });
          line = String(out || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(-1)[0] || '';
        }
        const text = line.replace(/^["'「」]|["'「」]$/g, '').slice(0, 40);
        if (text.length < 4) continue;
        proactive.markGroupSent('wechat:g:' + chatId);
        enqueue({ chatId, chatType: 'group', kind: 'text', text });
        log({ kind: 'group-topic', chatId, text });
      }
    } catch (e) {
      log({ kind: 'group-topic-fail', error: String(e && e.message).slice(0, 120) });
    } finally {
      groupTopicBusy = false;
    }
  }, 15 * 60 * 1000);
  if (groupTopicTimer.unref) groupTopicTimer.unref();

  const guiBrokerCache = new Map();
  const guiInputCache = new Map();
  const guiInputInflight = new Set();
  const GUI_INPUT_TTL_MS = 10 * 60 * 1000;
  const GUI_INPUT_MAX = 200;
  const guiInputJobs = createGuiInputStore(String(cfg.guiInputJobsFile || path.join(cfg.dataDir, 'gui-input-jobs.json')), { max: GUI_INPUT_MAX });
  guiInputJobs.load();

  // 群 → 独立 session 的映射（第一次见到这个群就建一个，之后一直用它）
  const chatSessionsFile = String(cfg.chatSessionsFile || path.join(cfg.dataDir, 'chat-sessions.json'));
  const slangSessionsFile = path.join(cfg.dataDir, 'slang-sessions.json');
  async function ensureChatSession(token, g, chatId, fallback, title, platform = '', chatType = '') {
    const key = String(chatId || '');
    if (!key) return { sid: fallback, created: false };
    const store = loadChatSessions(chatSessionsFile, { log });
    const byChat = store.byChat || {};
    const save = () => saveChatSessions(chatSessionsFile, { byChat, meta: store.meta || {} }, { log });
    const markChat = (sid) => {
      try { setSessionKind(String(sid), { kind: 'chat', scope: scopeOfChatId(key, platform, chatType), title: String(title || ''), source: 'adapter' }, cfg); } catch { /* kind best effort */ }
      rememberSlangSession(slangSessionsFile, { sessionId: sid, platform, chatId: key, chatType }, { log });
      store.meta[key] = { platform: String(platform || 'wechat').toLowerCase(), chatType: String(chatType || '').toLowerCase() };
      save();
    };
    if (byChat[key]) { markChat(byChat[key]); return { sid: String(byChat[key]), created: false }; }
    try {
      const boot = getGuiBroker(token, { ...g, sessionId: fallback || String(g.sessionId || '') || 'bootstrap' });
      const createRequest = cfg.workspaceId ? { workspaceId: String(cfg.workspaceId) } : { cwd: cfg.workspace };
      const out = await boot.call('session/create', { request: createRequest });
      const sid = String((out && out.sessionId) || '');
      if (!sid) return { sid: fallback, created: false };
      const label = String(title || '').trim().slice(0, 60);
      if (label) {
        try { await boot.call('session/rename', { request: { sessionId: sid, title: label } }); } catch { /* title is best-effort */ }
      }
      byChat[key] = sid;
      markChat(sid);
      log({ kind: 'chat-session', chatId: key, sessionId: sid, title: label || undefined });
      return { sid, created: true };
    } catch (e) {
      log({ kind: 'chat-session-fail', chatId: key, error: String(e && e.message).slice(0, 120) });
      return { sid: fallback, created: false };
    }
  }

  function getGuiBroker(token, g) {
    const key = String(token || '') + '|' + String(g.url || '') + '|' + String(g.sessionId || '');
    let broker = guiBrokerCache.get(key);
    if (!broker) {
      // Test seam: integration tests inject a fake broker; production uses the real RPC client.
      broker = typeof g.createBroker === 'function'
        ? g.createBroker({ baseUrl: g.url, token, sessionId: g.sessionId })
        : createGuiBroker({
          baseUrl: g.url,
          token,
          sessionId: g.sessionId,
          timeoutMs: Number(g.timeoutMs) || 120000,
          maxQueue: Number(g.maxQueue) || 8,
        });
      guiBrokerCache.set(key, broker);
    }
    return broker;
  }

  async function handleGuiBroker(payload, { deliver = true, priority } = {}) {
    const g = cfg.guiBroker || {};
    if (g.enabled !== true) return null;
    const platform = String(payload.platform || 'wechat');
    // 调用方决定优先级；synthetic GUI/system 输入不能默认拿 chat 的 0。
    const jobPriority = Number.isFinite(Number(priority))
      ? Number(priority)
      : (deliver ? CHAT_CYCLE_PRIORITY : SYSTEM_CYCLE_PRIORITY);
    const chatType = taskChatType(payload);
    const sender = String(payload.sender_id || payload.senderId || '');
    const routes = Array.isArray(g.routes) ? g.routes.map(String) : ['master'];
    const isMaster = platform === 'qq'
      ? Boolean(qqOwner()) && sender === qqOwner()
      : sender === masterWxid;
    const _inline = parseInlineQuote(payload.text || payload.content || ''); let text = _inline.text;
    const inboundQuote = String(payload.reply_text || payload.replyText || _inline.quote || '').trim().slice(0, 1000);
    if (!text || text.startsWith('/')) return null;
    const rawImage = String(payload.image || payload.image_base64 || '').replace(/^data:[^,]*,/, '');
    const incomingImagePath = String(payload.image_path || '').trim();
    const currentSender = String(payload.sender_name || payload.senderName || '群友');
    const images = (rawImage || incomingImagePath) ? [{
      type: 'image',
      mediaType: String(payload.mime || 'image/png').split(';')[0],
      data: rawImage,
      name: '图片1（当前消息，' + currentSender + '）',
    }] : [];
    const chatId = String(payload.chat_id || payload.chatId || '');
    const msgId = String(payload.msg_id || payload.msgId || '');
    const envelope = normalizeInboundEnvelope(payload, platform);
    const envelopeKey = cycleKey(envelope);
    // synthetic：/api/gui/input、proactive、care 等共用 GUI session 的系统输入。
    const synthetic = isSyntheticGuiInput(payload, { deliver });
    let currentImagePath = '';
    if ((rawImage || incomingImagePath) && chatId) {
      try {
        currentImagePath = saveInboundImage({
          mediaTempRoot, chatId, rawImage, imagePath: incomingImagePath, mime: payload.mime,
        });
        lastMediaByScope.set(String(platform) + ':' + (chatType === 'group' ? 'g' : 'u') + ':' + chatId, currentImagePath);
        if (images[0]) {
          const modelImage = modelImageFor(currentImagePath);
          images[0].data = modelImage.data;
          if (modelImage.mediaType) images[0].mediaType = modelImage.mediaType;
        }
      } catch { currentImagePath = ''; }
    }
    const runtimeTarget = g.sessionId ? '' : String(readRuntime({ runtimeFile: cfg.runtimeFile }).guiSessionId || '');
    const targetSessionId = String(payload.targetSessionId || payload.sessionId || g.sessionId || runtimeTarget || '');
    if (!targetSessionId || !g.url) throw new Error('gui broker config incomplete');
    if (chatType === 'private' && isMaster) {
      try { setSessionKind(targetSessionId, { kind: 'chat', scope: 'gui:whale', title: '鲸鲸', source: 'adapter' }, cfg); } catch { /* kind best effort */ }
    }
    // 一条消息的提交上下文：群聊 onAdmitted 与私聊落盘路径共用。
    const messageContext = {
      payload, g, chatType, chatId, sender, text, images, msgId, envelope, envelopeKey,
      synthetic, currentImagePath, platform, targetSessionId, jobPriority, isMaster, inboundQuote,
    };

    if (chatType === 'group') {
      if (!routes.includes('groups') && !routes.includes('all')) return null;
      const msgLike = {
        chatId, chatType: 'group', text, senderId: sender,
        senderName: String(payload.sender_name || payload.senderName || '群友'),
        msgId,
        imagePath: currentImagePath,
        mime: currentImagePath ? String(payload.mime || 'image/jpeg').split(';')[0] : '',
        atMe: Boolean(payload.at_me ?? payload.atMe),
        replyToBot: Boolean(payload.reply_to_bot ?? payload.replyToBot),
        isMaster,
        ts: Number(payload.timestamp || payload.ts) || Date.now(),
      };
      // 每条被监听群消息都独立成 episode；judge 只决定是否接话，不决定是否记录。
      await observeGroupMessage({
        platform, chatId, senderName: msgLike.senderName, text, msgId, ts: msgLike.ts,
      });
      // Judge admission（Task 8）：dedupe 早于 judge；seq 在最早入站处分配；
      // 同一群 judge 串行；judge=false 只释放 seq，不创建 cycle。
      const admission = await groupAdmission.admit(
        envelope,
        () => judgeGroupReply({
          chatId,
          text,
          senderName: msgLike.senderName,
          senderId: msgLike.senderId,
          atMe: msgLike.atMe,
          replyToBot: msgLike.replyToBot,
          images,
          msgId,
        }),
        {
          // 和旧行为一致：judge 看历史前先把当前消息记入群历史；重复消息不会走到这里。
          onAccepted: () => { try { groupPolicy.observe(msgLike); } catch { /* ignore */ } },
          // admission→ensureSession→cycle ingest 必须同属一个 per-key queue 任务，
          // 保证同群 version 顺序就是 judge 顺序。
          onAdmitted: () => finishBrokerTransaction(messageContext),
        },
      );
      if (admission.duplicate) {
        const status = cycleCoordinator.status(envelopeKey);
        log({ kind: 'group-duplicate', chatId, msgId, key: envelopeKey });
        return {
          ok: true,
          duplicate: true,
          cycleKey: envelopeKey,
          version: status && status.exists ? status.version : 0,
        };
      }
      if (!admission.admitted) {
        const reason = admission.verdict && admission.verdict.reply
          ? 'judge_barrier'
          : ((admission.verdict && admission.verdict.reason) || 'judge_skip');
        log({
          kind: 'group-skip',
          chatId,
          reason,
          seq: admission.seq,
          blockedBy: admission.gate && admission.gate.blockedBy,
          text: String(text).slice(0, 80),
        });
        return { ok: true, ignored: true, reason };
      }
      // onAdmitted 已在这个 key 的 queue 任务内完成 session + cycle ingest。
      return admission.transaction;
    } else if (chatType === 'private') {
      const allowed = isMaster
        ? (routes.includes('master') || routes.includes('all-private') || routes.includes('all') || routes.length === 0)
        : (routes.includes('all-private') || routes.includes('all'));
      if (!allowed) return null;
    } else {
      return null;
    }

    return finishBrokerTransaction(messageContext);
  }

  /**
   * 一条消息从 token 解析到 cycle ingest 的完整提交。
   *
   * 群聊 admitted 时由 groupAdmission.onAdmitted 在同一个 per-key queue 任务内调用，
   * 因此 ensureChatSession 的 await 不会落在 admission 与 version++ 之间；
   * 私聊仍直接调用（没有 judge 顺序要求）。
   */
  async function finishBrokerTransaction({
    payload, g, chatType, chatId, sender, text, images, msgId, envelope, envelopeKey,
    synthetic, currentImagePath, platform, targetSessionId, jobPriority, isMaster, inboundQuote,
  }) {
    let bg = null;
    let sessionWasCreated = false;
    let token = String(g.token || '');
    if (!token) {
      // GUI can be restarted by different launchers: the scheduled task writes
      // %LOCALAPPDATA%\dsh\web.log, while older scripts wrote data/gui-3080.log.
      // Read every known log and use the newest one, not a single hard-coded path.
      const candidates = [
        g.tokenFile,
        path.join(repoRoot, 'data', 'gui-3080.log'),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'dsh', 'web.log'),
      ].filter(Boolean);
      let bestAt = 0;
      for (const file of new Set(candidates)) {
        try {
          const st = fs.statSync(file);
          if (st.mtimeMs < bestAt) continue;
          const found = extractTokenFromLog(fs.readFileSync(file, 'utf8'));
          if (found) { token = found; bestAt = st.mtimeMs; }
        } catch { /* missing log is fine */ }
      }
    }
    if (!token) throw new Error('gui broker token missing');
    // 群聊按 chatId 分到独立 session；别人的私聊也各开一个，只有主人的私聊沿用当前会话。
    let effectiveSession = targetSessionId;
    if (chatType === 'group' || (chatType === 'private' && !isMaster)) {
      const titleBase = String(payload.chat_title || payload.chatTitle || payload.sender_name || payload.senderName || chatId || sender || '').trim();
      const title = titleBase && chatType === 'group' && !titleBase.endsWith('群') ? titleBase + ' 群' : titleBase;
      const ensured = await ensureChatSession(token, g, chatId || sender, targetSessionId, title, platform, chatType);
      effectiveSession = ensured.sid;
      sessionWasCreated = ensured.created;
    }
    bg = { ...g, sessionId: effectiveSession };
    const broker = getGuiBroker(token, bg);
    // 每条都带来源 + 时间戳：群聊/私聊混在同一个会话里，靠这两个字段分得清谁先说。
    const _now = new Date();
    const _hms = [_now.getHours(), _now.getMinutes(), _now.getSeconds()]
      .map((n) => String(n).padStart(2, '0')).join(':');
    const _stamp = _now.getFullYear() + '-' + String(_now.getMonth() + 1).padStart(2, '0') + '-' + String(_now.getDate()).padStart(2, '0') + ' ' + _hms;
    const _fmtGroupTime = (ts) => {
      const d = new Date(Number(ts));
      if (!Number.isFinite(d.getTime())) return '[--:--]';
      const hm = [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
      return d.toDateString() === _now.toDateString() ? '[' + hm + ']' : '[' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm + ']';
    };
    const _platformLabel = platform === 'qq' ? 'QQ' : '微信';
    const _groupWho = (m) => {
      if (m.role === 'assistant') return '鲸鲸';
      const name = String(m.name || '群友');
      const uid = String(m.uid || '').trim();
      if (!uid) return name;
      const person = _resolve(uid, chatId);
      const tag = person && person.isOwner ? '【主人】' : (person ? '【' + person.label + '】' : '');
      // 微信正文常已带 wxid: 前缀；不要重复。QQ 正文通常没有号码，要补上。
      if (String(m.text || '').startsWith(uid + ':')) return name + tag;
      return name + '（' + uid + '）' + tag;
    };
    const _senderId = String(payload.sender_id || payload.senderId || sender || '');
    const _whoName = String(payload.sender_name || payload.senderName || (chatType === 'group' ? '群友' : sender) || '对方');
    const _identity = identityStore ? identityStore.load(cfg.dataDir) : null;
    const _resolve = (uid, chat = '') => {
      if (!_identity || !uid) return null;
      const id = (_identity.map || {})[String(platform) + ':' + String(uid)];
      if (!id) return null;
      const item = _identity.identities && _identity.identities[id];
      if (!item) return null;
      const member = (item.members || []).find((m) => String(m.platform) === String(platform) && String(m.userId) === String(uid));
      const group = member && (member.groups || []).find((g) => String(g.chatId) === String(chat));
      if (group && group.visible === false) return null;
      return { id, label: (group && group.alias) || item.label || id, isOwner: id === 'owner' };
    };
    const _person = _resolve(_senderId, chatId);
    const _roleTag = isMaster ? '【主人】' : (_person && !_person.isOwner ? '【' + _person.label + '】' : '');
    const _who = (_senderId && !String(text || '').startsWith(_senderId + ':')
      ? _whoName + '（' + _senderId + '）'
      : _whoName) + _roleTag;
    const _src = chatType === 'group'
      ? '[群聊 ' + _platformLabel + ' ' + chatId + ']'
      : '[私聊 ' + _platformLabel + ' ' + (sender || chatId) + ']';
    const _msgTs = Number(payload.timestamp || payload.ts) || Date.now();
    if (platform && chatId) lastActiveChat = { platform, chatId, chatType };
    if (platform === 'qq' && chatType === 'private' && isMaster) lastQqPrivateChatId = String(chatId || '');
    let _ctxHist = [];
    const _quoted = inboundQuote;
    let _quoteBlock = _quoted ? '【引用了这条消息】' + _quoted + '\n' : '';
    const _header = _src + ' ' + _stamp + ' ' + _who + '：';
    const hiddenParts = [_header, ...(await workingMemory.hidden(memoryFetch, scopeFor(platform, chatType, chatId, sender), text, isMaster && chatType === 'private' && !synthetic, { sessionId: effectiveSession, newSession: sessionWasCreated, tainted: Boolean(_quoted) })), ...(await storylineContext.hidden({ enabled: isMaster && chatType === 'private' && !synthetic }))];
    if (_quoteBlock) hiddenParts.push(_quoteBlock);
    let promptText = _header + _quoteBlock + text;
    const _metaNeeded = sessionWasCreated || !groupContext[chatId];
    if (chatType === 'group' && _metaNeeded) {
      const _metaBlock = '【群聊连续性】这是同一个群的连续对话。之前轮次里出现过的群消息也属于群历史；不要只按本轮记录判断，也不要因为背景换了就说没看到。\n\n';
      promptText = _metaBlock + promptText;
      hiddenParts.unshift(_metaBlock);
    }
    if (chatType === 'group') {
      try {
        // groupHistory sees every allowed message; DSH only sees woken turns.
        // Seed a new session, otherwise replay only the user messages after the marker.
        const _seed = sessionWasCreated || !groupContext[chatId];
        _ctxHist = selectGroupContext(groupHistory.load(chatId, 30) || [], groupContext[chatId], {
          seed: _seed, currentMsgId: msgId, max: 20,
        });
        if (!synthetic) {
          // 同一 cycle 快照里的更早消息会由连续发送提示统一带上，不能在这里重复回放。
          const pendingSnapshot = cycleCoordinator.status(envelopeKey).snapshot || [];
          const pendingIds = new Set(pendingSnapshot.map((item) => String(item.messageId || '')).filter(Boolean));
          if (pendingIds.size) _ctxHist = _ctxHist.filter((m) => !pendingIds.has(String(m.msgId || '')));
        }
        const lines = _ctxHist.filter((m) => m.text)
          .map((m) => _fmtGroupTime(m.ts) + ' ' + _groupWho(m) + '：' + String(m.text).replace(/\s+/g, ' ').slice(0, 240));
        if (lines.length) {
          const _historyBlock = buildGroupHistoryBlock(lines, _stamp);
          promptText = _historyBlock + promptText;
        }
      } catch { /* history is best effort */ }
    }
    const cleanGroupText = chatType === 'group'
      ? buildCleanGroupTranscript(_ctxHist, { currentName: _whoName, currentText: text })
      : '';
    if (chatType === 'group' && !synthetic && !isMaster && !_person && _senderId) {
      try {
        const hist = groupHistory.load(chatId, 80).filter((m) => String(m.uid || '') === _senderId && m.role === 'user');
        const ids = new Set(hist.map((m) => String(m.msgId || '')).filter(Boolean));
        if (msgId && !ids.has(String(msgId))) ids.add(String(msgId));
        const key = String(platform) + ':' + _senderId;
        const already = (_identity.candidates || []).some((c) => (c.memberKeys || []).includes(key));
        if (ids.size >= 3 && !already) {
          const proposedId = 'person_' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
          const recent = hist.slice(-3)
            .map((m) => String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 80))
            .filter(Boolean);
          const evidenceText = '群消息出现 ' + ids.size + ' 次'
            + (recent.length ? '；最近：' + recent.join(' / ') : '');
          void memoryFetch('/identity/propose', {
            target: 'member', proposedId, label: _whoName,
            members: [{ platform, userId: _senderId, nickname: _whoName }],
            evidence: [{ source: 'auto-observe', text: evidenceText, ts: Date.now() }],
            confidence: 0.4, proposedBy: 'auto-observe',
          }).catch(() => {});
        }
      } catch { /* auto proposal is best effort */ }
    }
    const promptImages = chatType === 'group'
      ? collectHistoryImages(_ctxHist, { baseImages: images, currentImagePath, limit: 4 })
      : images.slice();
    // 可引用消息只暴露不透明 qN，不把平台 msgId 交给模型。
    try {
      const _quoteScope = quoteScopeOf(platform, chatType, chatId);
      const _refs = rememberQuoteRefs(_quoteScope, chatId, msgId);
      if (platform === 'qq' && chatType === 'private' && isMaster) quoteStore.alias('gui:whale', _quoteScope);
      const _refsBlock = buildQuoteRefsBlock(_refs);
      if (_refsBlock) {
        promptText += _refsBlock;
        hiddenParts.push(_refsBlock);
      }
    } catch { /* quote refs are best effort */ }

    if (promptImages.length) hiddenParts.push(withImageMapping('', promptImages).trim());
    if (synthetic && text) hiddenParts.push(text);
    const hiddenText = hiddenParts.filter(Boolean).join('\n\n');
    const hiddenOk = Boolean(hiddenText) && writePromptContext(effectiveSession, hiddenText);
    const promptForRun = hiddenOk ? text : promptText;
    // 图片对应表延后到最终组装：synthetic 用单条图片，cycle 用合并后的图片。
    const visibleForRun = hiddenOk && synthetic
      ? '（系统事件）'
      : (chatType === 'group' ? (cleanGroupText || promptText) : promptForRun);
    const promptWithImages = hiddenOk ? visibleForRun : withImageMapping(visibleForRun, promptImages);
    const leaseOptions = {
      dir: cfg.dataDir,
      owner: 'adapter-' + process.pid,
      ttlMs: Number(g.leaseTtlMs) || 120000,
      waitMs: Number(g.leaseWaitMs) || 30000,
    };
    const runBrokerPrompt = (prompt, promptImagesForRun) => withLease(
      'gui-broker:' + effectiveSession,
      () => broker.prompt(prompt, promptImagesForRun),
      leaseOptions,
    );

    // Synthetic GUI/system prompt：和主人私聊共用 session，但只排队、不进入 chat cycle。
    if (synthetic) {
      const out = await sessionScheduler.run(
        'system',
        effectiveSession,
        () => runBrokerPrompt(promptWithImages, promptImages),
        { priority: jobPriority },
      );
      const rawOut = String(out.text || '').trim();
      if (isSkipReply(rawOut)) {
        log({ kind: 'group-model-skip', sessionId: effectiveSession, chatId, traceId: out.traceId, turn: out.turn });
        return { ok: true, ignored: true, reason: 'model_skip' };
      }
      const bubbles = splitBubbles(out.text);
      log({
        kind: 'gui-broker-synthetic', sessionId: effectiveSession, chatType,
        traceId: out.traceId, turn: out.turn, seq: out.seq, text: String(out.text).slice(0, 80),
      });
      return {
        ok: true, broker: true, synthetic: true, quote: false, bubbles, text: out.text,
        traceId: out.traceId, turn: out.turn, seq: out.seq,
      };
    }

    // 真实聊天：入站先入 cycle 就返回，生成在后台按 settle/maxCollect 触发。
    // 这样 bridge（单 worker）才能把用户紧接着发的下一条送进来，形成同一轮回复。
    const cycleContext = {
      sessionId: effectiveSession,
      envelope,
      stopBeforeRun: () => stopSessionWatcher(effectiveSession),
      buildPrompt: (status) => {
        const mergedImages = mergeCyclePromptImages(status, promptImages);
        let baseText = visibleForRun;
        const snapshot = Array.isArray(status && status.snapshot) ? status.snapshot : [];
        const cleanSnapshot = snapshot.map((x) => chatType === 'group' ? String((x && x.senderName) ? x.senderName + '：' : '') + String((x && x.text) || '') : formatCycleEnvelopeLine(x)).filter(Boolean).join('\n\n');
        if (cleanSnapshot) baseText = cleanSnapshot;
        if (hiddenOk && snapshot.length > 1) {
          const block = '【用户刚刚连续发送了 ' + snapshot.length + ' 条消息：下面这些是较早的几条，最后一条是「现在要处理的新消息」；'
            + '请合并理解，回答最新完整的意思，不要逐条回复】\n'
            + snapshot.slice(0, -1).map(formatCycleEnvelopeLine).join('\n');
          if (!appendPromptContext(effectiveSession, block)) log({ kind: 'cycle-hidden-append-fail' });
        }
        return {
          text: hiddenOk ? baseText : withImageMapping(baseText, mergedImages),
          images: mergedImages,
        };
      },
      // cycle 开始时记录 session 当前 asOfSeq 作为 baseSeq；prompt 返回后重新读
      // session/page，任何 baseSeq 之后不是 coordinator 自己发出的 GUI user/message
      // 都让这一轮作废（spec §20.5）。
      run: async ({ prompt }) => {
        const baseSeq = await readSessionAsOfSeq(broker, effectiveSession);
        const out = await runBrokerPrompt(prompt.text, prompt.images);
        rememberCoordinatorRpcId(effectiveSession, out && out.requestId);
        const external = await detectExternalGuiInput({ broker, sessionId: effectiveSession, baseSeq });
        if (external) {
          log({
            kind: 'gui-external-input',
            sessionId: effectiveSession,
            seq: Number(external.seq) || 0,
            text: String(external.data && external.data.message && external.data.message.content || '').slice(0, 80),
          });
          return { ...out, baseSeq, externalInvalidated: true, externalSeq: Number(external.seq) || 0 };
        }
        return { ...out, baseSeq };
      },
      publish: async ({ cycle, out, bubbles }) => {
        // 引用锚点 = 本轮最新 admitted 消息的原文；只有第一条气泡引用（sendBubbles 内保证）。
        const anchor = (cycle.snapshot || []).find((item) => String(item.messageId) === String(cycle.anchorMessageId))
          || (cycle.snapshot || [])[(cycle.snapshot || []).length - 1]
          || envelope;
        const quoteText = String(anchor && anchor.text || text || '');
        await sendBubbles({
          platform, chatId, chatType, bubbles, quoteText, sourceTs: _msgTs, cycle,
        });
        if (chatType === 'group') {
          groupContext[chatId] = { ts: _msgTs, msgId };
          saveGroupContext(groupContextFile, groupContext);
          try { groupPolicy.recordReply({ chatId }); groupPolicy.observeReply({ chatId, senderId: 'bot', text: out.text }); } catch { /* ignore */ }
        }
        startSessionWatcher({
          broker, sessionId: effectiveSession, platform, chatId, chatType,
          afterTurn: out.turn, afterSeq: out.seq, sourceTs: _msgTs,
          cycleId: cycle.cycleId, cycleVersion: cycle.version, chatKey: cycle.key,
          bubbleIndexStart: bubbles.length,
        });
        log({
          kind: 'gui-broker-cycle', sessionId: effectiveSession, chatType, cycleId: cycle.cycleId,
          version: cycle.version, bubbles: bubbles.length,
          traceId: out.traceId, turn: out.turn, seq: out.seq, text: String(out.text).slice(0, 80),
        });
      },
      onFailure: (err) => {
        // 旧 seen 幂等层也要释放：webhook 在进入 broker 之前就按 msgId 拦截重投，
        // 只释放 cycle dedupe 不够，bridge 重投会在这里被误判成 duplicate。
        if (msgId) { try { seen.delete(msgId); } catch { /* ignore */ } }
        log({
          kind: 'chat-cycle-broker-fail',
          sessionId: effectiveSession,
          chatId,
          error: String(err && err.message || err).slice(0, 200),
        });
      },
    };
    // 群消息在 judge 之前已经 dedupe.accept；这里不能按 duplicate 丢掉已放行的消息。
    const queued = cycleWiring.ingest(envelope, cycleContext, { preAccepted: chatType === 'group' });
    if (queued.duplicate) {
      log({ kind: 'chat-cycle-duplicate', key: queued.key, version: queued.version, msgId });
      return { ok: true, duplicate: true, cycleKey: queued.key, version: queued.version };
    }
    log({ kind: 'chat-cycle-ingest', key: queued.key, version: queued.version, chatType });
    return { ok: true, queued: true, cycleKey: queued.key, version: queued.version };
  }

  function extractGuiToken(g) {
    let token = String(g.token || '');
    if (token) return token;
    const candidates = [
      g.tokenFile,
      path.join(repoRoot, 'data', 'gui-3080.log'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'dsh', 'web.log'),
    ].filter(Boolean);
    let bestAt = 0;
    for (const file of new Set(candidates)) {
      try {
        const st = fs.statSync(file);
        if (st.mtimeMs < bestAt) continue;
        const found = extractTokenFromLog(fs.readFileSync(file, 'utf8'));
        if (found) { token = found; bestAt = st.mtimeMs; }
      } catch { /* missing log is fine */ }
    }
    return token;
  }

  function taskScopeOf(item) {
    const chatId = String(item && item.chatId || '');
    const kind = item && item.chatType === 'group' ? 'g' : 'u';
    return 'task:wechat:' + kind + ':' + chatId;
  }

  function taskSessionTitle(item) {
    if (item && item.chatType === 'group') {
      const id = String(item.chatId || '').replace(/@chatroom$/i, '');
      return '任务 · 群 ' + id.slice(-6);
    }
    return '任务 · 主人私聊';
  }

  async function ensureTaskSession(scope, item) {
    const existing = getTaskSession(cfg.taskSessionsFile, scope);
    if (existing) {
      try { setSessionKind(String(existing), { kind: 'task', scope, title: taskSessionTitle(item), source: 'adapter' }, cfg); } catch { /* kind best effort */ }
      return existing;
    }
    const g = cfg.guiBroker || {};
    if (g.enabled !== true) throw new Error('gui broker disabled for task');
    const token = extractGuiToken(g);
    if (!token) throw new Error('gui broker token missing for task');
    const boot = getGuiBroker(token, { ...g, sessionId: String(g.sessionId || '') || 'bootstrap' });
    const workspaceId = String(cfg.taskWorkspaceId || cfg.workspaceId || '').trim();
    const request = workspaceId ? { workspaceId } : { cwd: cfg.workspace };
    const created = await boot.call('session/create', { request });
    const sid = String(created && created.sessionId || '');
    if (!sid) throw new Error('task session create failed');
    try { await boot.call('session/rename', { request: { sessionId: sid, title: taskSessionTitle(item) } }); } catch { /* title best effort */ }
    saveTaskSession(cfg.taskSessionsFile, scope, sid);
    try { setSessionKind(String(sid), { kind: 'task', scope, title: taskSessionTitle(item), source: 'adapter' }, cfg); } catch { /* kind best effort */ }
    log({ kind: 'task-session', scope, sessionId: sid });
    return sid;
  }

  async function runGuiTask(item) {
    const scope = taskScopeOf(item);
    const sid = await ensureTaskSession(scope, item);
    const g = cfg.guiBroker || {};
    const token = extractGuiToken(g);
    const broker = getGuiBroker(token, { ...g, sessionId: sid });
    const prompt = '[后台任务，不是聊天]\n'
      + '你现在的唯一任务是执行下面的后台任务。不要扮演鲸鲸聊天，不要寒暄，不要输出聊天口吻，不要问不必要的问题。\n\n'
      + '任务：\n' + String(item.instruction || '') + '\n\n完成后直接给出结果。';
    const out = await withLease('gui-broker:' + sid, () => broker.prompt(prompt, []), {
      dir: cfg.dataDir,
      owner: 'adapter-task-' + process.pid,
      ttlMs: Number(g.leaseTtlMs) || 120000,
      waitMs: Number(g.leaseWaitMs) || 30000,
    });
    log({ kind: 'task-gui', scope, sessionId: sid, turn: out.turn, seq: out.seq });
    return out;
  }

  let taskBusy = false;
  const taskTimer = tasksStore ? setInterval(async () => {
    if (taskBusy) return;
    if (!readOnline()) return;
    let item;
    try { item = tasksStore.next(); } catch { item = null; }
    if (!item) return;
    taskBusy = true;
    try {
      const out = await runGuiTask(item);
      const latest = tasksStore.get(item.id);
      if (latest && latest.cancelled) {
        tasksStore.update(item.id, { status: 'cancelled', endedAt: Date.now(), result: '' });
        enqueue({ chatId: item.chatId, chatType: item.chatType, kind: 'text', text: '任务已取消。' });
      } else {
        const text = String(out.text || '').trim();
        tasksStore.update(item.id, { status: 'done', endedAt: Date.now(), result: text.slice(0, 4000) });
        for (const b of splitBubbles('【任务完成】\n' + text)) {
          enqueue({ chatId: item.chatId, chatType: item.chatType, kind: 'text', text: b });
        }
      }
    } catch (e) {
      tasksStore.update(item.id, { status: 'failed', endedAt: Date.now(), error: String(e && e.message).slice(0, 500) });
      enqueue({ chatId: item.chatId, chatType: item.chatType, kind: 'text', text: '任务失败：' + String(e && e.message).slice(0, 200) });
    } finally {
      taskBusy = false;
    }
  }, 5000) : null;
  if (taskTimer && taskTimer.unref) taskTimer.unref();

  async function runGuiInput(text, targetSessionId) {
    const out = await handleGuiBroker({
      chat_id: 'gui',
      chat_type: 'private',
      sender_id: masterWxid,
      targetSessionId,
      text,
    }, { deliver: false, priority: SYSTEM_CYCLE_PRIORITY });
    if (!out) throw new Error('broker route rejected');
    return {
      ok: true,
      text: out.text,
      targetSessionId,
      traceId: out.traceId,
      turn: out.turn,
      seq: out.seq,
    };
  }

  function rememberGuiInput(key, value) {
    if (!key) return;
    guiInputCache.set(key, { at: Date.now(), value });
    while (guiInputCache.size > GUI_INPUT_MAX) {
      const oldest = guiInputCache.keys().next().value;
      if (oldest === undefined) break;
      guiInputCache.delete(oldest);
    }
  }

  function startGuiInputJob(key, targetSessionId, text) {
    if (guiInputInflight.has(key)) return;
    guiInputInflight.add(key);
    const prev = guiInputJobs.get(key) || {};
    guiInputJobs.set(key, { ...prev, at: Date.now(), status: 'queued', requestId: key, targetSessionId, text, attempts: Number(prev.attempts || 0) });
    Promise.resolve()
      .then(async () => {
        guiInputJobs.set(key, { ...(guiInputJobs.get(key) || {}), at: Date.now(), status: 'running' });
        const value = await runGuiInput(text, targetSessionId);
        rememberGuiInput(key, value);
        guiInputJobs.set(key, { ...(guiInputJobs.get(key) || {}), at: Date.now(), status: 'done', value, error: undefined });
        log({ kind: 'gui-input-async', requestId: key, targetSessionId, traceId: value.traceId, turn: value.turn, seq: value.seq });
      })
      .catch((e) => {
        const cur = guiInputJobs.get(key) || {};
        const attempts = Number(cur.attempts || 0) + 1;
        const message = String(e && e.message);
        if (attempts < 3) {
          const delay = Math.min(15000, 1000 * (2 ** attempts));
          guiInputJobs.set(key, { ...cur, at: Date.now(), status: 'queued', attempts, lastError: message, nextAt: Date.now() + delay });
          log({ kind: 'gui-input-async-retry', requestId: key, targetSessionId, attempts, delay, error: message.slice(0, 200) });
          const retryTimer = setTimeout(() => startGuiInputJob(key, targetSessionId, text), delay);
          if (retryTimer.unref) retryTimer.unref();
          return;
        }
        guiInputJobs.set(key, { ...cur, at: Date.now(), status: 'error', attempts, error: message });
        log({ kind: 'gui-input-async-fail', requestId: key, targetSessionId, attempts, error: message.slice(0, 200) });
      })
      .finally(() => guiInputInflight.delete(key));
  }

  function resumeGuiInputJobs() {
    for (const [key, job] of guiInputJobs.entries()) {
      if (!job || (job.status !== 'queued' && job.status !== 'running')) continue;
      if (!job.text || !job.targetSessionId) {
        guiInputJobs.set(key, { ...job, at: Date.now(), status: 'error', error: 'persisted job missing text/target' });
        continue;
      }
      startGuiInputJob(key, job.targetSessionId, job.text);
    }
  }

  const groupCollect = (msg) => {
    if (!msg.text || String(msg.text).startsWith('/')) return;
    const gs = ((visionConfig.wechat || {}).groupSettings || {})[msg.chatId] || {};
    if (gs.collect === false) return;
    corpus.append(msg.chatId, { ts: msg.ts, name: msg.senderName, uid: msg.senderId, text: msg.text });
  };

  const collectSticker = async (payload) => {
    const st = (visionConfig && visionConfig.sticker) || {};
    if (!st.collect || (!payload.is_sticker && !payload.isSticker)) return;
    if (!careLlm || careLlm.isMock) return;
    const raw = String(payload.image || payload.image_base64 || '').replace(/^data:[^,]*,/, '');
    if (!raw) return;
    const hash = String(payload.sticker_md5 || payload.stickerMd5 || crypto.createHash('md5').update(raw).digest('hex'));
    const indexDir = cfg.dataDir + '/stickers';
    const indexPath = indexDir + '/index.json';
    let idx = { items: [] };
    try { idx = JSON.parse(fs.readFileSync(indexPath, 'utf8')); } catch { /* ignore */ }
    idx.items = Array.isArray(idx.items) ? idx.items : [];
    if (idx.items.some((x) => x.hash === hash)) return;
    try {
      const out = await careLlm.complete({
        system: '你在看群里的一个表情包。按你自己的口味判断喜不喜欢：喜欢就收进表情库，平时聊天可以发。只输出 JSON：{"keep":true,"emotion":"happy|cute|angry|meh","desc":"不超过12字"} 或 {"keep":false}。',
        turns: [{ role: 'user', content: [
          { type: 'text', text: '这个表情包你喜欢吗？' },
          { type: 'image_url', image_url: { url: 'data:' + String(payload.mime || 'image/png') + ';base64,' + raw } },
        ] }],
        maxTokens: 200,
        skipGovernor: true,
      });
      const m = String(out || '').match(/\{[\s\S]*\}/);
      if (!m) return;
      const o = JSON.parse(m[0]);
      if (o.keep !== true) return;
      const emo = ['happy', 'cute', 'angry', 'meh'].includes(o.emotion) ? o.emotion : 'meh';
      const dirMap = { angry: '炸毛', cute: '傲娇', happy: '傲娇', meh: '其他' };
      const dir = indexDir + '/' + dirMap[emo];
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(dir + '/' + hash + '.png', Buffer.from(raw, 'base64'));
      try { fs.writeFileSync(dir + '/' + hash + '.txt', String(o.desc || ''), 'utf8'); } catch { /* ignore */ }
      idx.items.push({ hash, emotion: emo, desc: String(o.desc || '').slice(0, 20), at: Date.now(), from: String(payload.chat_id || '') });
      if (idx.items.length > 300) idx.items = idx.items.slice(-300);
      fs.mkdirSync(indexDir, { recursive: true });
      fs.writeFileSync(indexPath, JSON.stringify(idx, null, 1), 'utf8');
      log({ kind: 'sticker-collect', hash: hash.slice(0, 8), emotion: emo });
    } catch (e) {
      log({ kind: 'sticker-collect-fail', error: String(e && e.message).slice(0, 120) });
    }
  };

  const shareForChat = async (chatId) => {
    
    const load = (groupHistory && typeof groupHistory.load === 'function') ? groupHistory.load(chatId, 30) : [];
    const texts = (load || []).filter((m) => m.role === 'user' && m.text).map((m) => String(m.text).slice(0, 120));
    let topic = '';
    if (texts.length >= 3 && careLlm && !careLlm.isMock) {
      try {
        const out = await careLlm.complete({
          system: '你只输出 1 个适合去视频网站搜的中文话题词，不超过 8 个字，不要解释、不要标点。',
          turns: [{ role: 'user', content: texts.slice(-20).join('\n').slice(0, 1500) }],
        });
        topic = String(out || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 12);
      } catch { topic = ''; }
    }
    const cfgShare = (visionConfig && visionConfig.share) || {};
    const sources = Array.isArray(cfgShare.sources)
      ? cfgShare.sources.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)
      : ['bilibili'];
    if (!sources.includes('bilibili')) return { ok: true, video: null, topic, reason: 'no_source', sources };
    let video = topic ? await bilibili.pickByKeyword(visionConfig, topic) : null;
    if (!video) video = await bilibili.pickVideo(visionConfig);
    if (!video) return { ok: true, video: null, topic };
    const comments = await bilibili.fetchComments(video.bvid, 5);
    let comment = '';
    if (careLlm && !careLlm.isMock) {
      try {
        const sys = '你叫鲸鲸，爱刷视频的女生。看完这个视频，用第一人称说一句自己的感悟或吐槽（跟自己的生活、心情有关），10~20 字；不要复述标题、不要解释、不要提 AI/模型/token/提示词。';
        const user = '话题：' + (topic || '随便') + '\n标题：' + video.title + '\n评论：' + comments.slice(0, 3).join(' / ');
        comment = String(await careLlm.complete({ system: sys, turns: [{ role: 'user', content: user }] })).trim().slice(0, 60);
      } catch { comment = ''; }
    }
    return { ok: true, video, topic, comments: comments.slice(0, 3), comment };
  };

  const handleBridgeRoute = createBridgeRoutes({ coordinator: cycleCoordinator, touchOnline, log });
  const handleRequest = async (req, res) => {
    const traceId = trace.resolve(req); trace.enterWith(traceId);
    res.setHeader('x-trace-id', traceId); res.setHeader('x-request-id', traceId);
    const url = new URL(req.url || '/', 'http://127.0.0.1'); if (await imageApproval.handle(req, res, url)) return;
    const readJson = async () => {
      try {
        return JSON.parse((await readBody(req, cfg.maxBodyBytes)) || '{}');
      } catch (e) {
        log({ kind: 'adapter-bad-json', path: String(url.pathname || ''), traceId, error: String(e && e.message || e).slice(0, 160) });
        return {};
      }
    };

    if (req.method === 'POST' && url.pathname === '/api/core/send') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      const list = (Array.isArray(body.bubbles) ? body.bubbles : [body.text]).map(String).map((x) => x.trim()).filter(Boolean);
      if (!body.chatId || !list.length) return sendJson(res, 400, { ok: false, error: 'chatId/bubbles required' });
      const platform = String(body.platform || 'wechat');
      const chatId = String(body.chatId);
      const chatType = body.chatType === 'group' ? 'group' : 'private';
      enqueueMany(list.map((text) => ({ platform, chatId, chatType, text })));
      return sendJson(res, 200, { ok: true, count: list.length });
    }

    if (req.method === 'GET' && url.pathname === '/api/platforms/online') {
      return sendJson(res, 200, { ok: true, online: { wechat: readOnline('wechat'), qq: readOnline('qq') } });
    }

    if (req.method === 'PUT' && url.pathname === '/api/platforms/online') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      const platform = String(body.platform || '').toLowerCase();
      if (!['wechat', 'qq'].includes(platform)) return sendJson(res, 400, { ok: false, error: 'unknown platform' });
      writeOnline(platform, body.online === true);
      log({ kind: 'online-api', platform, online: body.online === true });
      return sendJson(res, 200, { ok: true, platform, online: readOnline(platform) });
    }

    if (req.method === 'GET' && url.pathname === '/api/model') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const settings = (llmConfigApi && llmConfigApi.loadSettings(visionConfig)) || {};
      const providers = Object.entries((llmConfigApi && llmConfigApi.PROVIDERS) || {}).map(([id, p]) => ({
        id, label: p.label, baseUrl: p.baseUrl, model: p.model, models: p.models || [], hint: p.hint || '', needsKey: Boolean(p.needsKey),
      }));
      return sendJson(res, 200, {
        ok: true,
        current: careLlm ? careLlm.describe() : null,
        providers,
        settings: {
          provider: String(settings.provider || (careLlm && careLlm.provider) || ''),
          baseUrl: String(settings.baseUrl || ''),
          model: String(settings.model || ''),
        },
        judge: {
          provider: String((settings.judge && settings.judge.provider) || 'zhipu'),
          baseUrl: String((settings.judge && settings.judge.baseUrl) || 'https://open.bigmodel.cn/api/paas/v4'),
          model: String((settings.judge && settings.judge.model) || 'glm-4-flash'),
          timeoutMs: Number(settings.judge && settings.judge.timeoutMs) || 8000,
        },
        judgeCurrent: judgeLlm ? judgeLlm.describe() : null,
        judgeFallback: !judgeLlm,
      });
    }

    if (req.method === 'PUT' && url.pathname === '/api/model') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      if (!careLlm || !llmConfigApi) return sendJson(res, 400, { ok: false, error: 'LLM config unavailable' });
      const body = await readJson();
      const provider = String(body.provider || '').trim();
      const preset = llmConfigApi.PROVIDERS && llmConfigApi.PROVIDERS[provider];
      if (!preset) return sendJson(res, 400, { ok: false, error: 'unknown provider' });
      const baseUrl = String(body.baseUrl || preset.baseUrl || '').trim();
      const model = String(body.model || preset.model || '').trim();
      const apiKey = String(body.apiKey || '').trim();
      if (!baseUrl || !model) return sendJson(res, 400, { ok: false, error: 'baseUrl/model required' });
      const patch = { provider, baseUrl, model };
      if (apiKey) patch.apiKey = apiKey;
      if (apiKey) patch.keys = { [provider]: apiKey };
      llmConfigApi.saveSettings(visionConfig, patch);
      try { careLlm.reload(); } catch { /* best effort */ }
      return sendJson(res, 200, { ok: true, current: careLlm.describe() });
    }

    if (req.method === 'PUT' && url.pathname === '/api/model/judge') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      if (!llmConfigApi) return sendJson(res, 400, { ok: false, error: 'LLM config unavailable' });
      const body = await readJson();
      const provider = String(body.provider || '').trim();
      const preset = llmConfigApi.PROVIDERS && llmConfigApi.PROVIDERS[provider];
      if (!preset) return sendJson(res, 400, { ok: false, error: 'unknown provider' });
      const current = llmConfigApi.loadSettings(visionConfig) || {};
      const prev = current.judge || {};
      const next = {
        provider,
        baseUrl: String(body.baseUrl || preset.baseUrl || '').trim(),
        model: String(body.model || preset.model || '').trim(),
        apiKey: String(body.apiKey || prev.apiKey || '').trim(),
        timeoutMs: Math.max(1000, Number(body.timeoutMs) || 8000),
      };
      if (!next.apiKey) return sendJson(res, 400, { ok: false, error: 'apiKey required' });
      llmConfigApi.saveSettings(visionConfig, { judge: next });
      judgeLlm = buildJudgeLlm(next);
      return sendJson(res, 200, {
        ok: true,
        judge: { provider: next.provider, baseUrl: next.baseUrl, model: next.model, timeoutMs: next.timeoutMs },
        judgeCurrent: judgeLlm ? judgeLlm.describe() : null,
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/style/status') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      return sendJson(res, 200, { ok: true, stats: styleLearning.stats(), learnt: styleLearning.getLearnt(), candidate: styleLearning.getCandidate() });
    }

    if (req.method === 'GET' && url.pathname === '/api/style/data') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      return sendJson(res, 200, {
        ok: true,
        stats: styleLearning.stats(),
        feedback: styleLearning.getFeedback(),
        corpus: styleLearning.getCorpus(),
        learnt: styleLearning.getLearnt(),
        candidate: styleLearning.getCandidate(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/style/feedback') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      try {
        const item = styleLearning.recordFeedback({
          score: Number(body.score),
          reason: String(body.reason || ''),
          text: String(body.text || ''),
          chatId: String(body.chatId || ''),
          chatType: String(body.chatType || ''),
          msgId: String(body.msgId || ''),
        });
        return sendJson(res, 200, { ok: true, item });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/style/corpus') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      try {
        const item = styleLearning.addCorpus({ text: String(body.text || ''), kind: body.kind, source: 'console' });
        return sendJson(res, 200, { ok: true, item });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/style/learn') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      if (!styleLlm || styleLlm.isMock) return sendJson(res, 400, { ok: false, error: '风格归纳模型不可用（需要 config.deepseek.apiKey）' });
      try {
        const candidate = await styleLearning.learn((x) => styleLlm.complete(x));
        return sendJson(res, 200, { ok: true, candidate, diff: styleLearning.diff() });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/style/apply') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      try { return sendJson(res, 200, { ok: true, learnt: styleLearning.apply() }); }
      catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }

    if (req.method === 'POST' && url.pathname === '/api/style/undo') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      try { return sendJson(res, 200, { ok: true, learnt: styleLearning.undo() }); }
      catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }

    if (req.method === 'GET' && url.pathname === '/api/persona') {
      try {
        return sendJson(res, 200, { ok: true, persona: String(fs.readFileSync(cfg.personaFile, 'utf8')) });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'PUT' && url.pathname === '/api/persona') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      const next = String(body.persona || '');
      if (next.trim().length < 30) return sendJson(res, 400, { ok: false, error: 'persona too short' });
      try {
        const old = String(fs.readFileSync(cfg.personaFile, 'utf8'));
        const marker = '## Agent 运行规则';
        const idx = old.indexOf(marker);
        const suffix = idx >= 0 ? '\n\n' + old.slice(idx) : '';
        fs.mkdirSync(path.join(cfg.dataDir, 'persona-backups'), { recursive: true });
        fs.writeFileSync(path.join(cfg.dataDir, 'persona-backups', Date.now() + '.md'), old, 'utf8');
        fs.writeFileSync(cfg.personaFile, next.trim() + suffix, 'utf8');
        return sendJson(res, 200, { ok: true, length: next.trim().length });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/slang') {
      const platform = String(url.searchParams.get('platform') || '').toLowerCase();
      const scope = String(url.searchParams.get('scope') || '');
      const status = String(url.searchParams.get('status') || '').toLowerCase();
      return sendJson(res, 200, {
        ok: true,
        entries: slangStore.list({ platform, scope, status }),
        stats: slangStore.stats(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/slang') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      try {
        const result = slangStore.upsert({
          ...body,
          source: body.source === 'ai' ? 'ai' : 'manual',
          status: body.status === 'candidate' ? 'candidate' : 'confirmed',
        });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/slang/clear') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      slangStore.clear();
      return sendJson(res, 200, { ok: true });
    }

    const slangMatch = url.pathname.match(/^\/api\/slang\/([^/]+)$/);
    if (slangMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const id = decodeURIComponent(slangMatch[1]);
      if (req.method === 'DELETE') {
        return sendJson(res, slangStore.remove(id) ? 200 : 404, { ok: true });
      }
      const body = await readJson();
      const updated = slangStore.update(id, body);
      if (!updated) return sendJson(res, 404, { ok: false, error: 'not found' });
      return sendJson(res, 200, { ok: true, entry: updated });
    }

    if (req.method === 'GET' && url.pathname === '/api/platforms/access') {
      const platform = String(url.searchParams.get('platform') || '').toLowerCase();
      if (platform) return sendJson(res, 200, { ok: true, platform, access: getAccess(platform) });
      return sendJson(res, 200, { ok: true, access: { wechat: getAccess('wechat'), qq: getAccess('qq') } });
    }

    if (req.method === 'PUT' && url.pathname === '/api/platforms/access') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      const platform = String(body.platform || '').toLowerCase();
      if (!platform) return sendJson(res, 400, { ok: false, error: 'platform required' });
      try {
        const access = updateAccess(platform, {
          groups: body.groups,
          privates: body.privates,
          allowAllGroups: body.allowAllGroups,
          owner: body.owner,
        });
        return sendJson(res, 200, { ok: true, platform, access });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/platforms/seen') {
      const platform = String(url.searchParams.get('platform') || '').toLowerCase();
      const seen = loadSeen();
      return sendJson(res, 200, { ok: true, platform, seen: platform ? (seen[platform] || {}) : seen });
    }

    if (req.method === 'POST' && url.pathname === '/api/platforms/seen') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      recordSeen({
        platform: body.platform,
        chatType: body.chatType,
        chatId: body.chatId,
        name: body.name,
      });
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname.startsWith('/api/bridge/')) {
      await handleBridgeRoute(req, res, url, readJson);
      if (res.writableEnded) return;
    }
    if (req.method === 'GET' && url.pathname === '/api/care/due') {
      
      if (!readOnline()) return sendJson(res, 200, { ok: true, due: false, reason: 'offline' });
      if (careCooldown.active()) return sendJson(res, 200, { ok: true, due: false, reason: 'cooldown', remainingMs: careCooldown.remaining() });
      const last = Number(url.searchParams.get('last') || 0);
      const sentToday = Number(url.searchParams.get('sentToday') || 0);
      try {
        let out = care.careDue(visionConfig, {
          lastSentTs: Number.isFinite(last) && last > 0 ? last : 0,
          sentToday: Number.isFinite(sentToday) ? sentToday : 0,
        });
        const careCfg = visionConfig.care || {};
        if (out.due && careCfg.modelDecide === true && careLlm && !careLlm.isMock) {
          const cacheMs = Math.max(1, Number(careCfg.modelDecideCacheMinutes) || 3) * 60000;
          if (!careDecision.at || Date.now() - careDecision.at >= cacheMs) {
            let recent = '';
            try {
              const rec = await memoryFetch('/recall', {
                scope: 'wechat:u:' + masterWxid,
                query: '最近聊天 主人 情绪 作息 在忙什么',
                isMaster: true,
              });
              recent = (rec.items || []).slice(0, 6).map((x) => String(x.text || '')).join('\n');
            } catch { /* memory optional */ }
            const now = new Date();
            const sys = '你叫鲸鲸，是一个会主动找主人说话的女生。现在只需要判断：此刻你自己想不想先发一条私聊。'
              + '没有规矩、没有时间表，就看你自己：想找他说话、觉得他这会儿需要人陪、或者手里有件想跟他讲的事，就发；'
              + '不想说话、觉得他没空、或者只是无聊想刷存在感，就不发。'
              + '安静多久只是给你参考，不是判断条件——别因为"很久没说话"就硬发，也别因为"刚聊完"就不敢发。'
              + '人聊天本来就会聊着聊着又想起一句，接着发过去；这种也算你想找他说，不用等冷场。'
              + '只回一行 JSON：{"send":true/false,"reason":"很短的理由"}。';
            const _silenceMin = lastMasterInboundAt ? Math.round((Date.now() - lastMasterInboundAt) / 60000) : null;
            const user = '现在：' + now.toLocaleString('zh-CN', { hour12: false })
              + '\n主人上次说话：' + (_silenceMin === null ? '今天还没说过' : (_silenceMin <= 0 ? '就在刚刚' : _silenceMin + ' 分钟前'))
              + '\n上次你主动：' + (last ? new Date(last).toLocaleString('zh-CN', { hour12: false }) : '从没发过')
              + '\n今天已主动：' + sentToday + ' 次'
              + '\n你记得的最近情况：\n' + (recent || '（没有额外记忆）');
            let verdict = null;
            try {
              const raw = String(await careLlm.complete({ system: sys, turns: [{ role: 'user', content: user }] }) || '').trim();
              const jm = raw.match(/\{[\s\S]*\}/);
              if (jm) {
                const obj = JSON.parse(jm[0]);
                verdict = { send: obj.send === true, reason: String(obj.reason || '').slice(0, 80) };
              } else {
                verdict = { send: !/(不发|不用|别发|不合适|否)/.test(raw), reason: raw.slice(0, 80) };
              }
            } catch (e) {
              verdict = { send: false, reason: 'model_error:' + String(e && e.message).slice(0, 60) };
            }
            careDecision = { at: Date.now(), due: Boolean(verdict && verdict.send), reason: verdict ? verdict.reason : '' };
            log({ kind: 'care-decision', due: careDecision.due, reason: careDecision.reason, last, sentToday, gapMinutes: out.gapMinutes });
          }
          if (!careDecision.due) {
            out = { ...out, due: false, reason: 'model_skip', modelReason: careDecision.reason };
          } else {
            out = { ...out, reason: 'model_ok', modelReason: careDecision.reason };
          }
        }
        return sendJson(res, 200, { ok: true, ...out });
      } catch (e) {
        return sendJson(res, 200, { ok: false, due: false, error: String(e && e.message) });
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/care') {
      
      try {
        let text = '';
        if (careLlm && !careLlm.isMock) {
          // Single pipeline: proactive text must come from the main session,
          // otherwise it is sent but absent from session history and memory.
          const sid = (() => { try { return String(readRuntime({ runtimeFile: cfg.runtimeFile }).guiSessionId || ''); } catch { return ''; } })();
          const direct = '（系统提示，不是主人发的消息）现在没人说话。你自己想主动给主人发一条微信，就一句，8~20 字。'
            + '不许编他说过的事、提过的东西；不许写「在干啥」「累不累」这种空话；只输出这句话本身，不要引号。';
          if (sid) {
            try {
              const r = await runGuiInput(direct, sid);
              text = care.cleanCareText(r && r.text);
            } catch (e) {
              log({ kind: 'care-main-fail', error: String(e && e.message).slice(0, 120) });
            }
          }
        }
        careDecision = { at: 0, due: false, reason: '' };
        if (!text) {
          careCooldown.markFailure();
          log({ kind: 'care-main-skip', reason: 'main session produced no text' });
          return sendJson(res, 200, { ok: true, due: false, reason: 'main_skip' });
        }
        careCooldown.clear();
        return sendJson(res, 200, { ok: true, text });
      } catch (e) {
        careCooldown.markFailure();
        return sendJson(res, 200, { ok: true, text: care.pickTemplate(), fallback: true });
      }
    }
    if (url.pathname === '/api/stickers/status' && req.method === 'GET') {
      if (!stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      try { return sendJson(res, 200, stickerService.status()); }
      catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message) }); }
    }
    if (url.pathname === '/api/stickers/pending' && req.method === 'GET') {
      if (!stickerService) return sendJson(res, 200, { ok: true, items: [] });
      try { return sendJson(res, 200, { ok: true, items: stickerService.pending() }); }
      catch { return sendJson(res, 200, { ok: true, items: [] }); }
    }
    if (url.pathname === '/api/stickers/claim' && req.method === 'POST') {
      const body = await readJson();
      if (!stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      try { return sendJson(res, 200, { ok: true, item: stickerService.claim(body.id) }); }
      catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message) }); }
    }
    if (url.pathname === '/api/stickers/ack' && req.method === 'POST') {
      const body = await readJson();
      if (!stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      try { return sendJson(res, 200, { ok: true, item: stickerService.ack(body.id, body.status, body.error) }); }
      catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message) }); }
    }
    if (url.pathname === '/api/health' && req.method === 'GET') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      return sendJson(res, 200, {
        ok: true, pid: process.pid, uptimeSec: Math.round(process.uptime()),
        memoryUrl: cfg.memoryUrl || '', at: Date.now(),
      });
    }
    if (url.pathname === '/api/media/remember' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      const scope = String(body.scope || '');
      const file = lastMediaByScope.get(scope) || [...lastMediaByScope.entries()].find(([k]) => k.endsWith(':' + scope.split(':').pop()))?.[1];
      if (!file || !fs.existsSync(file)) return sendJson(res, 400, { ok: false, error: 'no current image' });
      try {
        const d = await memoryFetch('/media/remember', { path: file, scope, reason: String(body.reason || '') });
        return sendJson(res, 200, { ok: true, id: d.id, path: d.path });
      } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }
    if (url.pathname === '/api/media/download' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      const scope = String(body.scope || '');
      const file = lastMediaByScope.get(scope) || [...lastMediaByScope.entries()].find(([k]) => k.endsWith(':' + scope.split(':').pop()))?.[1];
      if (!file || !fs.existsSync(file)) return sendJson(res, 400, { ok: false, error: 'no current image' });
      try {
        const dest = saveOriginalImage(file, { dataDir: cfg.dataDir });
        return sendJson(res, 200, { ok: true, path: dest });
      } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }
    if (url.pathname === '/api/qq/quote' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      let m = String(body.scope || '').match(/^qq:([gu]):(.+)$/);
      if (!m && String(body.scope || '') === 'gui:whale' && lastQqPrivateChatId) m = ['', 'u', lastQqPrivateChatId];
      if (!m) return sendJson(res, 400, { ok: false, error: 'quote needs a QQ transport chat' });
      const chatType = m[1] === 'g' ? 'group' : 'private';
      const chatId = m[2];
      const scope = String(body.scope || '');
      const target = String(body.target || '').trim();
      const ref = String(body.ref || '').trim();
      const refHit = ref ? resolveQuoteRef(scope, ref) : null;
      const rows = groupHistory.load(chatId, 80) || [];
      log({ kind: 'qq-quote-request', scope, chatType, ref, target, refHit: Boolean(refHit), rows: rows.length });
      const msgId = String(body.msgId || '').trim();
      const hit = resolveQuoteHit({ refHit, msgId, target, rows });
      if (!hit) return sendJson(res, 404, {
        ok: false, error: 'quoted message not found',
        ref, target, refHit: Boolean(refHit),
        available: rows.slice(-5).map((x) => ({ ref: '', name: String(x.name || ''), text: String(x.text || '').slice(0, 40), msgId: String(x.msgId || '') })),
      });
      if (body.dryRun) return sendJson(res, 200, { ok: true, dryRun: true, replyTo: String(hit.msgId), target: String(hit.name || ''), refHit: Boolean(refHit) });
      const id = enqueue({ platform: 'qq', chatId, chatType, kind: 'text', text: String(body.text || ''), replyTo: String(hit.msgId) });
      return sendJson(res, 200, { ok: true, id, replyTo: String(hit.msgId), target: String(hit.name || '') });
    }
    if (url.pathname === '/api/qq/send-image' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      let m = String(body.scope || '').match(/^qq:([gu]):(.+)$/);
      if (!m && String(body.scope || '') === 'gui:whale' && lastQqPrivateChatId) m = ['', 'u', lastQqPrivateChatId];
      if (!m) return sendJson(res, 400, { ok: false, error: 'image needs a QQ transport chat' });
      try {
        const chatType = m[1] === 'g' ? 'group' : 'private';
        const file = await downloadImageForSend(String(body.url || ''), { mediaTempRoot });
        const id = enqueue({ platform: 'qq', chatId: m[2], chatType, kind: 'image', file, text: String(body.text || ''), replyTo: String(body.replyTo || ''), meta: { temporary: true } });
        return sendJson(res, 200, { ok: true, id, kind: 'image' });
      } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }
    if (url.pathname === '/api/media/send' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      let scope = String(body.scope || '');
      if (scope === 'gui:whale' && lastActiveChat) scope = lastActiveChat.platform + ':' + (lastActiveChat.chatType === 'group' ? 'g' : 'u') + ':' + lastActiveChat.chatId;
      const r = enqueueLocalMedia({ body: { ...body, scope }, enqueue, allowedRoot: process.env.WHALE_LOCAL_MEDIA_ROOT || 'D:/AI/out' });
      return sendJson(res, r.status, r.body);
    }
    if (url.pathname === '/api/qq/favorites/preview' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      if (!/^https?:$/.test(u.protocol)) return sendJson(res, 400, { ok: false, error: 'bad protocol' });
      const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) return sendJson(res, 400, { ok: false, error: 'preview HTTP ' + r.status });
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 10 * 1024 * 1024) return sendJson(res, 400, { ok: false, error: 'bad preview size' });
      const id = String(body.emojiId || crypto.createHash('sha1').update(buf).digest('hex')).replace(/[^a-f0-9]/gi, '') || crypto.randomBytes(8).toString('hex');
      const dir = path.join(cfg.dataDir, 'qq-favorites');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, id + '.jpg');
      fs.writeFileSync(file, buf);
      return sendJson(res, 200, { ok: true, path: file });
    }
    if (url.pathname === '/api/qq/favorites/list' && req.method === 'GET') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      try {
        const count = Math.max(1, Math.min(100, Number(url.searchParams.get('count')) || 48));
        return sendJson(res, 200, { ok: true, items: await snowlumaAction('fetch_custom_face_detail', { count }) });
      } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }
    if (url.pathname === '/api/qq/favorites/collect-current' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      const scope = String(body.scope || '');
      const direct = lastMediaByScope.get(scope);
      const tail = scope.split(':').pop();
      const fallback = direct || [...lastMediaByScope.entries()].find(([k]) => k.endsWith(':' + tail))?.[1];
      const file = fallback;
      log({ kind: 'favorite-collect', scope, keys: [...lastMediaByScope.keys()].slice(-8), found: Boolean(file) });
      if (!file || !fs.existsSync(file)) return sendJson(res, 400, { ok: false, error: 'no current qq image' });
      try {
        const emojiId = await snowlumaAction('add_custom_face', { file: 'file:///' + path.resolve(file).replace(/\\/g, '/') });
        return sendJson(res, 200, { ok: true, emojiId, path: file });
      } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }
    if (url.pathname === '/api/qq/favorites/send' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) return sendJson(res, 401, { ok: false, error: 'bad token' });
      const body = await readJson();
      const m = String(body.scope || '').match(/^qq:(g|u):(.+)$/);
      if (!m) return sendJson(res, 400, { ok: false, error: 'only qq scope' });
      try {
        await snowlumaAction('send_custom_face', {
          emoji_id: String(body.emojiId || ''), ...(m[1] === 'g' ? { group_id: Number(m[2]) } : { user_id: Number(m[2]) }),
        });
        return sendJson(res, 200, { ok: true });
      } catch (e) { return sendJson(res, 400, { ok: false, error: String(e && e.message || e) }); }
    }
    if (url.pathname === '/api/stickers/qq-send' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      const scope = String(body.scope || '');
      const m = scope.match(/^qq:(g|u):(.+)$/);
      if (!m) return sendJson(res, 400, { ok: false, error: 'only qq scope is supported' });
      if (!legacyStickers) return sendJson(res, 400, { ok: false, error: 'sticker library unavailable' });
      const emotion = legacyStickers.normalizeEmotion(body.emotion);
      if (!emotion) return sendJson(res, 400, { ok: false, error: 'invalid emotion' });
      const dir = legacyStickers.stickerDir(visionConfig, cfg.root);
      const candidates = legacyStickers.imagesFor(dir, emotion);
      const file = legacyStickers.choose(candidates);
      if (!file || !legacyStickers.regularFile(file, dir)) {
        return sendJson(res, 404, { ok: false, error: 'no sticker for ' + emotion });
      }
      const id = enqueue({
        platform: 'qq', chatId: m[2], chatType: m[1] === 'g' ? 'group' : 'private',
        kind: 'image', file, text: '',
      });
      return sendJson(res, 200, { ok: true, id });
    }
    if (url.pathname === '/api/stickers/enqueue' && req.method === 'POST') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      if (!stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      // GUI 主会话的 scope 是 gui:whale，没有微信 chatId；映射到主人私聊。
      let stickerChatId = String(body.chatId || '').trim();
      if (!stickerChatId || stickerChatId === 'gui:whale') {
        stickerChatId = String(masterWxid || (((visionConfig.wechat || {}).listen || {}).privates || [])[0] || '');
      }
      if (!stickerChatId) return sendJson(res, 400, { ok: false, error: 'no sticker target chat' });
      try {
        const job = stickerService.enqueue(body.emotion, stickerChatId);
        return sendJson(res, 200, { ok: true, job: { id: job.id, emotion: job.emotion } });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message) });
      }
    }
    if (url.pathname === '/api/stickers/image' && req.method === 'GET') {
      if (!legacyStickers || !stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      const emotion = legacyStickers.normalizeEmotion(url.searchParams.get('emotion'));
      const name = String(url.searchParams.get('name') || '');
      const dir = legacyStickers.stickerDir(visionConfig, cfg.root);
      const file = legacyStickers.resolveImage(dir, emotion, name);
      if (!file) return sendJson(res, 404, { ok: false, error: '找不到这张表情包' });
      const ext = String(file).slice(String(file).lastIndexOf('.')).toLowerCase();
      const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    if (url.pathname === '/api/stickers/delete' && req.method === 'POST') {
      if (!legacyStickers || !stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      const body = await readJson();
      try {
        stickerService.requireEnabled();
        const emotion = legacyStickers.normalizeEmotion(body.emotion);
        const name = String(body.name || '');
        const dir = legacyStickers.stickerDir(visionConfig, cfg.root);
        const file = legacyStickers.resolveImage(dir, emotion, name);
        if (!file) return sendJson(res, 404, { ok: false, error: '找不到这张表情包' });
        fs.unlinkSync(file);
        return sendJson(res, 200, { ok: true, emotions: stickerService.status().emotions });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message) });
      }
    }
    if (url.pathname === '/api/stickers/open-folder' && req.method === 'POST') {
      if (!legacyStickers) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      try {
        const dir = legacyStickers.stickerDir(visionConfig, cfg.root);
        legacyStickers.safeDirectory(dir);
        if (process.platform === 'win32') {
          spawn('explorer.exe', [dir], { shell: false, windowsHide: true, stdio: 'ignore' });
        }
        return sendJson(res, 200, { ok: true, dir });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message) });
      }
    }
    if (url.pathname === '/api/stickers/upload' && req.method === 'POST') {
      if (!legacyStickers || !stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      const body = await readJson();
      try {
        stickerService.requireEnabled();
        const uploaded = legacyStickers.upload(visionConfig, cfg.root, body.emotion, body.files);
        return sendJson(res, 200, { ok: true, uploaded });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message) });
      }
    }
    if (url.pathname === '/api/stickers/test' && req.method === 'POST') {
      if (!stickerService) return sendJson(res, 400, { ok: false, error: 'sticker service unavailable' });
      const body = await readJson();
      try {
        stickerService.requireEnabled();
        const queued = stickerService.enqueue(body.emotion || 'other', body.chat ?? (visionConfig.sticker && visionConfig.sticker.testChat) ?? '文件传输助手');
        return sendJson(res, 200, { ok: true, queued });
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: String(e && e.message) });
      }
    }
    if (url.pathname.startsWith('/api/stickers/')) {
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/vision') {
      const body = await readJson();
      if (!body.image) return sendJson(res, 400, { ok: false, error: 'vision unavailable' });
      try {
        const text = await vision.describe(visionConfig, {
          imageBase64: String(body.image || ''),
          mime: String(body.mime || 'image/jpeg'),
          prompt: String(body.prompt || ''),
        });
        return sendJson(res, 200, { ok: true, text: String(text || '') });
      } catch (e) {
        return sendJson(res, 200, { ok: false, error: String(e && e.message) });
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/share') {
      try {
        return sendJson(res, 200, await shareForChat(url.searchParams.get('chat') || ''));
      } catch (e) {
        return sendJson(res, 200, { ok: false, video: null, error: String(e && e.message) });
      }
    }

    if (url.pathname === '/api/gui/input') {
      const remote = String(req.socket.remoteAddress || '');
      const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'content-type, x-trace-id');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
      if (!loopback) return sendJson(res, 403, { ok: false, error: 'loopback only' });
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      if (cfg.guiBroker.guiInput !== true || cfg.guiBroker.enabled !== true) {
        return sendJson(res, 404, { ok: false, error: 'gui input disabled' });
      }
      const body = await readJson();
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { ok: false, error: 'text required' });
      const runtimeTarget = String(readRuntime({ runtimeFile: cfg.runtimeFile }).guiSessionId || '');
      const configuredTarget = String(cfg.guiBroker.sessionId || runtimeTarget || '');
      const requestedTarget = String(body.sessionId || body.targetSessionId || '').trim();
      if (!configuredTarget) return sendJson(res, 503, { ok: false, error: 'gui target not configured' });
      if (requestedTarget && requestedTarget !== configuredTarget) {
        return sendJson(res, 409, { ok: false, error: 'target session mismatch' });
      }
      const targetSessionId = configuredTarget;
      const asyncRequested = body.async === true || body.mode === 'async' || body.wait === false;
      const idempotencyKey = String(body.idempotencyKey || body.requestId || '').trim().slice(0, 128);
      const requestKey = idempotencyKey || (asyncRequested
        ? 'gui-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
        : '');
      if (requestKey) {
        if (guiInputInflight.has(requestKey)) {
          return sendJson(res, 409, { ok: false, error: 'duplicate request in flight', idempotencyKey: requestKey });
        }
        const cached = guiInputCache.get(requestKey);
        if (cached && Date.now() - cached.at < GUI_INPUT_TTL_MS) {
          return sendJson(res, 200, { ...cached.value, duplicate: true });
        }
        if (!asyncRequested) guiInputInflight.add(requestKey);
      }

      if (asyncRequested) {
        guiInputJobs.set(requestKey, { at: Date.now(), status: 'queued', requestId: requestKey, targetSessionId, text });
        startGuiInputJob(requestKey, targetSessionId, text);
        return sendJson(res, 202, { ok: true, accepted: true, requestId: requestKey, targetSessionId });
      }

      try {
        const value = await runGuiInput(text, targetSessionId);
        value.idempotencyKey = requestKey || undefined;
        rememberGuiInput(requestKey, value);
        log({ kind: 'gui-input', targetSessionId, traceId: value.traceId, turn: value.turn, seq: value.seq, idempotencyKey: requestKey || undefined });
        return sendJson(res, 200, value);
      } catch (e) {
        return sendJson(res, 503, { ok: false, error: String(e && e.message), idempotencyKey: requestKey || undefined });
      } finally {
        if (requestKey) guiInputInflight.delete(requestKey);
      }
    }

    if (url.pathname === '/api/gui/input/status') {
      const remote = String(req.socket.remoteAddress || '');
      const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      if (!loopback) return sendJson(res, 403, { ok: false, error: 'loopback only' });
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET only' });
      const key = String(url.searchParams.get('requestId') || url.searchParams.get('idempotencyKey') || '').trim();
      if (!key) return sendJson(res, 400, { ok: false, error: 'requestId required' });
      const job = guiInputJobs.get(key);
      const cached = guiInputCache.get(key);
      if (!job && cached && Date.now() - cached.at < GUI_INPUT_TTL_MS) {
        return sendJson(res, 200, { ok: true, requestId: key, status: 'done', value: cached.value });
      }
      if (!job) return sendJson(res, 404, { ok: false, error: 'request not found', requestId: key });
      return sendJson(res, 200, { ok: true, ...job });
    }

    if (req.method === 'GET' && url.pathname === '/api/online') {
      return sendJson(res, 200, { ok: true, online: readOnline() });
    }
    if (req.method === 'POST' && url.pathname === '/api/online') {
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      const body = await readJson();
      writeOnline(body.online !== false);
      log({ kind: 'online-command', online: body.online !== false, via: 'api' });
      return sendJson(res, 200, { ok: true, online: readOnline() });
    }

    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/')) {
      return sendJson(res, 200, { ok: true, service: 'platform-adapter' });
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      let stickers = { enabled: false };
      try { stickers = stickerService ? stickerService.status() : stickers; } catch { /* disabled */ }
      let tasks = [];
      try { tasks = tasksStore.list(5).map((t) => ({ id: t.id, status: t.status, instruction: String(t.instruction).slice(0, 40) })); } catch { /* ignore */ }
      return sendJson(res, 200, {
        ok: true,
        service: 'platform-adapter',
        mode: readMode(cfg.modeFile),
        online: readOnline(),
        legacyEnabled: cfg.legacyEnabled !== false,
        uptimeSec: Math.round(process.uptime()),
        workspace: cfg.workspace,
        memoryUrl: cfg.memoryUrl,
        groupEnabled: Boolean(cfg.groupEnabled),
        stickers: { enabled: Boolean(stickers.enabled), dir: stickers.dir || '' },
        tasks,
      });
    }

    if (req.method === 'GET' && url.pathname === '/wechat/ping') {
      return sendJson(res, 200, pingPayload());
    }
    if (req.method === 'POST' && (url.pathname === '/webhook/wechat' || url.pathname === '/webhook/qq')) {
      const platform = url.pathname === '/webhook/qq' ? 'qq' : 'wechat';
      if (!checkToken({ headers: req.headers, url: req.url }, token)) {
        return sendJson(res, 401, { ok: false, error: 'bad token' });
      }
      let payload;
      try { payload = JSON.parse(await readBody(req, cfg.maxBodyBytes)); }
      catch { return sendJson(res, 400, { ok: false, error: 'bad json' }); }
      payload.platform = platform;
      payload._masterWxid = masterWxid;
      payload._qqOwner = qqOwner();
      if (!inboundAllowed(platform, payload)) {
        return sendJson(res, 200, { ok: true, ignored: true, reason: 'access' });
      }

      const msgId = String(payload.msg_id || payload.msgId || '');
      if (msgId && seen.has(msgId)) return sendJson(res, 200, { ok: true, duplicate: true });
      if (msgId) seen.add(msgId);

      const onlineCmd = platform === 'wechat' ? await handleOnlineControl(payload) : null;
      if (onlineCmd) return sendJson(res, 200, onlineCmd);
      try {
        const _cid = String(payload.chat_id || payload.chatId || payload.from || '');
        if (platform === 'wechat' && _cid && masterWxid && _cid === String(masterWxid)) lastMasterInboundAt = Date.now();
      } catch { /* ignore */ }
      touchOnline(platform);
      if (!readOnline(platform)) {
        if (msgId) seen.delete(msgId);
        return sendJson(res, 200, { ok: true, ignored: true, reason: 'offline' });
      }

      // wechatBatchMs=0 表示关闭旧合批（cycle settle 接管连发合并）。
      if (platform === 'wechat' && wechatBatchMs > 0 && canBatchWechat(payload)) {
        const batchChatId = String(payload.chat_id || payload.chatId || '');
        const batchSenderId = String(payload.sender_id || payload.senderId || payload.user_id || '');
        const batchKey = taskChatType(payload) === 'group' ? batchChatId + ':' + batchSenderId : batchChatId;
        const batch = await wechatBatcher.push(batchKey, payload);
        if (batch && batch.primary === false) {
          return sendJson(res, 200, { ok: true, merged: true });
        }
        if (batch && batch.primary) {
          payload = batch.payload;
          log({ kind: 'wechat-batch', chatId: payload.chat_id, count: batch.count, text: String(payload.text || '').slice(0, 120) });
        }
      }

      if (slangIngest) {
        try {
          slangIngest.observe({
            platform,
            chatId: String(payload.chat_id || payload.chatId || ''),
            chatType: taskChatType(payload),
            senderName: String(payload.senderName || payload.nickname || payload.sender_id || ''),
            text: String(payload.text || payload.content || ''),
            msgId,
            ts: Number(payload.ts) || Date.now(),
          });
        } catch { /* slang collection must not block chat */ }
      }

      if (platform === 'qq') {
        const miscCmd = await handleMiscCommand(payload);
        if (miscCmd) {
          log({ kind: 'admin-command', platform, command: 'help', bubbles: miscCmd.bubbles.length });
          return sendJson(res, 200, miscCmd);
        }
        const taskCmd = await handleTaskCommand(payload);
        if (taskCmd) {
          log({ kind: 'task-command', platform, text: String(payload.text || '').slice(0, 80), bubbles: taskCmd.bubbles });
          return sendJson(res, 200, taskCmd);
        }
      }

      if (platform === 'wechat') {
        collectSticker(payload).catch(() => {});

        const miscCmd = await handleMiscCommand(payload);
        if (miscCmd) {
          // fish-eval 的 case 正文和用户标签不写普通日志（spec §9.8）。
          // 先 trim：带前导空格的 "/eval" 同样会执行，不能绕过脱敏。
          const rawCommand = String(payload.text || payload.content || '');
          const isEvalCommand = (extractCommand(rawCommand) || {}).cmd === 'eval';
          log(isEvalCommand
            ? { kind: 'admin-command', command: 'eval', bubbles: miscCmd.bubbles.length }
            : { kind: 'admin-command', text: rawCommand.slice(0, 80), bubbles: miscCmd.bubbles });
          return sendJson(res, 200, miscCmd);
        }

        const taskCmd = await handleTaskCommand(payload);
        if (taskCmd) {
          log({ kind: 'task-command', text: String(payload.text || '').slice(0, 80), bubbles: taskCmd.bubbles });
          return sendJson(res, 200, taskCmd);
        }

        const reminderCmd = await handleReminderIntent(payload);
        if (reminderCmd) {
          log({ kind: 'reminder', text: String(payload.text || '').slice(0, 80), bubbles: reminderCmd.bubbles });
          return sendJson(res, 200, reminderCmd);
        }
      } else if (platform === 'qq' && /^\/help\b/i.test(String(payload.text || ''))) {
        const miscCmd = await handleMiscCommand(payload);
        if (miscCmd) {
          log({ kind: 'admin-command', platform, text: String(payload.text || '').slice(0, 80), bubbles: miscCmd.bubbles });
          return sendJson(res, 200, miscCmd);
        }
      }

      const cmdChatId = String(payload.chat_id || payload.chatId || '');
      if (platform === 'wechat' && cmdChatId && groupPolicy.isMuted(cmdChatId)) {
        return sendJson(res, 200, { ok: true, ignored: true, reason: 'muted' });
      }

      if (platform === 'wechat' || platform === 'qq') {
        try {
          const brokerOut = await handleGuiBroker(payload);
          if (brokerOut) return sendJson(res, 200, brokerOut);
        } catch (e) {
          log({ kind: 'gui-broker-fail', error: String(e && e.message).slice(0, 200) });
          // Release the idempotency reservation so a retry can be processed.
          if (msgId) seen.delete(msgId);
          // 群聊 judge 前已放行 cycle dedupe；失败时释放，bridge 重投才能重新判断。
          try { cycleDedupe.release(normalizeInboundEnvelope(payload, platform)); } catch { /* ignore */ }
          // GUI is the only chat backend. Never silently fall through to legacy/headless:
          // that would move a GUI chat into another scope and split memory.
          return sendJson(res, 503, { ok: false, error: 'gui broker unavailable; message not routed' });
        }
        return sendJson(res, 200, { ok: true, ignored: true, reason: 'not_routed' });
      }
    }
    if (cfg.legacyEnabled === false) {
      return sendJson(res, 404, { ok: false, error: 'not found (legacy disabled)' });
    }
    return proxyRaw(req, res, cfg.legacyBase);
  };
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      const storageFailure = error instanceof OutboxStorageError;
      log({ kind: 'adapter-request-failure', code: error.code, error: String(error.message || error).slice(0, 160) });
      if (res.headersSent) return res.destroy();
      return sendJson(res, storageFailure ? 503 : 500, { ok: false, error: storageFailure ? 'outbox unavailable' : 'internal error' });
    });
  });

  let instanceLock = null;
  if (process.argv.some((x) => x === '--profile')) {
    instanceLock = acquireSingleInstance(path.join(cfg.dataDir, 'adapter.pid'));
    if (!instanceLock.ok) {
      log({ kind: 'adapter-instance-conflict', holder: instanceLock.holder });
      throw new Error('adapter already running (pid ' + instanceLock.holder + ')');
    }
  }
  server.on('error', () => { if (instanceLock) instanceLock.release(); });
  const imageApproval = installImageApproval({ file: path.join(cfg.dataDir, 'image-requests.json'), token, enqueue, log, isMaster: (p) => String(p.platform || 'wechat').toLowerCase() === 'wechat' ? String(p.sender_id || p.senderId || '') === masterWxid : String(p.sender_id || p.senderId || '') === qqOwner() });
  server.listen(cfg.port, cfg.host); const resumeTimer = setTimeout(() => resumeGuiInputJobs(), 1500);
  if (resumeTimer.unref) resumeTimer.unref();
  const disposeAdapter = () => {
    // 进程/插件卸载：停掉后台 cycle 计时器和 session watcher，避免进程退出被挂住。
    adapterDisposed = true;
    try { cycleWiring.stop(); } catch { /* ignore */ }
    for (const sid of [...sessionWatchers.keys()]) stopSessionWatcher(sid);
    try { server.close(); } catch { /* ignore */ }
    if (instanceLock) instanceLock.release();
  };
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => disposeAdapter);
  } else if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => disposeAdapter());
  }
  return server;
}

export default { name, inject, apply };
