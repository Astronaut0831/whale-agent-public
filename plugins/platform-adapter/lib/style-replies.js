import {readFileSync} from 'node:fs';
import {writeFileAtomic} from '../../../src/atomic-write.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const MAX_BYTES = 4 * 1024 * 1024;
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const tidy = text => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
const excluded = /【(?:身份绑定|群聊连续性|本轮群聊对象|后台任务|系统提示|工作记忆)】|<system-reminder>|Current runtime context\.|The following workspace instructions|Instructions from:|^\[后台任务|^\s*\/(?:style|memory|rate|corpus)\b|\[SKIP\]|^skip$|密码|验证码|密钥|口令|私钥|api[_ -]?key|authorization:|bearer\s|access[_ -]?token|sk-[\w-]{12,}|-----BEGIN |https?:\/\/\S+\?\S+|[a-z]:\\|[^\s@]+@[^\s@]+\.\w+|\d{8,}/i;

function asReply(e) {
  if (!e || !e.id || !Number.isSafeInteger(e.ts) || e.ts <= 0 || e.deleted || e.redacted || e.purgedAt ||
      e.synthetic || e.userPreviewTruncated || e.assistantPreviewTruncated) return;
  const scope = String(e.scope || '');
  if (!/^(gui:whale|(?:qq|wechat):[gu]:[\w@.-]{1,120})$/.test(scope)) return;
  const context = tidy(e.user);
  const text = tidy(e.assistant);
  if (!context || !text || context.length > 600 || text.length > 500 || excluded.test(context) || excluded.test(text)) return;
  const [platform, kind, id] = scope.split(':');
  const label = scope === 'gui:whale' ? '主人主会话' :
    (platform === 'qq' ? 'QQ' : '微信') + (kind === 'g' ? '群' : '私聊') + ' · ' + id;
  return { key: digest(scope, e.id, e.ts, context, text), source: digest(scope), label, ts: e.ts,
    context, text, ref: String(e.rawRef || e.id) };
}

async function recent(dataDir) {
  let file;
  try { file = await fs.open(path.join(dataDir, 'memory-episodes.jsonl'), 'r'); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - MAX_BYTES);
    const buffer = Buffer.alloc(size - start);
    const {bytesRead} = await file.read(buffer, 0, buffer.length, start);
    const lines = buffer.toString('utf8', 0, bytesRead).split('\n');
    const items = [];
    for (let i = lines.length - 1; i >= (start ? 1 : 0); i--) {
      if (!lines[i].trim()) continue;
      let row;
      try { row = JSON.parse(lines[i]); }
      catch (error) { if (error instanceof SyntaxError) continue; throw error; }
      const item = asReply(row);
      if (item) items.push(item);
    }
    return items.sort((a,b) => b.ts - a.ts);
  } finally { await file.close(); }
}

function match(feedback, item) {
  return feedback.findLast(f => f.replyKey ? f.replyKey === item.key :
    f.contextRef === item.ref && f.text === item.text && f.context === item.context);
}

const labelFile = dir => path.join(dir,'memory-reply-feedback.json');
function readLabels(dir) {
  try {
    const d = JSON.parse(readFileSync(labelFile(dir),'utf8'));
    if (d?.version!==1 || !d.labels || typeof d.labels!=='object' || Array.isArray(d.labels)) throw Error('记忆标注文件格式异常');
    return d.labels;
  } catch (error) {
    if (error.code==='ENOENT') return {};
    throw error;
  }
}

// Keep evaluation labels separate from style examples and canonical memory.
export async function labelMemory(dir,body) {
  const item=(await recent(dir)).find(x=>x.key===body.key && x.source===body.source);
  if (!item) throw Error('原始回复不可用，请刷新。');
  if (!['wrong','missed','unwanted','person','expired','good',''].includes(body.label)) throw Error('无效标注');
  const labels=readLabels(dir);
  const previous=labels[item.key];
  if ((previous?.revision || 0)!==body.revision) throw Error('标注已更新，请刷新。');
  const revision=Math.max(Date.now(),body.revision+1);
  if (body.label) labels[item.key]={source:item.source,ts:item.ts,label:body.label,revision};
  else delete labels[item.key];
  writeFileAtomic(labelFile(dir),JSON.stringify({version:1,labels}));
  return {label:body.label,revision:body.label ? revision : 0};
}

export async function listReplies(dataDir, style, { source, rated = false } = {}) {
  const rows = await recent(dataDir);
  const feedback = style.getFeedback();
  const labels = readLabels(dataDir);
  const sources = new Map();
  const seen = new Set();
  const items = [];
  const selected = source || (rows.some(x => x.source === digest('gui:whale')) ? digest('gui:whale') : rows[0]?.source);
  for (const item of rows) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    const f = match(feedback, item);
    const group = sources.get(item.source) || { id:item.source, label:item.label, rated:0, pending:0 };
    group[f ? 'rated' : 'pending']++;
    sources.set(item.source, group);
    if (item.source !== selected || Boolean(f) !== rated || items.length >= 100) continue;
    items.push({ memoryLabel:labels[item.key]?.label, memoryRevision:labels[item.key]?.revision || 0, key:item.key, ts:item.ts, text:item.text, context:item.context,
      score:f?.score, reason:f?.reason, revision:f?.ts || 0, includeContext:Boolean(f?.context) });
  }
  return { source:selected, sources:[...sources.values()], items };
}

export async function rateReply(dataDir, style, body) {
  const item = (await recent(dataDir)).find(x => x.key === body.key && x.source === body.source);
  if (!item) throw Error('找不到这条原始对话，请刷新');
  const prior = match(style.getFeedback(), item);
  if (body.revision !== (prior?.ts || 0)) throw Error('评分已变化，请刷新后再试');
  if (!Number.isInteger(body.score) || body.score < 1 || body.score > 5) throw Error('请选择 1 到 5 分');
  return style.recordFeedback({ score:body.score, reason:body.reason, text:item.text,
    context:body.includeContext === true ? item.context : '', contextRef:item.ref,
    pairing:body.includeContext === true ? 'matched' : 'withheld', replyKey:item.key, replaceId:prior?.id });
}
