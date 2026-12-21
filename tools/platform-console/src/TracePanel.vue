<script setup lang="ts">
import {computed,ref,watch,onUnmounted} from 'vue';
import {NButton} from 'naive-ui';
type Row={id:string;platform:string;type:string;scope:string;ts:number;events:{code:string;ms:number}[]};
type Task={id:string;platform:string;status:string;createdAt:number;endedAt:number;cancelled:boolean;steps:number};
const emit=defineEmits<{failed:[message:string]}>();
const cancelling=ref('');
const props=defineProps<{refresh:number}>();
const rows=ref<Row[]>([]),tasks=ref<Task[]>([]),since=ref(0),limit=ref(0);
const filter=ref('all'),scope=ref(''),failure=ref(''),busy=ref(false);
const labels:Record<string,string>={
  task_denied:'任务入口未授权',received:'适配器收到消息',access:'未获接入许可',duplicate:'重复消息',offline:'平台暂停',muted:'群聊静音',merged:'已合并处理',
  observed:'记忆服务接受观察请求',observe_off:'观察未启用',observe_fail:'观察请求失败',at_self:'原生 @ 鲸鲸',at_other:'原生 @ 其他人',
  reply_self:'明确回复鲸鲸',reply_other:'回复其他人',other_bot:'称呼其他机器人',text_mention:'文本提及他人',vocative:'直接称呼',followup:'接续追问',open_question:'开放提问',
  judge_timeout:'初筛超时',judge_reply:'初筛建议回复',judge_maybe:'初筛允许接话',judge_skip:'初筛选择跳过',judge_fail:'初筛请求失败',judge_unavailable:'初筛模型不可用',judge_barrier:'消息顺序限制',
  queued:'已进入聊天队列',generating:'开始生成回复',model_skip:'鲸鲸主动保持沉默',empty:'没有可发送内容',generation_fail:'生成失败',
  discard:'新消息使本轮作废',interrupted:'会话被打断',cancelled:'撤销未发部分',outbox:'已进入发送队列',partial:'部分气泡已确认',
  ack:'桥接端确认发送',send_fail:'桥接端报告发送失败',publish_fail:'写入发送队列失败',route_fail:'转交聊天服务失败',command:'指令或直接处理',not_routed:'没有匹配的聊天入口',
  done:'完成',failed:'失败',running:'执行中',direct_only:'本群仅响应定向消息',quiet_skip:'本群减少插话',quiet_busy:'近期已发言'
};
const time=(t:number)=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const last=(r:Row)=>r.events[r.events.length-1];
const problem=(r:Row)=>r.events.some(e=>/fail|unavailable|empty|timeout/.test(e.code));
const groups=computed(()=>[...new Set(rows.value.map(r=>r.platform+' · '+r.scope))]);
const visible=computed(()=>rows.value.filter(r=>(!scope.value || scope.value===r.platform+' · '+r.scope) &&
  (filter.value==='all'||filter.value===r.type||filter.value==='issues'&&problem(r)||filter.value==='silent'&&/skip|other|direct_only|quiet_busy/.test(last(r).code))));
