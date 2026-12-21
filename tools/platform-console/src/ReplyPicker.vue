<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton } from 'naive-ui';
import { labelMemory, fetchReplies, rateReply, type ReplyPage, type ReplySample } from './api';
const emit = defineEmits<{ saved: [msg:string]; failed: [msg:string] }>();
const source = ref('');
const rated = ref(false);
const page = ref<ReplyPage>();
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const reason = ref('');
const context = ref(false);
const index = ref(0);
const query = ref('');
const items = computed(() => (page.value?.items || []).filter(x =>
  (x.text+' '+x.context).toLowerCase().includes(query.value.trim().toLowerCase())));
const item = computed(() => items.value[index.value]);
const group = computed(() => page.value?.sources.find(x => x.id === source.value));
const labels = ['很不合适','不太像她','一般','不错','很像她'];
function show(i:number) {
  index.value = Math.max(0, Math.min(i,items.value.length - 1));
  reason.value = item.value?.reason || '';
  context.value = item.value?.includeContext || false;
}
async function load(keepPosition = false) {
  if (loading.value) return;
  loading.value=true;
  error.value='';
  if (!keepPosition) query.value='';
  try {
    page.value = await fetchReplies(source.value,rated.value);
    source.value = page.value.source || '';
    show(keepPosition ? index.value : 0);
  } catch(e) { page.value=undefined; error.value=(e as Error).message; }
  finally { loading.value=false; }
}
async function vote(x:ReplySample, score:number) {
  if (saving.value || loading.value) return;
  saving.value=true;
  error.value='';
  try {
    await rateReply(source.value,x,score,reason.value.trim(),context.value);
    emit('saved',rated.value?'已更新原评分':'已记下 '+score+' 分');
    await load(true);
  } catch(e) { emit('failed', (e as Error).message); }
  finally { saving.value=false; }
}
const labelsMemory=[['wrong','记错了'],['missed','没想起来'],['unwanted','不该提起'],['person','认错了人'],['expired','已过期'],['good','记得准确']];
async function mark(x:ReplySample,label:string) {
  saving.value=true;
  try {
    const saved=await labelMemory(source.value,x,x.memoryLabel===label?'':label);
    x.memoryLabel=saved.label;
    x.memoryRevision=saved.revision;
  } catch(e) { emit('failed',(e as Error).message); }
  finally { saving.value=false; }
}
onMounted(()=>load());
</script>
<template>
  <article class="card full picker">
    <div class="header-actions">
      <h2 class="grow">给真实回复评分</h2>
      <NButton size="small" :disabled="saving || loading" @click="load()">更新列表</NButton>
    </div>
    <div class="header-actions toolbar">
      <select class="text-input" v-model="source" aria-label="选择来源会话" :disabled="saving || loading" @change="load()">
        <option v-for="s in page?.sources" :value="s.id" :key="s.id">{{s.label}}</option>
      </select>
      <div class="tabs">
        <button v-for="mode in [false,true]" :key="String(mode)" :aria-pressed="rated===mode" :disabled="saving || loading"
          @click="rated=mode;load()">{{mode?'已评分':'待评分'}} · {{(mode?group?.rated:group?.pending) || 0}}</button>
      </div>
      <input type="search" class="text-input" v-model="query" :disabled="saving || loading" @input="show(0)" placeholder="搜索最近 100 条前文或回复">
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="empty">正在读取本地对话…</p>
    <template v-else-if="item">
      <div class="conversation">
        <div class="header-actions quiet"><span class="grow">{{ new Date(item.ts).toLocaleString() }}</span>{{index+1}} / {{items.length}}</div>
        <p class="turn user-turn">{{item.context}}</p>
        <strong>鲸鲸</strong>
        <p class="turn whale-turn">{{item.text}}</p>
      </div>
      <div class="header-actions vote-controls">
        <NButton :disabled="!index || saving" @click="show(index-1)">上一条</NButton>
        <span class="grow quiet">{{rated?'原评分 '+item.score+' 分，再选一次可改分':'选分即保存，自动切到下一条'}}</span>
        <NButton :disabled="index+1>=items.length || saving" @click="show(index+1)">下一条</NButton>
      </div>
      <details>
        <summary>记忆表现 · {{labelsMemory.find(([key])=>key===item?.memoryLabel)?.[1] || '未标注'}}</summary>
        <p class="quiet">点击保存，再点取消。仅作本地评测，不改记忆或风格评分。</p>
        <div class="header-actions" style="flex-wrap:wrap">
          <NButton v-for="[key,label] in labelsMemory" :key="key" size="small" :disabled="saving"
            :type="item.memoryLabel===key?'primary':'default'" @click="mark(item,key)">{{label}}</NButton>
        </div>
      </details>
      <input v-model="reason"  class="text-input" maxlength="300" placeholder="选填理由，例如接梗自然、过于正式" :disabled="saving">
      <label class="context-check"><input type="checkbox" v-model="context" :disabled="saving">评分时一并保存前文</label>
      <p class="quiet">记录评分会保存回复和理由。手动生成候选时，辅助模型可读取已保存的样本。请先检查私人信息。</p>
      <div class="ratings">
        <button v-for="(label,i) in labels" :disabled="saving" :aria-pressed="item.score===i+1" @click="vote(item,i+1)">
          <strong>{{i+1}} 分</strong><span>{{label}}</span>
        </button>
      </div>
    </template>
    <p v-else-if="!error" class="empty">{{query?'没有匹配的对话。':rated?'这个会话最近还没有评分。':'暂无可评分的回复，可以换个会话或在下方手动录入。'}}</p>
  </article>
</template>
<style scoped>
.picker .toolbar select { flex:1 1 190px }
.picker .toolbar input { flex:1 1 205px }
.picker > .text-input { width:100% }
.conversation { background:var(--soft); border-radius:16px; padding:18px; }
.conversation strong { color:var(--accent); font-size:13px }
.turn { width:fit-content; max-width:90%; padding:12px 16px; border-radius:15px; margin:8px 0; font-size:15px; line-height:1.7; white-space:pre-wrap; overflow-wrap:anywhere; }
.user-turn { margin-left:auto; background:var(--surface); border:1px solid var(--line); border-top-right-radius:3px }
.whale-turn { background:var(--tint); border-top-left-radius:3px }
.vote-controls { margin:14px 0 }
.context-check { display:block; margin-top:12px }
.ratings { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:9px }
.ratings button { display:grid; gap:4px; justify-items:center; background:var(--soft); color:var(--ink); border:1px solid var(--line); border-radius:12px; padding:12px 2px; font:inherit; cursor:pointer }
.ratings strong { font-size:16px }
.ratings button:nth-child(-n+2) strong { color:var(--caution) }
.ratings button:nth-child(n+4) strong { color:var(--positive) }
.ratings span { color:var(--quiet); font-size:12px }
.ratings button:hover,.ratings button[aria-pressed=true] { background:var(--tint);border-color:var(--accent) }
.ratings button:disabled { opacity:.6;cursor:wait }
@media(max-width:540px){.ratings{gap:4px}.ratings span{font-size:11px}.conversation{padding:11px}.vote-controls span{flex-basis:100%;order:3}.turn{max-width:100%}}
</style>
