import { readSessionAsOfSeq, readSessionRecords } from './gui-session-read.js';
import { findExternalSessionInput } from './session-watch.js';

/**
 * 发布前的外部输入检查：baseSeq 之后出现、且不是 coordinator prompt / control
 * marker 的 GUI user/message → 这一轮旧输出不可发布。
 */
export async function detectExternalGuiInput({ broker, sessionId, baseSeq, coordinatorRpcIds = new Set() }) {
  if (!(Number(baseSeq) > 0)) return null;
  const asOf = await readSessionAsOfSeq(broker, sessionId);
  if (!(asOf > Number(baseSeq))) return null;
  const records = await readSessionRecords(broker, sessionId, asOf);
  return findExternalSessionInput(records, {
    afterSeq: Number(baseSeq),
    coordinatorRpcIds,
  });
}
