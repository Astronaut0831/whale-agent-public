'use strict';

/**
 * 通用回复策略（fish-slop voice compiler Task 2）。
 *
 * 这里只回答"这轮在做什么 → 回复该长什么样"：
 * 意图 → 长度 / 是否追问 / 如何收住 / 是否允许跳过。
 *
 * 边界（与 spec §5.1 一致）：
 * - 不含任何角色、关系、记忆、平台或工具实现；
 * - 不引用具体名字、persona 文件或外部检测器；
 * - 只产出纯字符串/结构，prompt 由上层 compiler 统一组装。
 *
 * 策略默认值是"该收住"的默认，不是硬截断；角色卡可以在 when/exception 里覆写。
 */

const INTENTS = Object.freeze(['farewell', 'share', 'request', 'fact', 'emotion', 'group']);

/** 策略版本，写入 compiler 的版本日志（spec §8.4）。 */
const POLICY_VERSION = '1';

/** spec §8.2：通用策略硬上限 1500 字符。 */
const POLICY_MAX_CHARS = 1500;

/** spec §14.4：示例按意图选 4–8 条。 */
const DEFAULT_EXAMPLES_MAX = 8;

const POLICY_BY_INTENT = Object.freeze({
  farewell: Object.freeze({
    length: '一句或一个气泡',
    ask: '不追问',
    stop: '确认完就停',
    allowSkip: false,
  }),
  share: Object.freeze({
    length: '接住一个实际细节，说一句反应，最多 2 个气泡',
    ask: '不自动提问',
    stop: '不点评、不排名、不出方案',
    allowSkip: false,
  }),
  request: Object.freeze({
    length: '先给结果，再按需要展开',
    ask: '最多问一个真正缺失的关键信息',
    stop: '结果给完就收，不加未请求的展开',
    allowSkip: false,
  }),
  fact: Object.freeze({
    length: '沿用用户口径，直接回应事实本身',
    ask: '不追问',
    stop: '不替用户补立场，不编未见的动作、动机、经历、成品效果',
    allowSkip: false,
  }),
  emotion: Object.freeze({
    length: '先短接情绪，用户要求再展开',
    ask: '不强行追问',
    stop: '不强制安慰、不强行给方案',
    allowSkip: false,
  }),
  group: Object.freeze({
    length: '默认短，可以只回「？」',
    ask: '不追问',
    stop: '可以短接、跑题，不被每句钓住',
    allowSkip: true,
  }),
});

const INTENT_PROMPT_LABELS = Object.freeze({
  farewell: '道别/告知/确认/交回话头',
  share: '分享/闲聊/玩梗',
  request: '明确请求/评价/比较/协作',
  fact: '事实/推测/纠正',
  emotion: '情绪倾诉',
  group: '群聊玩笑/调侃',
});

// spec §6.2 硬性禁止。
const HARD_BANS = Object.freeze([
  '打分/记分/签收/认领/排名式开场',
  '“不是……而是……”“说到底”“真正重要的是”式抬价',
  '未请求的总结、小标题、结尾升华；不列 1234、不总结「总之/综上」、不写小标题',
  '自报字数、展示解题过程',
  '重复用户的问题再回答',
  '“你是不是想……”替用户安立场再反驳',
  '用问句讨同意',
  '复述“刚才那段/前面的内容/上下文”',
  '把普通聊天写成承诺、对峙、誓言',
]);

// spec §6.5 去 AI 味 ≠ 去温度。只写行为约束，不要求模型自评。
const WARMTH_RULES = Object.freeze([
  '不为了显得自然故意短，不为了显得像人故意冷',
  '不为了反总结每句都回「？」；但也不要故意病句、错字',
  '不为了不助手化而拒绝正常回应',
  '仍然要回应对方实际说的内容，保住语气和关系感',
]);

/**
 * 返回某类意图的回复策略。
 *
 * 未知意图直接抛错，不静默退回默认策略：静默默认会让 compiler 把错误的长度/
 * 追问规则注入 prompt，且难以在日志里发现。
 *
 * @param {string} intent 六类意图之一
 * @returns {{length: string, ask: string, stop: string, allowSkip: boolean}}
 */
function policyFor(intent) {
  if (!INTENTS.includes(intent)) {
    throw new RangeError(
      `reply policy: unknown intent: ${JSON.stringify(intent)}; expected one of ${INTENTS.join(', ')}`,
    );
  }
  return { ...POLICY_BY_INTENT[intent] };
}

/**
 * 生成通用回复策略的 prompt 片段（spec §6.1/6.2/6.3/6.5）。
 *
 * 意图行由 POLICY_BY_INTENT 生成，避免策略表和 prompt 文案两处漂移。
 *
 * @returns {string}
 */
