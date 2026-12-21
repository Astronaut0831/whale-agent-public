import {taskChatType} from './payload.js';
import {extractCommand} from './eval-parse.js';

export function taskPlatform(item) {
  return item.platform || 'wechat'; // Before platform routing all stored tasks were WeChat.
}
export function taskScopeOf(item) {
  return 'task:'+taskPlatform(item)+':'+(item.chatType==='group'?'g':'u')+':'+item.chatId;
}
export function authorizedTask(item, owner) {
  if (!owner || owner!==item.ownerId || !item.chatId) return false;
  if (taskPlatform(item)==='wechat') return true;
  return item.platform==='qq' && item.chatType==='private' && item.chatId===owner;
}

export function taskCommand(payload,{owner,authenticated,store,reply}) {
  const text=String(payload.text || payload.content || '').trim();
  const direct=/^\/task(?:\s|$)/i.test(text);
  if (!direct && extractCommand(text)?.cmd!=='task') return null;
  const platform=payload.platform;
  const chatType=taskChatType(payload);
  const chatId=String(payload.chat_id || payload.chatId || '');
  const ownerId=String(payload.sender_id || payload.senderId || '');
  const item={platform,chatType,chatId,ownerId};
  if (!direct || !authenticated || !authorizedTask(item,owner) ||
      (platform==='qq' && (payload.chat_type!=='private' || payload.group_id || payload.groupId ||
        payload.is_group || payload.isGroup || payload.chatType && payload.chatType!=='private' || !payload.msg_id))) {
    return {ok:true,ignored:true,reason:'task_denied'};
  }
  const respond=message=>reply(chatId,chatType,message,platform);
  const matches=t=>taskScopeOf(t)===taskScopeOf(item) && t.ownerId===ownerId;
  const arg=text.replace(/^\/task\s*/i,'').trim();
  if (!arg || /^(list|列表)$/i.test(arg)) {
    const tasks=store.list(100).filter(matches).slice(0,5);
    return respond(tasks.length ? '最近的任务：\n'+tasks.map(t=>t.id.slice(-6)+' ['+t.status+'] '+t.instruction.slice(0,30)).join('\n') : '现在没有任务。');
  }
  if (/^(cancel|取消)/i.test(arg)) {
    const m=arg.match(/^(?:cancel|取消)(?:\s+(\w+))?$/i);
    if (!m) return respond('用 /task cancel 或 /task cancel 任务编号。');
    const tasks=store.list(100).filter(t=>matches(t) && ['queued','running'].includes(t.status) && (!m[1] || t.id.endsWith(m[1])));
    if (!tasks.length || (m[1] && tasks.length!==1)) return respond('没有唯一匹配的待处理任务，请检查编号。');
    for (const t of tasks) store.cancel(t.id);
    return respond('已申请取消 '+tasks.length+' 个任务。已开始的操作可能仍会执行。');
  }
  if (arg.length>2000) return respond('任务超过 2000 字，请缩短后重试。');
  const task=store.enqueue({...item,instruction:arg});
  return respond('行，我后台弄（'+task.id.slice(-6)+'），好了叫你。');
}

export async function processTask(item,{store,owner,run,send,split}) {
  const platform=taskPlatform(item);
  const valid=()=>authorizedTask(item,owner(platform));
  const finish=(status,extra={})=>store.update(item.id,{status,endedAt:Date.now(),...extra});
  const deliver=text=>send({platform,chatId:item.chatId,chatType:item.chatType,kind:'text',text});
  if (!valid()) return finish('cancelled');
  let out;
  try { out=await run(item); }
  catch (error) {
    if (!valid() || store.get(item.id)?.cancelled) return finish('cancelled');
    finish('failed',{error:String(error.message).slice(0,500)});
    deliver('任务执行失败，请检查任务服务。');
    return;
  }
  const latest=store.get(item.id);
  if (!latest || !valid() || latest.cancelled) return finish('cancelled');
  const text=String(out.text || '').trim();
  finish('done',{result:text.slice(0,4000)});
  for (const b of split('【任务完成】\n'+text)) deliver(b);
}