const tabs=[['all','全部'],['group','群聊'],['private','私聊'],['silent','未接话'],['issues','异常'],['tasks','任务']];
let controller:AbortController|undefined;
async function load(){
  if(busy.value)return;
  busy.value=true;
  controller=new AbortController();
  try {
    const response=await fetch('/api/diagnostics',{cache:'no-store',signal:controller.signal});
    if(!response.ok) throw Error(response.status===401?'登录已失效，请刷新后重新登录。':'无法加载消息追踪，请检查适配器连接和版本。');
    const data=await response.json();
    if(!Array.isArray(data.rows))throw Error('追踪接口版本不兼容，请检查控制台服务。');
    rows.value=data.rows;tasks.value=data.tasks||[];since.value=data.since;limit.value=data.limit;
    if(!groups.value.includes(scope.value))scope.value='';
    failure.value='';
  }catch(e){failure.value=(e as Error).message}
  finally{busy.value=false}
}
async function cancel(t:Task){
  if(!confirm('取消任务 #'+t.id.slice(-6)+'？已开始的操作可能继续执行。'))return;
  cancelling.value=t.id;
  try{
    const r=await fetch('/api/tasks/cancel',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:t.id})});
    const data=await r.json();
    if(!r.ok||!data.ok)throw Error(data.error || '取消失败');
    await load();
  }catch(e){emit('failed',(e as Error).message)}
  finally{cancelling.value=''}
}
watch(()=>props.refresh,load,{immediate:true});
onUnmounted(()=>controller?.abort());
</script>
<template>
  <section class="grid timeline">
    <article class="card full">
      <div class="header-actions">
        <h2 class="grow">最近消息 · {{rows.length}}</h2>
        <NButton size="small" @click="filter='issues';scope=''">含异常 {{rows.filter(problem).length}}</NButton>
      </div>
      <p class="meta" v-if="since">{{time(since)}} 起 · 最近 {{limit}} 条 · 会话代号重启后更换。仅展示处理状态，手动刷新更新。</p>
      <p v-if="failure" class="alert" role="alert">{{failure}}</p>
      <div class="filters">
        <NButton v-for="[key,label] in tabs" :key="key" size="small" :type="filter===key?'primary':'default'" @click="filter=key">{{label}}</NButton>
        <select v-if="filter!=='tasks'" v-model="scope" aria-label="选择会话" class="text-input">
          <option value="">全部会话</option><option v-for="g in groups" :key="g">{{g}}</option>
        </select>
      </div>
      <template v-if="filter==='tasks'">
        <p class="meta">最近 30 个派活任务。取消执行中的任务可能仅阻止结果回传。</p>
        <p v-if="!tasks.length" class="empty">暂无任务记录。</p>
        <div class="line" v-for="t in tasks" :key="t.id">
          <strong>{{t.platform}} #{{t.id.slice(-6)}} · {{t.cancelled && t.status==='running'?'取消中':t.status==='queued'?'排队中':t.status==='cancelled'?'已取消':labels[t.status]||t.status}}</strong>
          <span>{{time(t.createdAt)}} · {{t.steps}} 步</span>
          <NButton v-if="!t.cancelled && ['running','queued'].includes(t.status)" size="small" :disabled="busy||!!cancelling" @click="cancel(t)">取消任务</NButton>
        </div>
      </template>
      <template v-else>
        <p v-if="!visible.length" class="empty">{{busy?'读取中…':'当前筛选下没有记录。'}}</p>
        <details v-for="r in visible" :key="r.id">
          <summary>
            <span>{{time(r.ts)}} · {{r.platform}} {{r.type==='group'?'群聊':'私聊'}} {{r.scope}}</span>
            <strong :class="{issue:problem(r)}">{{labels[last(r).code]||last(r).code}}</strong>
          </summary>
          <div class="step" v-for="(event,i) in r.events" :key="i">
            <small>+{{event.ms}} ms</small>{{labels[event.code]||event.code}}
          </div>
        </details>
      </template>
    </article>
  </section>
</template>
<style scoped>
.filters,.line{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:16px 0}
.filters select{width:auto;max-width:100%}
details,.line{border-top:1px solid #8799af42;padding:12px 0}
summary{cursor:pointer;line-height:1.9;font-size:13px}
summary strong{display:inline-block;margin-left:12px;color:#2588d5}
summary strong.issue{color:#d76b34}
.step{display:flex;align-items:center;gap:12px;padding:6px;border-left:2px solid #3098dd60;margin-left:8px;font-size:14px}
.step small{min-width:80px;text-align:right;opacity:.8;font-variant-numeric:tabular-nums}
@media(max-width:580px){summary strong{display:block;margin-left:18px}.step{gap:6px}.step small{min-width:68px}}
</style>
