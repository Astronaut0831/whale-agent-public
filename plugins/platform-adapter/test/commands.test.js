import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';
import { createFishEval } from '../lib/fish-eval.js';

function listen(server) {
  return new Promise((resolve) => server.once('listening', () => resolve(server.address().port)));
}

async function setup(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cmd-'));
  const cfgFile = path.join(dir, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({
    persona: { master: { wxids: ['wxid_master'] } },
    gateway: { wechat: { inboundToken: 't' } },
    wechat: { listen: { enabled: false, groups: [], privates: [] }, groupSettings: {} },
  }));
  fs.writeFileSync(path.join(dir, 'bot-online.json'), JSON.stringify({
    wechat: true, qq: true, at: Date.now(),
    atByPlatform: { wechat: Date.now(), qq: Date.now() },
  }));
  const server = apply({ agents: {}, systemPrompt: { section: () => {} }, effect: () => {} }, {
    host: '127.0.0.1', port: 0, token: 't',
    whaleConfigPath: cfgFile,
    modeFile: path.join(dir, 'mode.json'),
    sessionsFile: path.join(dir, 'sessions.json'),
    logFile: path.join(dir, 'adapter.log'),
    personaFile: path.join(dir, 'persona.md'),
    outboxFile: path.join(dir, 'outbox.json'),
    groupHistoryFile: path.join(dir, 'group-history.jsonl'),
    groupStateFile: path.join(dir, 'group-state.json'),
    dataDir: dir,
    runtimeFile: path.join(dir, 'runtime.json'),
    sessionKindsFile: path.join(dir, 'session-kinds.json'),
    seenFile: path.join(dir, 'inbound-seen.json'),
    memoryUrl: 'http://127.0.0.1:1',
    ...extra,
  });
  const port = await listen(server);
  return { dir, cfgFile, server, base: 'http://127.0.0.1:' + port };
}

