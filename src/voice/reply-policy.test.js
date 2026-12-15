'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  INTENTS,
  POLICY_VERSION,
  POLICY_MAX_CHARS,
  policyFor,
  renderReplyPolicy,
  selectExamples,
} = require('../reply-policy.js');
const { loadRoleCard } = require('./role-card.js');

const FIXTURE_CARD = path.join(__dirname, 'fixtures', 'valid-role-card.json');

// 策略是契约，不是文案：这里逐字锁定六类意图的返回值，任何漂移都必须是有意修改。
const EXPECTED_POLICY = {
  farewell: {
    length: '一句或一个气泡',
    ask: '不追问',
    stop: '确认完就停',
    allowSkip: false,
  },
  share: {
    length: '接住一个实际细节，说一句反应，最多 2 个气泡',
    ask: '不自动提问',
    stop: '不点评、不排名、不出方案',
    allowSkip: false,
  },
  request: {
    length: '先给结果，再按需要展开',
    ask: '最多问一个真正缺失的关键信息',
    stop: '结果给完就收，不加未请求的展开',
    allowSkip: false,
  },
  fact: {
    length: '沿用用户口径，直接回应事实本身',
    ask: '不追问',
    stop: '不替用户补立场，不编未见的动作、动机、经历、成品效果',
    allowSkip: false,
  },
  emotion: {
    length: '先短接情绪，用户要求再展开',
    ask: '不强行追问',
    stop: '不强制安慰、不强行给方案',
    allowSkip: false,
  },
  group: {
    length: '默认短，可以只回「？」',
    ask: '不追问',
    stop: '可以短接、跑题，不被每句钓住',
    allowSkip: true,
  },
};

function makeExample(intent, tag) {
  return {
    intent,
    user: `user-${tag}`,
    reply: `reply-${tag}`,
    why: `why-${tag}`,
  };
}

function makeRole() {
  return {
    examples: [
      makeExample('share', 's1'),
      makeExample('request', 'r1'),
      makeExample('share', 's2'),
      makeExample('emotion', 'e1'),
    ],
    counterexamples: [
      makeExample('group', 'g1'),
      makeExample('share', 'cs1'),
      makeExample('farewell', 'f1'),
      makeExample('share', 'cs2'),
    ],
  };
}

test('module exports the Task 2 interface', () => {
  assert.ok(Array.isArray(INTENTS));
  assert.deepEqual(INTENTS, ['farewell', 'share', 'request', 'fact', 'emotion', 'group']);
  assert.equal(Object.isFrozen(INTENTS), true);
  assert.equal(typeof POLICY_VERSION, 'string');
  assert.match(POLICY_VERSION, /^\d+$/);
  assert.equal(POLICY_MAX_CHARS, 1500);
  assert.equal(typeof policyFor, 'function');
  assert.equal(typeof renderReplyPolicy, 'function');
  assert.equal(typeof selectExamples, 'function');
});

test('policyFor matches the exact spec contract for every intent', () => {
  for (const intent of INTENTS) {
    assert.deepEqual(policyFor(intent), EXPECTED_POLICY[intent], `intent=${intent}`);
  }
});

test('policyFor returns a fresh object every call', () => {
  const first = policyFor('group');
  first.allowSkip = false;
  first.length = 'mutated';
  const second = policyFor('group');
  assert.equal(second.allowSkip, true);
  assert.equal(second.length, EXPECTED_POLICY.group.length);
  assert.notEqual(first, second);
});

test('policyFor rejects unknown intents instead of defaulting', () => {
  for (const bad of ['unknown', 'FAREWELL', '', null, undefined, 1]) {
    assert.throws(() => policyFor(bad), {
      name: 'RangeError',
      message: /unknown intent/,
    }, `expected throw for ${JSON.stringify(bad)}`);
  }
  // 错误信息必须列出合法意图，便于上游定位。
  assert.throws(() => policyFor('nope'), /farewell.*share.*request.*fact.*emotion.*group/);
});

test('renderReplyPolicy includes every intent rule', () => {
  const render = renderReplyPolicy();
  for (const intent of INTENTS) {
    const rule = EXPECTED_POLICY[intent];
    assert.ok(render.includes(rule.length), `render missing length for ${intent}`);
    assert.ok(render.includes(rule.ask), `render missing ask for ${intent}`);
    assert.ok(render.includes(rule.stop), `render missing stop for ${intent}`);
  }
  // §6.3 群聊必须允许 [SKIP]。
  assert.ok(render.includes('允许 [SKIP]'));
  // §6.1 的意图措辞必须出现在标签里。
  assert.ok(render.includes('交回话头'));
  assert.ok(render.includes('协作'));
});

