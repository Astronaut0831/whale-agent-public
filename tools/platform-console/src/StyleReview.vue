<script setup lang="ts">
import { computed } from 'vue';
import { NButton } from 'naive-ui';
import type { StyleState } from './api';
const props = defineProps<{data:StyleState; busy:boolean; learning:boolean}>();
defineEmits<{ action:[name:'learn'|'apply'|'undo'] }>();
const goals = computed(() => [['评分',props.data.stats.feedback,10],['高分',props.data.stats.high,3],['低分',props.data.stats.low,3]] as const);
const ready = computed(()=>goals.value.every(([,n,min])=>n>=min));
const rules = (x:StyleState['candidate']) => [...(x?.styleCard||[]),...(x?.negativeRules||[]).map(v=>'避免 · '+v)];
const current = computed(()=>rules(props.data.learnt));
const next = computed(()=>rules(props.data.candidate));
const examples = defineModel<boolean>({required:true});
</script>
<template>
  <article class="card full">
    <div class="header-actions"><h2 class="grow">学习进度</h2>
      <NButton type="primary" :loading="learning" :disabled="!ready || busy" @click="$emit('action','learn')">{{ learning?'正在归纳…':data.candidate?'重新生成':'生成候选' }}</NButton>
    </div>
    <p v-if="data.model" class="quiet">{{data.model.source}} · {{data.model.provider}} / {{data.model.model}} · {{data.model.configured ? '已配置' : data.model.error}}</p>
    <div class="goals">
      <div v-for="[label,n,min] in goals"><span>{{label}}　<strong>{{n}}</strong> / {{min}}</span>
        <progress :max="min" :value="Math.min(n,min)"/>
      </div>
    </div>
    <p class="quiet">{{ready?'已具备归纳条件。只生成草稿，审核后才会生效。':'至少 10 条评分，包含 3 条高分（4–5）和 3 条低分（1–2）。'}} 语料 {{data.stats.corpus}} 条，不计入评分。</p>
    <div class="compare">
      <section><span class="chip confirmed">当前版本 · v{{data.stats.version}}</span>
        <p v-for="x in current" :class="{lost:data.candidate && !next.includes(x)}">{{data.candidate && !next.includes(x)?'移除 · ':''}}{{x}}</p>
        <p v-if="!current.length" class="quiet">使用基础人设</p>
        <p class="quiet">已启用 {{data.learnt.exemplars?.length || 0}} 组示例</p>
        <NButton size="small" v-if="data.stats.canUndo" :disabled="busy" @click="$emit('action','undo')">回退到上一版</NButton>
      </section>
      <section><span class="chip candidate">{{data.candidate?'待审核 · v'+data.candidate.version:'等待生成'}}</span>
        <p v-if="!data.candidate" class="quiet">在下方录入反馈，生成后可逐条对照变化。</p>
        <template v-if="data.candidate">
          <p v-for="x in next" :class="{added:!current.includes(x)}">{{current.includes(x)?'':'新增 · '}}{{x}}</p>
          <details v-if="data.candidate.evidence?.length"><summary>归纳依据</summary><blockquote v-for="x in data.candidate.evidence">{{x}}</blockquote></details>
          <details v-if="data.candidate.exemplars?.length"><summary>检查示例 · {{data.candidate.exemplars.length}} 组</summary>
            <blockquote v-for="x in data.candidate.exemplars">{{ x.context }}<br>鲸鲸 · {{ x.reply }}</blockquote>
            <label><input type="checkbox" v-model="examples">同意将这些示例用于所有会话，已检查私人信息</label>
          </details>
          <p class="quiet">{{examples?'将同时替换规则和示例':'仅应用规则，不保留旧示例。'}}</p>
          <NButton type="primary" :disabled="busy" @click="$emit('action','apply')">应用候选</NButton>
        </template>
      </section>
    </div>
  </article>
</template>
