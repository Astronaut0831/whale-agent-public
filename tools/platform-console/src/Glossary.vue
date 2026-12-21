<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton } from 'naive-ui';
import { saveSlangEntry, updateSlangEntry, deleteSlangEntry, type SlangEntry } from './api';
const props = defineProps<{ entries: SlangEntry[] }>();
const emit = defineEmits<{ reload: []; saved:[text:string] }>();
const labels = {candidate:'待审核',confirmed:'已确认',rejected:'已拒绝',all:'全部'};
const platforms = {global:'跨平台',qq:'QQ',wechat:'微信'};
const status = ref<keyof typeof labels>('all');
const platform = ref('');
const query = ref('');
const limit = ref(20);
const busy = ref(false);
const error = ref('');
const filtered = computed(() => props.entries.filter(e =>
  (!platform.value || platform.value === e.platform) && (status.value === 'all' || status.value === e.status)
  && [e.content,e.meaning,e.usage,e.scope].some(t => t?.toLowerCase().includes(query.value.trim().toLowerCase())))
  .sort((a,b) => Number(b.status === 'candidate')-Number(a.status === 'candidate') || b.updatedAt.localeCompare(a.updatedAt)));
watch([status,platform,query], () => {limit.value=20;});
const draft = ref<Pick<SlangEntry,'id'|'content'|'meaning'|'platform'|'scope'|'example'|'usage'|'status'|'updatedAt'>>();
function edit(e?:SlangEntry) {
  error.value = '';
  draft.value = e ? { id:e.id,content:e.content,meaning:e.meaning,usage:e.usage,example:e.example,platform:e.platform,scope:e.scope,status:e.status,updatedAt:e.updatedAt }
    : {id:'',content:'',meaning:'',platform:'qq',scope:'global',usage:'',example:'',status:'candidate',updatedAt:''};
}
async function perform(work:()=>Promise<unknown>, message:string) {
  if (busy.value) return;
  busy.value=true;
  error.value='';
  try { await work(); draft.value=undefined;emit('saved',message);emit('reload'); }
  catch(e){error.value=(e as Error).message;}
  finally{busy.value=false;}
}
function save(confirmEntry:boolean) {
  const item=draft.value;
  if (!item) return;
  const {id,updatedAt,...body}=item;
  body.scope = body.platform==='global' ? 'global' : body.scope.trim() || 'global';
  if (!body.meaning.trim() || !body.content.trim()) {error.value='请填写词条和含义';return;}
  if (!/^(global|(group|private):[A-Za-z0-9_@.-]{1,100})$/.test(body.scope)) {error.value='请使用 group:群号、private:账号 或 global';return;}
  if(confirmEntry) body.status='confirmed';
  if(body.status==='confirmed' && body.platform==='global' && !confirm('确认将此词条用于所有平台和会话？请确保没有私人信息。'))return;
  void perform(()=>id ? updateSlangEntry(id,{...body,updatedAt}) : saveSlangEntry({...body,source:'manual'}),'词条已保存');
}
function change(e:SlangEntry, next:'confirmed'|'rejected'|'delete') {
  if(next==='delete'){
    if(confirm('永久删除「'+e.content+'」及其证据？仅想停用可选择拒绝。')) void perform(()=>deleteSlangEntry(e.id),'词条已删除');
  } else if(next==='confirmed' && (!e.meaning || e.platform==='global')) edit(e);
  else void perform(()=>updateSlangEntry(e.id,{status:next,updatedAt:e.updatedAt}),next==='confirmed'?'已确认词条':'已拒绝词条');
}
</script>
<template>
  <article class="card full">
    <div class="tabs">
      <button v-for="(label,k) in labels" :aria-pressed="status===k" @click="status=k">{{label}} · {{k==='all'?entries.length:entries.filter(x=>x.status===k).length}}</button>
    </div>
    <div class="header-actions toolbar">
      <input v-model="query" type="search" class="text-input grow" placeholder="搜索词条、含义或群号">
      <select v-model="platform" class="text-input" aria-label="筛选平台"><option value="">所有平台</option><option v-for="(name,k) in platforms" :value="k">{{name}}</option></select>
      <NButton type="primary" :disabled="!!draft" @click="edit()">＋ 新建词条</NButton>
    </div>
    <p v-if="error" class="alert" role="alert">{{error}}</p>
    <div v-if="draft" class="edit-box">
      <h3>{{draft.id?'编辑词条':'新建词条'}}</h3>
      <div class="identity-form">
        <label class="identity-field">词语<input v-model.trim="draft.content" class="text-input" maxlength="50"></label>
        <label class="identity-field">含义<input v-model.trim="draft.meaning" class="text-input" maxlength="300"></label>
        <label class="identity-field">平台<select v-model="draft.platform" class="text-input"><option v-for="(name,k) in platforms" :value="k">{{name}}</option></select></label>
        <label class="identity-field" v-if="draft.platform!=='global'">会话范围<input v-model="draft.scope" class="text-input" placeholder="group:群号 或 private:账号"><small>global 表示此平台的所有会话</small></label>
        <label class="identity-field">用法<input v-model="draft.usage" class="text-input" maxlength="300"></label>
        <label class="identity-field">例句<input v-model="draft.example" class="text-input" maxlength="300"></label>
      </div>
      <div class="header-actions">
        <NButton type="primary" :loading="busy" @click="save(true)">{{draft.status==='confirmed'?'更新已确认词条':'保存并确认'}}</NButton>
        <NButton v-if="draft.status!=='confirmed'" :disabled="busy" @click="save(false)">保存为{{labels[draft.status]}}</NButton>
        <NButton :disabled="busy" @click="draft=undefined;error=''">取消</NButton>
      </div>
    </div>
    <p class="quiet">共 {{filtered.length}} 条 · 仅已确认词条参与对话，原始证据不会随词条展示给模型。</p>
    <article v-for="e in filtered.slice(0,limit)" :key="e.id" class="record">
      <div class="header-actions"><strong class="term">{{e.content}}</strong>
        <span class="chip" :class="e.status">{{ labels[e.status] }}</span>
        <span class="quiet">{{platforms[e.platform]}} · {{e.scope==='global'?'全部会话':e.scope}} · 已见 {{e.count}} 次</span>
      </div>
      <p>{{e.meaning || '待补充含义'}}</p>
      <p v-if="e.risk" class="risk">{{e.risk}}</p>
      <details><summary>用法与证据 · {{e.evidence?.length || 0}}</summary>
        <p>{{e.usage || '暂无用法'}} · {{e.example || '暂无例句'}}</p>
        <blockquote v-for="ev in e.evidence">{{ev.text}}</blockquote>
      </details>
      <div class="identity-actions" v-if="!draft">
        <NButton size="small" @click="edit(e); $el.scrollIntoView({block:'start'})">编辑</NButton>
        <NButton size="small" v-if="e.status!=='confirmed'" type="primary" :disabled="busy" @click="change(e,'confirmed')">{{e.platform==='global'||!e.meaning?'审核并确认':'确认'}}</NButton>
        <NButton size="small" v-if="e.status!=='rejected'" :disabled="busy" @click="change(e,'rejected')">拒绝</NButton>
        <NButton size="small" type="error" quaternary :disabled="busy" @click="change(e,'delete')">删除</NButton>
      </div>
    </article>
    <p v-if="!filtered.length" class="empty">没有匹配的词条。</p>
    <NButton v-if="filtered.length>limit" @click="limit+=20">再看 20 条</NButton>
  </article>
</template>