test('renderReplyPolicy contains the hard bans', () => {
  const render = renderReplyPolicy();
  const hardBans = [
    '打分/记分/签收/认领/排名式开场',
    '“不是……而是……”',
    '说到底',
    '真正重要的是',
    '未请求的总结',
    '结尾升华',
    '不列 1234',
    '不总结「总之/综上」',
    '不写小标题',
    '自报字数',
    '展示解题过程',
    '重复用户的问题再回答',
    '“你是不是想……”',
    '用问句讨同意',
    '复述“刚才那段/前面的内容/上下文”',
    '承诺、对峙、誓言',
  ];
  for (const ban of hardBans) {
    assert.ok(render.includes(ban), `render missing hard ban: ${ban}`);
  }
  // 旧 persona 的明确映射，必须作为一个连续短语存在。
  assert.ok(render.includes('不列 1234、不总结「总之/综上」、不写小标题'));
});

test('renderReplyPolicy keeps the warmth warnings (§6.5)', () => {
  const render = renderReplyPolicy();
  const warmthRules = [
    '故意短',
    '故意冷',
    '每句都回「？」',
    '病句',
    '拒绝正常回应',
    '实际说的内容',
    '语气和关系感',
  ];
  for (const rule of warmthRules) {
    assert.ok(render.includes(rule), `render missing warmth rule: ${rule}`);
  }
});

test('renderReplyPolicy fits the policy budget and is deterministic', () => {
  const render = renderReplyPolicy();
  assert.ok(render.length > 300, 'policy section is suspiciously short');
  assert.ok(render.length <= POLICY_MAX_CHARS, `policy is ${render.length} chars (max ${POLICY_MAX_CHARS})`);
  assert.equal(renderReplyPolicy(), render);
});

test('renderReplyPolicy leaks no persona, names or detector markers', () => {
  const render = renderReplyPolicy();
  const forbidden = [
    '鲸鲸',
    '主人',
    'persona',
    'Persona',
    'whale',
    'Whale',
    'wxid',
    'Astronaut',
    'Pangram',
    '自评',
    'AI 味',
    'AI味',
  ];
  for (const marker of forbidden) {
    assert.equal(render.includes(marker), false, `render must not contain ${marker}`);
  }
});

test('selectExamples keeps only same-intent entries', () => {
  const picked = selectExamples(makeRole(), 'share');
  assert.deepEqual(picked.examples.map((item) => item.user), ['user-s1', 'user-s2']);
  assert.deepEqual(picked.counterexamples.map((item) => item.user), ['user-cs1', 'user-cs2']);
  assert.equal(picked.examples[0].intent, 'share');
  assert.equal(picked.counterexamples[0].intent, 'share');
  assert.ok(picked.examples.every((item) => item.intent === 'share'));
  assert.ok(picked.counterexamples.every((item) => item.intent === 'share'));
});

test('selectExamples caps the total at max and splits the budget', () => {
  const role = {
    examples: Array.from({ length: 12 }, (_, i) => makeExample('share', `p${i}`)),
    counterexamples: Array.from({ length: 12 }, (_, i) => makeExample('share', `n${i}`)),
  };
  const eight = selectExamples(role, 'share', 8);
  assert.equal(eight.examples.length, 4);
  assert.equal(eight.counterexamples.length, 4);
  assert.equal(eight.examples.length + eight.counterexamples.length, 8);

  const three = selectExamples(role, 'share', 3);
  assert.equal(three.examples.length, 2);
  assert.equal(three.counterexamples.length, 1);
  assert.equal(three.examples.length + three.counterexamples.length, 3);

  const zero = selectExamples(role, 'share', 0);
  assert.deepEqual(zero, { examples: [], counterexamples: [] });
});

test('selectExamples borrows unused slots from the other list', () => {
  const positivesOnly = {
    examples: Array.from({ length: 10 }, (_, i) => makeExample('share', `p${i}`)),
    counterexamples: [],
  };
  const pickedPositives = selectExamples(positivesOnly, 'share', 8);
  assert.equal(pickedPositives.examples.length, 8);
  assert.equal(pickedPositives.counterexamples.length, 0);

  const lopsided = {
    examples: [makeExample('share', 'p0'), makeExample('share', 'p1')],
    counterexamples: Array.from({ length: 10 }, (_, i) => makeExample('share', `n${i}`)),
  };
  const pickedLopsided = selectExamples(lopsided, 'share', 8);
  assert.equal(pickedLopsided.examples.length, 2);
  assert.equal(pickedLopsided.counterexamples.length, 6);
  assert.equal(pickedLopsided.examples.length + pickedLopsided.counterexamples.length, 8);
});

