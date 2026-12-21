<script setup lang="ts">
import { NButton } from 'naive-ui';
import type { IdentityMember } from './api';
defineProps<{ member: IdentityMember }>();
</script>

<template>
  <div class="group-rules">
    <div v-for="(g, i) in member.groups" :key="i" class="rule">
      <label>群号 / 群 ID<input v-model.trim="g.chatId" maxlength="120" class="text-input" placeholder="仅在这个群生效"></label>
      <label>群内称呼<input v-model.trim="g.alias" maxlength="80" class="text-input" placeholder="默认用显示名"></label>
      <label><input v-model="g.visible" type="checkbox">显示身份</label>
      <label><input v-model="g.bot" type="checkbox" :disabled="!g.visible">其他机器人</label>
      <NButton size="small" quaternary type="error" @click="member.groups?.splice(i, 1)">移除规则</NButton>
    </div>
    <NButton dashed size="small" @click="(member.groups ||= []).push({ chatId: '', alias: '', visible: true })">＋ 添加群规则</NButton>
    <span class="meta" v-if="member.groups?.length"> 隐藏身份后，该群的机器人标注也会停用。</span>
  </div>
</template>