async function cmd(base, body, pathname = '/webhook/wechat') {
  const r = await fetch(base + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bot-token': 't' },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}

function evalStore(dir) {
  return createFishEval({ dataDir: path.join(dir, 'fish-eval') });
}

function seedEval(dir, cases) {
  const store = evalStore(dir);
  for (const item of cases) {
    store.addCase({
      intent: 'share',
      context: '',
      input: '今天有点累',
      response: '那先歇会儿。',
      source: 'live',
      ...item,
    });
  }
  return store;
}

async function evalCmd(base, text, patch = {}) {
  return cmd(base, {
    chat_id: 'wxid_master',
    chat_type: 'private',
    msg_id: 'eval-' + Math.random().toString(36).slice(2),
    sender_id: 'wxid_master',
    text,
    ...patch,
  });
}

const ratingsFile = (dir) => path.join(dir, 'fish-eval', 'ratings.jsonl');
const adapterLogFile = (dir) => path.join(dir, 'adapter.log');

test('/help 在群聊带 wxid 前缀时仍可识别', async () => {
  const { dir, server, base } = await setup();
  try {
    const r = await evalCmd(base, '', {
      chat_id: '123456@chatroom',
      chat_type: 'group',
      sender_id: 'wxid_master',
      text: 'wxid_master:\n@哦鲸鲸 /help',
    });
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles.join('\n'), /\/help/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/listen 主人可在私聊管理白名单', async () => {
  const { dir, server, base } = await setup();
  try {
    const add = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c1',
      sender_id: 'wxid_master', text: '/listen add 123456@chatroom',
    });
    assert.equal(add.status, 200);
    assert.match(add.data.bubbles.join('\n'), /123456@chatroom/);
    const list = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c2',
      sender_id: 'wxid_master', text: '/listen list',
    });
    assert.match(list.data.bubbles.join('\n'), /123456@chatroom/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/rate 记录引用反馈，/style status 可读', async () => {
  const { dir, server, base } = await setup();
  try {
    const rate = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'r1',
      sender_id: 'wxid_master', text: '/rate 5 这句自然\n（引用了你之前说的话：在呢）',
    });
    assert.equal(rate.status, 200);
    assert.match(rate.data.bubbles.join('\n'), /记下了：5/);
    const noReason = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'r1b',
      sender_id: 'wxid_master', text: '/rate 4\n（引用了你之前说的话：行）',
    });
    assert.match(noReason.data.bubbles.join('\n'), /记下了：4/);
    const glued = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'r1c',
      sender_id: 'wxid_master', text: '/rate 3（引用了你之前说的话：好）',
    });
    assert.match(glued.data.bubbles.join('\n'), /记下了：3/);
    const st = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 's1',
      sender_id: 'wxid_master', text: '/style status',
    });
    assert.match(st.data.bubbles.join('\n'), /反馈 3/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/corpus add/bad 支持前缀和后缀语序', async () => {
  const { dir, server, base } = await setup();
  try {
    const a = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c1',
      sender_id: 'wxid_master', text: '/corpus bad 这点我认',
    });
    assert.match(a.data.bubbles.join('\n'), /语料已收/);
    const b = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c2',
      sender_id: 'wxid_master', text: '/corpus 这句不错 add',
    });
    assert.match(b.data.bubbles.join('\n'), /语料已收/);
    const st = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c3',
      sender_id: 'wxid_master', text: '/style status',
    });
    assert.match(st.data.bubbles.join('\n'), /语料 2/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/corpus on 写入 groupSettings', async () => {
  const { dir, cfgFile, server, base } = await setup();
  try {
    const r = await cmd(base, {
      chat_id: 'g1@chatroom', chat_type: 'group', msg_id: 'c2',
      sender_id: 'wxid_master', text: '/corpus on',
    });
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles[0], /开了/);
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    assert.equal(cfg.wechat.groupSettings['g1@chatroom'].collect, true);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/proactive on 写入群话题开关', async () => {
  const { dir, cfgFile, server, base } = await setup();
  try {
    const r = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c3',
      sender_id: 'wxid_master', text: '/proactive on',
    });
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles[0], /开了/);
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    assert.equal(cfg.proactive.group.enabled, true);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/remind 空列表', async () => {
  const { dir, server, base } = await setup();
  try {
    const r = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c4',
      sender_id: 'wxid_master', text: '/remind',
    });
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles[0], /没有待提醒/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/behavior 和 /pref list 可用', async () => {
  const { dir, server, base } = await setup();
  try {
    const b = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c6',
      sender_id: 'wxid_master', text: '/behavior',
    });
    assert.match(b.data.bubbles[0], /行为参数/);
    const p = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c7',
      sender_id: 'wxid_master', text: '/pref list',
    });
    assert.match(p.data.bubbles[0], /还没有规矩|规矩/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/set bubbles 写入 config，/digest 可用，/ls 已移除', async () => {
  const { dir, cfgFile, server, base } = await setup();
  try {
    const s = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c8',
      sender_id: 'wxid_master', text: '/set bubbles 3',
    });
    assert.match(s.data.bubbles[0], /已设置/);
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    assert.equal(cfg.chat.maxBubbles, 3);

    const d = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c9',
      sender_id: 'wxid_master', text: '/digest',
    });
    assert.match(d.data.bubbles[0], /摘要/);

    const l = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c10',
      sender_id: 'wxid_master', text: '/ls',
    });
    assert.match(l.data.bubbles[0], /已移除/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/sendfile 与 /run 已移除', async () => {
  const { dir, server, base } = await setup();
  try {
    const f = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c11',
      sender_id: 'wxid_master', text: '/sendfile note.txt',
    });
    assert.match(f.data.bubbles[0], /已移除/);

    const run = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c12',
      sender_id: 'wxid_master', text: '/run --yes ok.js',
    });
    assert.match(run.data.bubbles[0], /已移除/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/offline 和 /online 已迁移到控制台', async () => {
  const { dir, server, base } = await setup();
  try {
    const off = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c14',
      sender_id: 'wxid_master', text: '/offline',
    });
    assert.match(off.data.bubbles[0], /控制台/);

    const on = await cmd(base, {
      chat_id: 'wxid_master', chat_type: 'private', msg_id: 'c16',
      sender_id: 'wxid_master', text: '/online',
    });
    assert.match(on.data.bubbles[0], /控制台/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval 帮助列出评测命令（主人私聊）', async () => {
  const { dir, server, base } = await setup();
  try {
    const r = await evalCmd(base, '/help');
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles.join('\n'), /\/eval/);
    assert.match(r.data.bubbles.join('\n'), /评测/);

    // metadata 是 wechat-only；QQ 的 /help 不应把 /eval 广告成可用命令。
    const qq = await cmd(base, {
      chat_id: '123456', chat_type: 'private', msg_id: 'qq-help', sender_id: '123456', text: '/help',
    }, '/webhook/qq');
    assert.equal(qq.status, 200);
    assert.doesNotMatch(qq.data.bubbles.join('\n'), /\/eval/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval next 只发一条 case，且不暴露版本', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [{
      id: 'case-01',
      intent: 'share',
      context: '她说今天加班',
      input: '今天又要加班',
      response: '辛苦，早点回。',
    }]);
    const r = await evalCmd(base, '/eval next');
    assert.equal(r.status, 200);
    assert.equal(r.data.bubbles.length, 1);
    const text = r.data.bubbles.join('\n');
    assert.match(text, /【评测】/);
    assert.doesNotMatch(text, /case-01/);
    assert.match(text, /意图：share/);
    assert.match(text, /上下文：她说今天加班/);
    assert.match(text, /输入：今天又要加班/);
    assert.match(text, /鲸鲸：辛苦，早点回。/);
    assert.match(text, /\/eval 好|\/eval 差|\/eval 中/);
    assert.doesNotMatch(text, /promptVersion|role@|新版|旧版|A\/B/);
    // 只发送不等于已评测：发送失败/重发时 case 仍在队列里。
    assert.equal(store.listCases()[0].status, 'pending');
    assert.equal(fs.existsSync(ratingsFile(dir)), false);

    // 队列为空时给友好提示，不发送伪造 case。
    await evalCmd(base, '/eval skip case-01');
    const empty = await evalCmd(base, '/eval next');
    assert.match(empty.data.bubbles.join('\n'), /没有待评测|没有.*case/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval 无参数等同 next', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [{ id: 'case-01', input: '今天加班', response: '辛苦。' }]);
    const r = await evalCmd(base, '/eval');
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles.join('\n'), /【评测】/);
    assert.match(r.data.bubbles.join('\n'), /今天加班/);
    assert.equal(store.listCases()[0].status, 'pending');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval 好|差|中 评刚发的那一条，不要求 id/tag', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [
      { id: 'case-01', intent: 'share', input: '今天加班', response: '辛苦。' },
      { id: 'case-02', intent: 'request', input: '怎么弄', response: '先这样。' },
      { id: 'case-03', intent: 'emotion', input: '有点累', response: '抱抱。' },
    ]);

    const noActive = await evalCmd(base, '/eval 好');
    assert.match(noActive.data.bubbles.join('\n'), /先 \/eval next|还没有/);

    await evalCmd(base, '/eval next');
    const good = await evalCmd(base, '/eval 好');
    assert.match(good.data.bubbles.join('\n'), /已记录：好/);
    assert.equal(store.listCases().find((x) => x.id === 'case-01').status, 'rated');
    assert.equal(store.listCases().find((x) => x.id === 'case-01').rating.label, 'pass');

    await evalCmd(base, '/eval next');
    const bad = await evalCmd(base, '/eval 差 太客服了');
    assert.match(bad.data.bubbles.join('\n'), /已记录：差/);
    const badItem = store.listCases().find((x) => x.id === 'case-02');
    assert.equal(badItem.rating.label, 'fail');
    assert.equal(badItem.rating.reason, '太客服了');
    assert.equal(badItem.rating.blocking, false);
    assert.deepEqual(badItem.rating.aiTags, []);

    await evalCmd(base, '/eval next');
    const meh = await evalCmd(base, '/eval 中');
    assert.match(meh.data.bubbles.join('\n'), /已记录：中/);
    assert.equal(store.listCases().find((x) => x.id === 'case-03').rating.label, 'borderline');

    const stats = await evalCmd(base, '/eval stats');
    const st = stats.data.bubbles.join('\n');
    assert.match(st, /pass 1/);
    assert.match(st, /fail 1/);
    assert.match(st, /borderline 1/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval skip 不带 id 跳过刚发的那条', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [
      { id: 'case-01' },
      { id: 'case-02' },
    ]);
    await evalCmd(base, '/eval next');
    const skipped = await evalCmd(base, '/eval skip');
    assert.match(skipped.data.bubbles.join('\n'), /已跳过/);
    assert.equal(store.listCases().find((x) => x.id === 'case-01').status, 'skipped');
    const noActive = await evalCmd(base, '/eval skip');
    assert.match(noActive.data.bubbles.join('\n'), /先 \/eval next/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval 群聊或非主人被拒绝，且不发 case 不写标签', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [{ id: 'case-01' }]);

    const guest = await evalCmd(base, '/eval next', {
      chat_id: 'wxid_guest',
      sender_id: 'wxid_guest',
    });
    assert.equal(guest.status, 200);
    assert.match(guest.data.bubbles.join('\n'), /主人|私聊/);
    assert.doesNotMatch(guest.data.bubbles.join('\n'), /【评测/);

    const group = await evalCmd(base, '/eval next', {
      chat_id: 'g1@chatroom',
      chat_type: 'group',
    });
    assert.equal(group.status, 200);
    assert.match(group.data.bubbles.join('\n'), /私聊/);
    assert.doesNotMatch(group.data.bubbles.join('\n'), /【评测/);

    const groupGuest = await evalCmd(base, '/eval case-01 pass', {
      chat_id: 'g1@chatroom',
      chat_type: 'group',
      sender_id: 'wxid_guest',
    });
    assert.doesNotMatch(groupGuest.data.bubbles.join('\n'), /已记录/);

    assert.equal(store.listCases()[0].status, 'pending');
    assert.equal(fs.existsSync(ratingsFile(dir)), false);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval <id> 合法标签写入，重复评价取最新', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [{ id: 'case-01' }]);
    const r = await evalCmd(
      base,
      '/eval case-01 pass tags=structure:heavy,lexicon:light aiLike=light warmth=reduced blocking=true reason=结尾太爱总结了',
    );
    assert.equal(r.status, 200);
    assert.match(r.data.bubbles.join('\n'), /已记录 case-01/);

    let item = store.listCases()[0];
    assert.equal(item.status, 'rated');
    assert.equal(item.rating.label, 'pass');
    assert.deepEqual(item.rating.aiTags, [
      { tag: 'structure', severity: 'heavy' },
      { tag: 'lexicon', severity: 'light' },
    ]);
    assert.equal(item.rating.aiLike, 'light');
    assert.equal(item.rating.warmth, 'reduced');
    assert.equal(item.rating.blocking, true);
    assert.equal(item.rating.reason, '结尾太爱总结了');

    const again = await evalCmd(base, '/eval case-01 borderline reason=再 看看');
    assert.match(again.data.bubbles.join('\n'), /已记录 case-01/);
    const lines = fs.readFileSync(ratingsFile(dir), 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
    item = store.listCases()[0];
    assert.equal(item.rating.label, 'borderline');
    assert.equal(item.rating.reason, '再 看看');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval 非法 label/tag/severity/参数不落盘', async () => {
  const { dir, server, base } = await setup();
  try {
    seedEval(dir, [{ id: 'case-01' }]);
    const cases = [
      ['/eval case-01 maybe', /label/],
      ['/eval case-01 pass tags=lexicon:medium', /severity|light|heavy|不合法/],
      ['/eval case-01 pass tags=nope:light', /tag|不合法/],
      ['/eval case-01 pass tags=lexicon', /tag|格式|不合法/],
      ['/eval case-01 pass aiLike=some', /aiLike|只认/],
      ['/eval case-01 pass warmth=cold', /warmth|只认/],
      ['/eval case-01 pass blocking=yes', /blocking.*true|true.*false/],
      ['/eval case-99 pass', /找不到/],
      ['/eval case-01 pass foo=bar', /不认识|参数/],
    ];
    for (const [text, pattern] of cases) {
      const r = await evalCmd(base, text);
      assert.equal(r.status, 200, text);
      assert.match(r.data.bubbles.join('\n'), pattern, text);
    }
    assert.equal(fs.existsSync(ratingsFile(dir)), false);
    const store = evalStore(dir);
    assert.equal(store.listCases()[0].status, 'pending');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval stats 与 list 统计 label/tag/blocking/时间', async () => {
  const { dir, server, base } = await setup();
  try {
    seedEval(dir, [{ id: 'case-01' }, { id: 'case-02' }, { id: 'case-03' }]);
    await evalCmd(base, '/eval case-01 pass tags=rhythm:light');
    await evalCmd(base, '/eval case-01 fail tags=structure:heavy blocking=true');
    await evalCmd(base, '/eval case-02 pass tags=lexicon:light');
    await evalCmd(base, '/eval skip case-03');

    const st = await evalCmd(base, '/eval stats');
    const text = st.data.bubbles.join('\n');
    assert.match(text, /总数 3/);
    assert.match(text, /已评 2/);
    assert.match(text, /待评 0/);
    assert.match(text, /跳过 1/);
    assert.match(text, /pass 1/);
    assert.match(text, /fail 1/);
    assert.match(text, /borderline 0/);
    assert.match(text, /structure 1/);
    assert.match(text, /lexicon 1/);
    assert.match(text, /blocking：1/);
    assert.match(text, /最早 \d{4}-\d{2}-\d{2}/);
    assert.match(text, /最新 \d{4}-\d{2}-\d{2}/);

    const list = await evalCmd(base, '/eval list');
    const listText = list.data.bubbles.join('\n');
    assert.match(listText, /共 3/);
    assert.match(listText, /case-01 \[rated\]/);
    assert.match(listText, /case-02 \[rated\]/);
    assert.match(listText, /case-03 \[skipped\]/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval skip 跳过待评 case，未知 id 报错', async () => {
  const { dir, server, base } = await setup();
  try {
    seedEval(dir, [{ id: 'case-01' }, { id: 'case-02' }]);
    const skip = await evalCmd(base, '/eval skip case-01');
    assert.match(skip.data.bubbles.join('\n'), /已跳过/);

    const next = await evalCmd(base, '/eval next');
    assert.match(next.data.bubbles.join('\n'), /【评测】/);

    const unknown = await evalCmd(base, '/eval skip nope');
    assert.match(unknown.data.bubbles.join('\n'), /找不到 nope/);

    await evalCmd(base, '/eval case-02 pass');
    const rated = await evalCmd(base, '/eval skip case-02');
    assert.match(rated.data.bubbles.join('\n'), /已经评过|已评/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval purge 单条删除；purge --all 必须 confirm', async () => {
  const { dir, server, base } = await setup();
  try {
    const store = seedEval(dir, [{ id: 'case-01' }, { id: 'case-02' }]);
    await evalCmd(base, '/eval case-01 fail');
    await evalCmd(base, '/eval case-02 pass tags=lexicon:light');
    const one = await evalCmd(base, '/eval purge case-01');
    assert.match(one.data.bubbles.join('\n'), /已删除 case-01/);
    assert.deepEqual(store.listCases().map((item) => item.id), ['case-02']);
    const ratings = fs.readFileSync(ratingsFile(dir), 'utf8');
    assert.equal(ratings.includes('case-01'), false);
    assert.equal(ratings.includes('case-02'), true);
    const kept = store.listCases()[0];
    assert.equal(kept.status, 'rated');
    assert.equal(kept.rating.label, 'pass');
    const st = await evalCmd(base, '/eval stats');
    assert.match(st.data.bubbles.join('\n'), /已评 1/);
    assert.match(st.data.bubbles.join('\n'), /pass 1/);

    const noConfirm = await evalCmd(base, '/eval purge --all');
    assert.match(noConfirm.data.bubbles.join('\n'), /confirm/);
    assert.equal(store.listCases().length, 1);

    const confirmed = await evalCmd(base, '/eval purge --all confirm');
    assert.match(confirmed.data.bubbles.join('\n'), /已清空/);
    assert.equal(store.listCases().length, 0);

    const unknown = await evalCmd(base, '/eval purge nope');
    assert.match(unknown.data.bubbles.join('\n'), /找不到 nope/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval stats 取最新评价的标签，旧标签不再计入', async () => {
  const { dir, server, base } = await setup();
  try {
    seedEval(dir, [{ id: 'case-01' }]);
    await evalCmd(base, '/eval case-01 fail tags=lexicon:light');
    await evalCmd(base, '/eval case-01 pass tags=structure:heavy');
    const text = (await evalCmd(base, '/eval stats')).data.bubbles.join('\n');
    assert.match(text, /pass 1/);
    assert.match(text, /fail 0/);
    assert.match(text, /structure 1/);
    assert.doesNotMatch(text, /lexicon/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval stats 最早/最新按 createdAt 排序，不按插入顺序', async () => {
  const { dir, server, base } = await setup();
  try {
    const evalDir = path.join(dir, 'fish-eval');
    fs.mkdirSync(evalDir, { recursive: true });
    const rows = [
      {
        id: 'case-new', intent: 'share', context: '', input: 'new', response: 'new reply', source: 'live',
        createdAt: '2026-11-20T10:00:00.000Z',
      },
      {
        id: 'case-old', intent: 'share', context: '', input: 'old', response: 'old reply', source: 'live',
        createdAt: '2026-01-02T10:00:00.000Z',
      },
    ];
    fs.writeFileSync(path.join(evalDir, 'cases.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    const text = (await evalCmd(base, '/eval stats')).data.bubbles.join('\n');
    assert.match(text, /总数 2/);
    assert.match(text, /最早 2026-01-02/);
    assert.match(text, /最新 2026-11-20/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('/eval 日志不写 case 正文、气泡或原因（含前导空格绕过）', async () => {
  const { dir, server, base } = await setup();
  try {
    seedEval(dir, [{
      id: 'case-01',
      input: '今天有点累',
      response: '那先歇会儿。',
    }]);
    const next = await evalCmd(base, ' /eval next');
    assert.match(next.data.bubbles.join('\n'), /【评测】/);
    // 前导空格：命令仍会执行，日志脱敏不能靠未 trim 的原始文本。
    const rated = await evalCmd(base, ' /eval case-01 fail reason=秘密');
    assert.match(rated.data.bubbles.join('\n'), /已记录 case-01/);

    const raw = fs.readFileSync(adapterLogFile(dir), 'utf8');
    assert.match(raw, /"command":"eval"/);
    assert.doesNotMatch(raw, /今天有点累|那先歇会儿|秘密|【评测/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