test('selectExamples never fills with cross-intent entries (asymmetric card)', () => {
  const role = {
    examples: Array.from({ length: 8 }, (_, i) => makeExample('share', `p${i}`)),
    counterexamples: Array.from({ length: 8 }, (_, i) => makeExample('request', `n${i}`)),
  };

  // 8 个 share 正例 + 8 个 request 反例，选 request 时只能用 request 反例。
  const eight = selectExamples(role, 'request', 8);
  assert.deepEqual(eight.examples, []);
  assert.equal(eight.counterexamples.length, 8);
  assert.ok(eight.counterexamples.every((item) => item.intent === 'request'));

  // max=1 时也必须选匹配的 request 反例，而不是跨意图正例。
  const one = selectExamples(role, 'request', 1);
  assert.deepEqual(one.examples, []);
  assert.equal(one.counterexamples.length, 1);
  assert.equal(one.counterexamples[0].intent, 'request');
  assert.equal(one.counterexamples[0].user, 'user-n0');

  const share = selectExamples(role, 'share', 8);
  assert.equal(share.examples.length, 8);
  assert.deepEqual(share.counterexamples, []);
});

test('selectExamples defaults to max=8 and ignores unmatched intents', () => {
  const role = {
    examples: Array.from({ length: 10 }, (_, i) => makeExample('share', `p${i}`)),
    counterexamples: Array.from({ length: 10 }, (_, i) => makeExample('share', `n${i}`)),
  };
  const picked = selectExamples(role, 'share');
  assert.equal(picked.examples.length + picked.counterexamples.length, 8);

  const small = selectExamples(makeRole(), 'share');
  assert.equal(small.examples.length, 2);
  assert.equal(small.counterexamples.length, 2);

  // 没有 request 反例时返回空，而不是拿别的意图填充。
  const partial = selectExamples(makeRole(), 'request');
  assert.equal(partial.examples.length, 1);
  assert.equal(partial.examples[0].intent, 'request');
  assert.deepEqual(partial.counterexamples, []);
});

test('selectExamples returns deep clones and never mutates the role', () => {
  const role = makeRole();
  const before = JSON.stringify(role);
  const picked = selectExamples(role, 'share', 8);

  assert.equal(JSON.stringify(role), before);
  assert.notEqual(picked.examples[0], role.examples[0]);
  assert.notEqual(picked.counterexamples[0], role.counterexamples[1]);

  picked.examples[0].user = 'mutated';
  picked.examples[0].why = 'mutated';
  picked.counterexamples[0].reply = 'mutated';

  assert.equal(role.examples[0].user, 'user-s1');
  assert.equal(role.examples[0].why, 'why-s1');
  assert.equal(role.counterexamples[1].reply, 'reply-cs1');
  assert.equal(JSON.stringify(role), before);
});

test('selectExamples tolerates missing or malformed role data', () => {
  for (const role of [null, undefined, {}, { examples: null, counterexamples: 'nope' }, 42]) {
    assert.deepEqual(selectExamples(role, 'farewell'), { examples: [], counterexamples: [] });
  }
});

test('selectExamples rejects unknown intents', () => {
  const role = makeRole();
  for (const bad of ['unknown', 'FAREWELL', '', null, undefined]) {
    assert.throws(() => selectExamples(role, bad), {
      name: 'RangeError',
      message: /unknown intent/,
    }, `expected throw for ${JSON.stringify(bad)}`);
  }
});

test('selectExamples rejects an invalid max', () => {
  const role = makeRole();
  for (const bad of [-1, 1.5, '8', Number.NaN, Infinity]) {
    assert.throws(() => selectExamples(role, 'share', bad), {
      name: 'TypeError',
      message: /max/,
    }, `expected throw for ${String(bad)}`);
  }
});

test('selectExamples works with a validated role card fixture', () => {
  const role = loadRoleCard(FIXTURE_CARD);
  const picked = selectExamples(role, 'share');
  assert.equal(picked.examples.length, 1);
  assert.equal(picked.counterexamples.length, 0);
  assert.deepEqual(picked.examples[0], role.examples[0]);
  assert.notEqual(picked.examples[0], role.examples[0]);
});
