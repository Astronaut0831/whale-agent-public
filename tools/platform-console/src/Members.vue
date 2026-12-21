<script setup lang="ts">
import { computed, ref } from 'vue';
import { NButton, NTag } from 'naive-ui';
import { saveIdentityMember, removeIdentityMember, type IdentityState, type IdentityMember, validateGroups } from './api';
import GroupRules from './GroupRules.vue';
const props = defineProps<{ state: IdentityState }>();
const emit = defineEmits<{ changed: [] }>();
type Item = IdentityState['identities'][string];
const search = ref('');
const draft = ref<Item>();
const busy = ref(false);
const error = ref('');
const notice = ref('');
const rows = computed(() => Object.values(props.state.identities).filter(x =>
  !['owner','whale','relationship:owner'].includes(x.id) &&
  [x.label, x.id, ...x.members.flatMap(m => [m.nickname, m.userId, ...(m.groups || []).flatMap(g => [g.chatId, g.alias])])]
    .some(v => v?.toLowerCase().includes(search.value.toLowerCase().trim()))));
function account(): IdentityMember { return { platform: 'qq', userId: '', nickname: '', groups: [] }; }
function edit(item?: Item) {
  error.value = notice.value = '';
  draft.value = item ? JSON.parse(JSON.stringify(item)) :
    { id: 'person_' + Date.now().toString(36), label: '', members: [account()], updatedAt: 0 };
}
async function save() {
  const x = draft.value;
  if (!x || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    if (!x.label.trim()) throw Error('请填写显示名');
    const keys = new Set<string>();
    validateGroups(x.members);
    for (const m of x.members) {
      if (!m.userId.trim()) throw Error('请填写账号');
      const key = m.platform + ':' + m.userId.trim();
      if (keys.has(key)) throw Error('同一账号只需绑定一次');
      if (props.state.map[key] && props.state.map[key] !== x.id) throw Error('该账号已绑定其他身份，请检查账号');
      keys.add(key);
      m.nickname = m.nickname?.trim() || m.realName || x.label;
    }
    await saveIdentityMember(x);
    notice.value = '已保存「' + x.label + '」，下一条群消息生效';
    draft.value = undefined;
    emit('changed');
  } catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}
async function remove(x: Item) {
  if (!confirm('删除「' + x.label + '」及其 ' + x.members.length + ' 个账号和全部群规则？')) return;
  busy.value = true;
  error.value = notice.value = '';
  try { await removeIdentityMember(x.id); emit('changed'); }
  catch (e) { error.value = (e as Error).message; }
  finally { busy.value = false; }
}
</script>
<template>
  <p v-if="error" class="alert" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <form v-if="draft" @submit.prevent="save">
    <p class="card-title">{{ draft.updatedAt ? '编辑成员' : '新建成员' }}</p>
    <label class="identity-field">显示名<input class="text-input" maxlength="80" v-model.trim="draft.label" placeholder="鲸鲸平时怎么称呼对方" required></label>
    <div class="identity-card" v-for="(m,i) in draft.members" :key="i">
      <div class="identity-form">
        <label class="identity-field">平台<select class="text-input" v-model="m.platform"><option value="qq">QQ</option><option value="wechat">微信</option></select></label>
        <label class="identity-field">账号<input class="text-input" v-model.trim="m.userId" placeholder="QQ 号或微信 ID" required></label>
        <label class="identity-field">昵称<input class="text-input" maxlength="80" v-model="m.nickname" placeholder="选填"></label>
      </div>
      <GroupRules :member="m"/>
      <NButton v-if="draft.members.length > 1" size="small" text type="error" @click="draft.members.splice(i,1)">移除此账号</NButton>
    </div>
    <div class="identity-actions">
      <NButton @click="draft.members.push(account())">＋ 绑定账号</NButton>
      <NButton type="primary" attr-type="submit" :loading="busy">保存成员</NButton>
      <NButton :disabled="busy" @click="draft = undefined; error = ''">取消</NButton>
    </div>
  </form>
  <template v-else>
    <div class="header-actions">
      <input class="text-input" v-model="search" type="search" aria-label="搜索成员" placeholder="搜索成员、账号、群号或群内称呼">
      <NButton type="primary" @click="edit()">＋ 新建成员</NButton>
    </div>
    <p class="empty" v-if="!rows.length">{{ search ? '没有匹配的成员' : '还没有普通成员。可先审核候选，或手动新建。' }}</p>
    <div class="identity-card" v-for="x in rows" :key="x.id">
      <div class="header-actions"><strong class="grow">{{ x.label }}</strong>
        <NButton size="small" @click="edit(x)">编辑</NButton>
        <NButton size="small" quaternary type="error" :disabled="busy" @click="remove(x)">删除</NButton>
      </div>
      <div v-for="m in x.members" class="meta">{{ m.platform === 'qq' ? 'QQ' : '微信' }} · {{ m.userId }}　{{ m.nickname }}
        <div v-for="g in m.groups" class="binding">{{ g.chatId }} · {{ g.alias || x.label }}
          <NTag size="small" :type="g.visible && g.bot ? 'info' : 'default'">{{ !g.visible ? '隐藏' : g.bot ? '其他机器人' : '群成员' }}</NTag>
        </div>
      </div>
    </div>
  </template>
</template>