function renderReplyPolicy() {
  const intentRules = INTENTS.map((intent) => {
    const rule = POLICY_BY_INTENT[intent];
    const skip = rule.allowSkip ? '；允许 [SKIP]' : '';
    return `- ${INTENT_PROMPT_LABELS[intent]}：${rule.length}；${rule.ask}；${rule.stop}${skip}`;
  });

  return [
    '【通用回复策略】',
    '先判断这轮在做什么，再决定回复形态；长短是默认值，不是硬截断。',
    ...intentRules,
    '',
    '不要：',
    ...HARD_BANS.map((line) => `- ${line}`),
    '',
    '这些规则不是让你更短、更冷或更像模板：',
    ...WARMTH_RULES.map((line) => `- ${line}`),
  ].join('\n');
}

function normalizeExamplesMax(max) {
  if (max === undefined) return DEFAULT_EXAMPLES_MAX;
  if (!Number.isInteger(max) || max < 0) {
    throw new TypeError(
      `selectExamples: max must be a non-negative integer (got ${JSON.stringify(max)})`,
    );
  }
  return max;
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * 只保留与当前意图匹配的条目；跨意图示例不得混入（spec §6.4）。
 * 这里只读，不排序原数组。
 */
function filterByIntent(list, intent) {
  return list.filter(
    (item) => item !== null && typeof item === 'object' && item.intent === intent,
  );
}

/**
 * 在正例/反例之间分配 max 个槽位。
 *
 * 两侧都存在时先各取一半（正例取 ceil），一侧不足时把剩余额度让给另一侧，
 * 避免某一天角色卡只有正例时浪费一半预算。
 */
function allocateExampleSlots(positiveCount, negativeCount, max) {
  if (max <= 0) return [0, 0];
  if (positiveCount === 0) return [0, Math.min(negativeCount, max)];
  if (negativeCount === 0) return [Math.min(positiveCount, max), 0];

  let positive = Math.min(positiveCount, Math.ceil(max / 2));
  let negative = Math.min(negativeCount, max - positive);
  let remaining = max - positive - negative;

  if (remaining > 0) {
    const extraPositive = Math.min(positiveCount - positive, Math.ceil(remaining / 2));
    positive += extraPositive;
    remaining -= extraPositive;
  }
  if (remaining > 0) {
    const extraNegative = Math.min(negativeCount - negative, remaining);
    negative += extraNegative;
    remaining -= extraNegative;
  }
  if (remaining > 0) {
    positive += Math.min(positiveCount - positive, remaining);
  }

  return [positive, negative];
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value !== null && typeof value === 'object') {
    const clone = {};
    for (const key of Object.keys(value)) clone[key] = cloneValue(value[key]);
    return clone;
  }
  return value;
}

/**
 * 按当前意图挑选示例/反例（spec §6.4）。
 *
 * 规则（spec §6.4：只选与当前意图相关的少量示例）：
 * - examples / counterexamples 只保留 intent 相同的条目，其它意图直接忽略；
 * - 返回总数（正例 + 反例）不超过 max，两侧对半分配，一侧不足时让出额度；
 * - 返回深拷贝；不修改 role。
 *
 * 未知意图抛错。role 缺字段或数组格式不对时按空列表处理（角色卡由 Task 1 校验，
 * 这里不重复做 schema 校验）。
 *
 * @param {object|null|undefined} role 已校验的角色卡（或同形状对象）
 * @param {string} intent 六类意图之一
 * @param {number} [max=8] 返回条目总数上限
 * @returns {{examples: object[], counterexamples: object[]}}
 */
function selectExamples(role, intent, max = DEFAULT_EXAMPLES_MAX) {
  if (!INTENTS.includes(intent)) {
    throw new RangeError(
      `selectExamples: unknown intent: ${JSON.stringify(intent)}; expected one of ${INTENTS.join(', ')}`,
    );
  }
  const limit = normalizeExamplesMax(max);

  const examples = filterByIntent(asList(role && role.examples), intent);
  const counterexamples = filterByIntent(asList(role && role.counterexamples), intent);
  const [exampleCount, counterexampleCount] = allocateExampleSlots(
    examples.length,
    counterexamples.length,
    limit,
  );

  return {
    examples: examples.slice(0, exampleCount).map(cloneValue),
    counterexamples: counterexamples.slice(0, counterexampleCount).map(cloneValue),
  };
}

module.exports = {
  INTENTS,
  POLICY_VERSION,
  POLICY_MAX_CHARS,
  policyFor,
  renderReplyPolicy,
  selectExamples,
};
