/**
 * Session follow-up watcher helpers.
 *
 * A single GUI prompt can produce more than one completed turn: tool calls
 * (especially subagents) are followed by an automatically triggered turn with
 * the child's result. doPrompt only waits for the first turn/end, so those
 * follow-up turns never reach the adapter outbox. These helpers deliberately
 * read session/page records, not turnOutline.response (S7.4).
 */

export function assistantText(event) {
  if (!event || event.type !== 'assistant/message') return '';
  const content = event.data && event.data.message && event.data.message.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && b.text)
    .map((b) => String(b.text))
    .join('\n')
    .trim();
}

export function isVisibleAssistantText(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (/^\[SKIP\]$/i.test(s)) return false;
  return true;
}

/**
 * 子任务 follow-up turn 是否仍属于当前 cycle。
 *
 * 只做“版本仍相等”这一条判断：cycle 的 version 每 admit 一条新消息 +1，
 * 因此 version 变了就说明用户已经补充了新内容，旧 follow-up 输出必须丢弃。
 * 没有有效 cycle（version=0）或参数缺失时一律不接受。
 */
export function canAcceptFollowup(cycleVersion, outputVersion) {
  const current = Number(cycleVersion);
  const output = Number(outputVersion);
  if (!Number.isFinite(current) || !Number.isFinite(output)) return false;
  if (current <= 0 || output <= 0) return false;
  return current === output;
}

/**
 * watcher 的 follow-up 是否属于 coordinator 里仍然有效的那个 cycle。
 * cycleId 防止 cycle 被替换后（例如重启恢复）把旧 watcher 结果发出去；
 * version 防止生成期间用户又发消息后旧输出被追发。
 */
export function followupBelongsToCycle(status, { cycleId = '', cycleVersion = 0 } = {}) {
  if (!status || status.exists !== true) return false;
  const currentId = String(status.cycleId || '');
  if (cycleId && currentId !== String(cycleId)) return false;
  return canAcceptFollowup(status.version, cycleVersion);
}

/**
 * cycle control marker。
 *
 * 稳定 schema（单行，便于 cleanRecallQuery / cleanUserText 精确剥离）：
 *   【cycle 控制】cycleId=<id> version=<n> delivered=<n> cancelled=<n>。...
 *
 * delivered=0 表示上一轮整份作废（没有气泡发出）；delivered>0 表示部分投递。
 * 这段文本是 adapter 注入的 user/control 内容，不属于用户原话，也不进长期记忆。
 */
export const CYCLE_CONTROL_PREFIX = '【cycle 控制】';

const CYCLE_CONTROL_PATTERN = /^【cycle 控制】\s*cycleId=(\S*)\s+version=(\d+)\s+delivered=(\d+)\s+cancelled=(\d+)/;

function controlCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

export function buildCycleControl({ cycleId = '', version = 0, delivered = 0, cancelled = 0 } = {}) {
  const id = String(cycleId || '');
  const v = controlCount(version);
  const d = controlCount(delivered);
  const c = controlCount(cancelled);
  const state = d > 0
    ? `【cycle 投递状态】上一轮只发出了 ${d} 个气泡；其余 ${c} 个已取消。不要重复已发出气泡的内容，接着用户最新补充回答。`
    : '【cycle 作废】上一轮生成未发送任何气泡，不得视为已经回答。请重新回答下面的完整用户消息。';
  return `${CYCLE_CONTROL_PREFIX}cycleId=${id} version=${v} delivered=${d} cancelled=${c}。${state}`;
}

/** 解析 control marker；不是 marker 返回 null。 */
export function parseCycleControl(text) {
  const m = String(text || '').trimStart().match(CYCLE_CONTROL_PATTERN);
  if (!m) return null;
  return {
    cycleId: m[1],
    version: Number(m[2]),
    delivered: Number(m[3]),
    cancelled: Number(m[4]),
    partial: Number(m[3]) > 0,
  };
}

