<script setup lang="ts">
import TideArt from './TideArt.vue';
import { computed } from 'vue';
import { NButton } from 'naive-ui';
const props = defineProps<{ view: string; loading: boolean; link?: string }>();
defineEmits<{ refresh: [] }>();
const pages = [
  ['monitor','运行概览','服务与连接','M3 12h4l3-8 4 16 3-8h4'],
  ['trace','消息追踪','','M2 12h5l3-8 4 16 3-8h5'],
  ['access','平台接入','','M8 3v5m8-5v5M5 8h14v4a7 7 0 0 1-14 0zM12 19v3'],
  ['model','模型设置','','M4 7h8m4 0h4M4 17h3m4 0h9M16 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0'],
  ['identity','身份管理','对话与记忆','M16 21v-2a6 6 0 0 0-12 0v2M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M18 4q5 3 0 7m0 3q4 1 4 6'],
  ['facts','长期记忆','','M12 5Q7 2 2 4v15q5-2 10 1 5-3 10-1V4q-5-2-10 1v15'],
  ['style','说话风格','','M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4'],
  ['slang','共享黑话','','M21 12a9 9 0 0 1-13 8l-5 1 1-5a9 9 0 1 1 17-4M8 10h8m-8 4h5'],
];
const captions:Record<string,string> = {
  identity:'管理账号绑定，以及鲸鲸在不同群里如何称呼对方。',
  facts:'查找记忆、核对变化，追溯最初的对话。',
  style:'从真实回复中挑选样本，决定哪些表达值得保留。',
  slang:'按平台和会话管理词义，审核后再用于聊天。',
  trace:'查看消息经过的步骤、发言结果和近期任务。',
  monitor:'查看各平台连接和最近的运行记录。',
  model:'配置辅助模型和群聊初筛。',
  access:'管理聊天范围、平台开关和全局人设。',
};
const current = computed(() => pages.find(p => p[0] === props.view));
</script>

<template>
  <aside class="rail">
    <div class="brand">
      <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">
        <rect width="48" height="48" rx="14" fill="#1279db"/>
        <path fill="#fff" d="M6 24c0-9 16-13 23-3 4 5 7 3 8-1-4-1-5-5-5-7 4 0 6 2 7 4 1-2 3-3 6-3 0 4-3 6-5 6-1 11-11 16-20 15C11 34 6 31 6 24"/>
        <circle cx="14" cy="24" r="1.8" fill="#104980"/><path d="M10 29q5 4 10 0" fill="none" stroke="#75c4ff" stroke-width="1.6"/>
      </svg>
      鲸鲸控制台
    </div>
    <nav aria-label="主导航">
      <template v-for="[key,label,section,icon] in pages" :key="key">
        <p v-if="section">{{ section }}</p>
        <a :href="'#'+key" :aria-current="key === view ? 'page' : undefined">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="icon"/></svg>
          {{ label }}
        </a>
      </template>
    </nav>
    <a class="external" :href="link || 'http://127.0.0.1:5099'" target="_blank" rel="noreferrer noopener">SnowLuma 控制台 ↗</a>
  </aside>
  <header class="header">
    <TideArt/>
    <div class="heading-copy">
      <h1 class="title">{{ current?.[1] }}</h1>
      <p>{{captions[view]}}</p>
    </div>
    <div class="header-actions">
      <span class="update" v-if="view === 'monitor'">状态每 5 秒更新</span>
      <NButton :loading="loading" @click="$emit('refresh')">刷新</NButton>
    </div>
  </header>
</template>
