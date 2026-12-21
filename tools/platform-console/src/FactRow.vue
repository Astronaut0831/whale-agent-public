<script setup lang="ts">
import { ref } from 'vue';
import { NButton } from 'naive-ui';
import type { FactEntry } from './api';
const props = defineProps<{ item: FactEntry; readonly: boolean; busy: boolean; editing: boolean }>();
const emit = defineEmits<{ edit: []; cancel: []; save: [draft:FactEntry]; remove: []; trace:[id:string] }>();
const draft = ref({...props.item});
const subjects:Record<string,string> = {owner:'主人', whale:'鲸鲸', 'relationship:owner':'鲸鲸与主人', group:'群聊', other:'其他人'};
const audience = {scope:'当前会话',owner:'仅主人',self:'鲸鲸自己'};
function edit() { draft.value = {...props.item}; emit('edit'); }
function save() {
  if ((draft.value.audience !== props.item.audience || draft.value.subjectId !== props.item.subjectId) &&
    !confirm('确认变更归属或可见范围？请核对是否会让其他人看到这条内容。')) return;
  emit('save', {...draft.value, text:draft.value.text.trim()});
}
</script>
<template>
  <article class="record">
    <div class="header-actions">
      <span class="chip">{{ subjects[item.subjectId || ''] || item.subjectId || '未指定' }}</span>
      <span class="quiet grow">{{ audience[item.audience || 'scope'] }}</span>
      <NButton v-if="!readonly && !editing" size="small" :disabled="busy" @click="edit">编辑</NButton>
    </div>
    <p class="fact-copy">{{ item.text }}</p>
    <div v-if="editing && !readonly" class="edit-box">
      <textarea class="persona-input fact-text" v-model="draft.text" aria-label="修改记忆" rows="3"/>
      <div class="header-actions">
        <label>关于谁 <select class="text-input" v-model="draft.subjectId">
          <option value="">未指定</option>
          <option v-if="item.subjectId && !subjects[item.subjectId]" :value="item.subjectId">{{item.subjectId}}</option>
          <option v-for="(name,key) in subjects" :value="key">{{ name }}</option>
        </select></label>
        <label>谁能看 <select class="text-input" v-model="draft.audience">
          <option v-for="(name,key) in audience" :value="key">{{ name }}</option>
        </select></label>
        <NButton type="primary" :disabled="busy || !draft.text.trim()" @click="save">保存修改</NButton>
        <NButton :disabled="busy" @click="emit('cancel')">取消</NButton>
        <NButton quaternary type="error" :disabled="busy" @click="emit('remove')">删除</NButton>
      </div>
    </div>
    <details><summary>来源与有效期</summary>
      <div class="meta">编号 {{ item.id }} · {{ item.state }}<br>
        {{ item.validFrom ? new Date(item.validFrom).toLocaleString() : '起始时间未知' }} 至 {{ item.validTo ? new Date(item.validTo).toLocaleString() : '未设截止' }}<br>
        {{ item.episodeId || item.provenanceFrom || '没有关联来源' }}
        <NButton v-if="item.provenanceFrom" size="small" text type="primary" @click="emit('trace',item.provenanceFrom)">查同源记忆</NButton>
      </div>
    </details>
  </article>
</template>