/** control marker 属于 adapter 注入内容；memory / fact / recall 都必须忽略。 */
export function isCycleControlText(text) {
  return String(text || '').trimStart().startsWith(CYCLE_CONTROL_PREFIX);
}

function messageText(event) {
  const data = event && event.data;
  const message = data && data.message;
  const content = (message && message.content) || (data && data.content);
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function messageSource(event) {
  const data = event && event.data;
  if (event && event.source) return event.source;
  if (data && data.source) return data.source;
  if (data && data.message && data.message.source) return data.message.source;
  return null;
}

/**
 * 是否是 GUI 人工输入（而不是 coordinator 自己发出的 prompt / control marker）。
 *
 * 判据（spec §20.5）：
 * - 只对 user/message 生效；
 * - control marker 文本永远不算外部输入；
 * - source.rpcId 命中 coordinatorRpcIds → 是自己发的 prompt；
 * - 其余带 rpcId 的 user/message → 外部输入；
 * - 没有 rpcId 时退化用 source.kind：只有 kind=user 才算人工输入。
 */
export function isExternalSessionInput(event, { coordinatorRpcIds = new Set() } = {}) {
  const e = event && event.event ? event.event : event;
  if (!e) return false;
  // 计划里的最小形态只给 { source }（没有 type）：此时按 source 分类。
  if (e.type && e.type !== 'user/message') return false;
  if (isCycleControlText(messageText(e))) return false;

  const source = messageSource(e) || {};
  const rpcId = String(source.rpcId || '');
  const ids = coordinatorRpcIds instanceof Set ? coordinatorRpcIds : new Set(coordinatorRpcIds || []);
  if (rpcId) return !ids.has(rpcId);

  const kind = String(source.kind || '');
  if (kind === 'control') return false;
  return kind === 'user';
}

/** 在 session/page records 中找 afterSeq 之后最早的一条外部 user/message。 */
export function findExternalSessionInput(records, { afterSeq = 0, coordinatorRpcIds = new Set() } = {}) {
  const base = Number(afterSeq) || 0;
  for (const record of records || []) {
    const event = record && record.event ? record.event : record;
    if (!event || event.type !== 'user/message') continue;
    const seq = Number(event.seq || 0);
    if (!seq || seq <= base) continue;
    if (isExternalSessionInput(event, { coordinatorRpcIds })) return event;
  }
  return null;
}

/**
 * Return completed turns newer than afterTurn/afterSeq, in event order.
 *
 * Only the last visible assistant/message in a turn is forwarded. Intermediate
 * tool-call steps can have empty or reasoning-only assistant messages; sending
 * each one would duplicate the visible reply.
 */
export function collectCompletedTurns(records, { afterTurn = 0, afterSeq = 0 } = {}) {
  const turns = new Map();
  for (const record of records || []) {
    const event = record && record.event ? record.event : record;
    if (!event || !event.type) continue;
    const seq = Number(event.seq || 0);
    if (!seq) continue;
    const turn = Number((event.data && event.data.turn) || 0);
    if (!turn) continue;

    if (event.type === 'assistant/message') {
      const item = turns.get(turn) || { turn, text: '', assistantSeq: 0, endSeq: 0 };
      const text = assistantText(event);
      if (isVisibleAssistantText(text) && seq >= item.assistantSeq) {
        item.text = text;
        item.assistantSeq = seq;
      }
      turns.set(turn, item);
    } else if (event.type === 'turn/end') {
      const item = turns.get(turn) || { turn, text: '', assistantSeq: 0, endSeq: 0 };
      item.endSeq = seq;
      turns.set(turn, item);
    }
  }

  return [...turns.values()]
    .filter((x) => x.turn > Number(afterTurn || 0)
      && x.endSeq > Number(afterSeq || 0)
      && x.text)
    .sort((a, b) => a.endSeq - b.endSeq || a.turn - b.turn)
    .map((x) => ({ turn: x.turn, text: x.text, seq: x.endSeq, assistantSeq: x.assistantSeq }));
}
