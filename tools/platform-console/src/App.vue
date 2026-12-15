<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { darkTheme, NButton, NConfigProvider, NGlobalStyle, NInput, NTag, useOsTheme } from 'naive-ui';
import { fetchAccess, fetchIdentity, decideIdentity, reopenIdentity, updateIdentityCandidate, saveIdentityMember, removeIdentityMember, resolveIdentity, proposeIdentityMember, fetchFacts, fetchProvenance, saveFact, removeFact, fetchCorrections, decideCorrection, fetchConflicts, decideConflict, fetchStyle, addStyleFeedback, addStyleCorpus, styleAction, fetchModel, saveModel, saveJudgeModel, fetchLogs, fetchOnline, fetchPersona, fetchSeen, fetchServices, fetchSlang, fetchStatus, saveAccess, saveOnline, savePersona, saveSlangEntry, startConsoleService, stopConsoleService, updateSlangEntry, deleteSlangEntry, type AccessResponse, type ConflictCandidate, type CorrectionCandidate, type FactEntry, type IdentityState, type ModelState, type OnlineState, type SeenResponse, type ServicesState, type SlangResponse, type StyleState, type Status } from './api';

const osTheme = useOsTheme();
const theme = computed(() => (osTheme.value === 'dark' ? darkTheme : null));

const status = ref<Status | null>(null);
const error = ref('');
const services = ref<ServicesState | null>(null);
const serviceError = ref('');
const starting = ref('');
const stopping = ref('');
const bridgeConfirmed = ref(false);
const logs = ref<string[]>([]);
const logSource = ref('adapter');
const loading = ref(false);
let timer: number | undefined;

const view = ref<'monitor' | 'access' | 'slang' | 'identity' | 'facts' | 'style' | 'model'>('monitor');
const identity = ref<IdentityState | null>(null);
const identityError = ref('');
const identitySaving = ref('');
const identityCandidates = computed(() => identity.value?.candidates || []);
const pendingIdentities = computed(() => identityCandidates.value.filter((c) => c.status === 'pending'));
const memberId = ref('');
const memberLabel = ref('');
const memberPlatform = ref<'qq' | 'wechat'>('qq');
const memberUserId = ref('');
const memberNickname = ref('');
const memberGroupChatId = ref('');
const memberGroupAlias = ref('');
const memberGroupVisible = ref(true);
const resolvePlatform = ref<'qq' | 'wechat'>('qq');
const resolveUserId = ref('');
const resolveChatId = ref('');
const resolveResult = ref<any>(null);
const identityStatusLabels = { pending: '待审核', approved: '已合并', rejected: '已拒绝', split: '已拆分' } as const;
const conflictRuleLabels: Record<string, string> = {
  state: '状态变化', number: '数字变化', negation: '否定变化',
};
const conflictRelationLabels: Record<string, string> = {
  conflict: '互斥', complement: '可共存', uncertain: '不确定',
};

function scopeLabel(scope: string): string {
  const s = String(scope || '');
  if (s === 'gui:whale') return 'GUI 主会话';
  if (s === 'self:whale') return '鲸鲸自我';
  if (/^wechat:g:/.test(s)) return '微信群';
  if (/^wechat:u:/.test(s)) return '微信私聊';
  if (/^qq:g:/.test(s)) return 'QQ 群';
  if (/^qq:u:/.test(s)) return 'QQ 私聊';
  return '其他来源';
}

function platformLabel(platform: string): string {
  return platform === 'qq' ? 'QQ' : platform === 'wechat' ? '微信' : String(platform || '');
}

function proposedByLabel(value: string): string {
  const v = String(value || '');
  if (v === 'auto-observe') return '自动观察';
  if (v === 'model') return '模型提议';
  if (v === 'rule') return '规则提议';
  if (v === 'master') return '主人确认';
  return v || '未知来源';
}
const factScope = ref('gui:whale');
const factQuery = ref('');
const factAsOf = ref('');
const facts = ref<FactEntry[]>([]);
const factTotal = ref(0);
const factPage = ref(1);
const factPageSize = 50;
const factError = ref('');
const factSaving = ref('');
const provenanceQuery = ref('');
const provenanceItems = ref<any[]>([]);
const provenanceError = ref('');
const provenanceLoading = ref(false);
const corrections = ref<CorrectionCandidate[]>([]);
const conflicts = ref<ConflictCandidate[]>([]);
const correctionError = ref('');
const styleData = ref<StyleState | null>(null);
const styleError = ref('');
const styleSaving = ref(false);
const styleReply = ref('');
const styleScore = ref(5);
const styleReason = ref('');
const styleCorpusText = ref('');
const styleCorpusKind = ref<'positive' | 'bad'>('positive');
const modelData = ref<ModelState | null>(null);
const modelError = ref('');
const modelSaving = ref(false);
const modelProvider = ref('');
const modelBaseUrl = ref('');
const modelName = ref('');
const modelKey = ref('');
const judgeProvider = ref('zhipu');
const judgeBaseUrl = ref('https://open.bigmodel.cn/api/paas/v4');
const judgeName = ref('glm-4-flash');
const judgeKey = ref('');
const judgeTimeout = ref(8000);
const judgeSaving = ref(false);
const access = ref<AccessResponse | null>(null);
const seen = ref<SeenResponse | null>(null);
const accessPlatform = ref<'qq' | 'wechat'>('qq');
const online = ref<OnlineState>({ wechat: true, qq: true });
const accessError = ref('');
const saving = ref(false);
const persona = ref('');
const personaSaving = ref(false);
const newGroup = ref('');
const newPrivate = ref('');
const slang = ref<SlangResponse | null>(null);
const slangError = ref('');
const slangStatus = ref<'all' | 'candidate' | 'confirmed' | 'rejected'>('all');
const slangPlatform = ref<'all' | 'global' | 'qq' | 'wechat'>('all');
const slangSaving = ref('');
const newSlangContent = ref('');
const newSlangMeaning = ref('');
const newSlangPlatform = ref<'global' | 'qq' | 'wechat'>('global');
const slangStatuses = ['candidate', 'confirmed', 'rejected', 'all'] as const;
const slangPlatforms = ['all', 'global', 'qq', 'wechat'] as const;
const slangStatusLabels = { candidate: '候选', confirmed: '已确认', rejected: '已拒绝', all: '全部' } as const;

const sources = [
  { id: 'adapter', label: 'adapter' },
  { id: 'wechatBridge', label: '微信 bridge' },
  { id: 'web', label: 'web' },
  { id: 'qqTransport', label: 'QQ transport' },
];

function fmt(ts?: number | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

function ago(ts?: number | null): string {
  if (!ts) return '—';
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 60) return sec + ' 秒前';
  if (sec < 3600) return Math.round(sec / 60) + ' 分钟前';
  return Math.round(sec / 3600) + ' 小时前';
}

function portOk(port: number): boolean {
  return Boolean(status.value?.ports.find((p) => p.port === port)?.ok);
}

const qq = computed(() => status.value?.qqTransport || null);
const qqLabel = computed(() => {
  if (!qq.value) return '未启动';
  if (qq.value.connected) return '在线';
  if (qq.value.starting) return '启动中';
  return '离线';
});
const qqTagType = computed(() => (qq.value?.connected ? 'success' : qq.value?.starting ? 'warning' : 'error'));

const platformAccess = computed(() => access.value?.access?.[accessPlatform.value] || { groups: [], privates: [] });
const pendingGroups = computed(() => {
  const entries = Object.entries(seen.value?.seen?.[accessPlatform.value]?.groups || {});
  return entries
    .filter(([id]) => !platformAccess.value.groups.includes(id))
    .map(([id, v]) => ({ id, name: v.name || id, lastAt: v.lastAt, count: v.count || 0 }))
    .sort((a, b) => Number(b.lastAt || 0) - Number(a.lastAt || 0));
});
const pendingPrivates = computed(() => {
  const entries = Object.entries(seen.value?.seen?.[accessPlatform.value]?.privates || {});
  return entries
    .filter(([id]) => !platformAccess.value.privates.includes(id))
    .map(([id, v]) => ({ id, name: v.name || id, lastAt: v.lastAt, count: v.count || 0 }))
    .sort((a, b) => Number(b.lastAt || 0) - Number(a.lastAt || 0));
});

const slangRows = computed(() => (slang.value?.entries || []).filter((e) => {
  if (slangStatus.value !== 'all' && e.status !== slangStatus.value) return false;
  if (slangPlatform.value !== 'all' && e.platform !== slangPlatform.value) return false;
  return true;
}).sort((a, b) => {
  const rank = { candidate: 0, confirmed: 1, rejected: 2 } as const;
  const d = rank[a.status] - rank[b.status];
  if (d) return d;
  return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
}));

async function loadSlang() {
  try {
    slang.value = await fetchSlang();
    slangError.value = '';
  } catch (e) {
    slangError.value = String((e as Error)?.message || e);
  }
}

async function setSlangStatus(id: string, status: 'confirmed' | 'rejected') {
  slangSaving.value = id;
  try {
    await updateSlangEntry(id, { status });
    await loadSlang();
  } catch (e) {
    slangError.value = String((e as Error)?.message || e);
  } finally {
    slangSaving.value = '';
  }
}

async function removeSlang(id: string) {
  slangSaving.value = id;
  try {
    await deleteSlangEntry(id);
    await loadSlang();
  } catch (e) {
    slangError.value = String((e as Error)?.message || e);
  } finally {
    slangSaving.value = '';
  }
}

async function addSlang() {
  const content = newSlangContent.value.trim();
  const meaning = newSlangMeaning.value.trim();
  if (!content || !meaning) return;
  slangSaving.value = 'new';
  try {
    await saveSlangEntry({
      content,
      meaning,
      platform: newSlangPlatform.value,
      scope: 'global',
      status: 'confirmed',
      source: 'manual',
    });
    newSlangContent.value = '';
    newSlangMeaning.value = '';
    await loadSlang();
  } catch (e) {
    slangError.value = String((e as Error)?.message || e);
  } finally {
    slangSaving.value = '';
  }
}

async function loadAccess() {
  try {
    const [a, s, o] = await Promise.all([fetchAccess(), fetchSeen(), fetchOnline()]);
    access.value = a;
    seen.value = s;
    online.value = o.online;
    accessError.value = '';
  } catch (e) {
    accessError.value = String((e as Error)?.message || e);
    return;
  }
  try { persona.value = await fetchPersona(); } catch { /* persona endpoint may lag adapter reload */ }
}

async function savePersonaText() {
  personaSaving.value = true;
  try {
    await savePersona(persona.value);
    accessError.value = '';
  } catch (e) {
    accessError.value = String((e as Error)?.message || e);
  } finally {
    personaSaving.value = false;
  }
}

async function toggleOnline(platform: 'qq' | 'wechat') {
  try {
    const next = !online.value[platform];
    await saveOnline(platform, next);
    online.value = { ...online.value, [platform]: next };
    accessError.value = '';
  } catch (e) {
    accessError.value = String((e as Error)?.message || e);
  }
}

async function saveCurrentAccess() {
  if (!access.value) return;
  saving.value = true;
  try {
    const p = access.value.access[accessPlatform.value];
    await saveAccess(accessPlatform.value, {
      groups: p.groups,
      privates: p.privates,
      allowAllGroups: p.allowAllGroups,
      owner: p.owner,
    });
    accessError.value = '';
    await loadSeenOnly();
  } catch (e) {
    accessError.value = String((e as Error)?.message || e);
  } finally {
    saving.value = false;
  }
}

async function loadSeenOnly() {
  try { seen.value = await fetchSeen(); } catch { /* best effort */ }
}

function addGroup() {
  const id = newGroup.value.trim();
  if (!id || !access.value) return;
  const p = access.value.access[accessPlatform.value];
  if (!p.groups.includes(id)) p.groups.push(id);
  newGroup.value = '';
}

function removeGroup(id: string) {
  if (!access.value) return;
  const p = access.value.access[accessPlatform.value];
  p.groups = p.groups.filter((x) => x !== id);
}

function addPrivate() {
  const id = newPrivate.value.trim();
  if (!id || !access.value) return;
  const p = access.value.access[accessPlatform.value];
  if (!p.privates.includes(id)) p.privates.push(id);
  newPrivate.value = '';
}

function removePrivate(id: string) {
  if (!access.value) return;
  const p = access.value.access[accessPlatform.value];
  p.privates = p.privates.filter((x) => x !== id);
}

async function approveGroup(id: string) {
  if (!access.value) return;
  const p = access.value.access[accessPlatform.value];
  if (!p.groups.includes(id)) p.groups.push(id);
  await saveCurrentAccess();
}

async function approvePrivate(id: string) {
  if (!access.value) return;
  const p = access.value.access[accessPlatform.value];
  if (!p.privates.includes(id)) p.privates.push(id);
  await saveCurrentAccess();
}


async function loadStatus() {
  loading.value = true;
  try {
    status.value = await fetchStatus();
    error.value = '';
  } catch (e) {
    error.value = String((e as Error)?.message || e);
  } finally {
    loading.value = false;
  }
}

async function loadServices() {
  try {
    services.value = await fetchServices();
  } catch (e) {
    serviceError.value = String((e as Error)?.message || e);
  }
}

async function startOne(name: 'qq-transport' | 'wechat-bridge') {
  starting.value = name;
  serviceError.value = '';
  try {
    await startConsoleService(name, name === 'wechat-bridge' ? { confirmBotWindow: bridgeConfirmed.value } : {});
    await loadServices();
  } catch (e) {
    serviceError.value = String((e as Error)?.message || e);
  } finally {
    starting.value = '';
  }
}

async function stopOne(name: 'qq-transport' | 'wechat-bridge') {
  stopping.value = name;
  serviceError.value = '';
  try {
    await stopConsoleService(name);
    await loadServices();
  } catch (e) {
    serviceError.value = String((e as Error)?.message || e);
  } finally {
    stopping.value = '';
  }
}

async function loadLogs() {
  try {
    logs.value = (await fetchLogs(logSource.value, 120)).slice().reverse();
  } catch (e) {
    logs.value = ['读取日志失败：' + String((e as Error)?.message || e)];
  }
}

async function selectSource(id: string) {
  logSource.value = id;
  await loadLogs();
}

async function loadIdentity() {
  try {
    identity.value = await fetchIdentity();
    for (const c of identity.value.candidates || []) {
      for (const m of c.members || []) {
        m.nickname = m.nickname || m.displayName || '';
        m.realName = m.realName || '';
      }
    }
    identityError.value = '';
  } catch (e) {
    identityError.value = String((e as Error)?.message || e);
  }
}

async function runResolveIdentity() {
  identityError.value = '';
  try { resolveResult.value = await resolveIdentity(resolvePlatform.value, resolveUserId.value.trim(), resolveChatId.value.trim()); }
  catch (e) { identityError.value = String((e as Error)?.message || e); }
}

async function addUnknownCandidate() {
  identityError.value = '';
  try {
    await proposeIdentityMember(resolvePlatform.value, resolveUserId.value.trim(), resolveResult.value?.label || resolveUserId.value.trim());
    await loadIdentity();
  } catch (e) { identityError.value = String((e as Error)?.message || e); }
}

async function saveMemberIdentity() {
  identitySaving.value = 'member';
  identityError.value = '';
  try {
    await saveIdentityMember({
      id: memberId.value.trim(), label: memberLabel.value.trim(),
      platform: memberPlatform.value, userId: memberUserId.value.trim(),
      nickname: memberNickname.value.trim(),
      groupChatId: memberGroupChatId.value.trim(),
      groupAlias: memberGroupAlias.value.trim(),
      groupVisible: memberGroupVisible.value,
    });
    memberId.value = ''; memberLabel.value = ''; memberUserId.value = ''; memberNickname.value = '';
    memberGroupChatId.value = ''; memberGroupAlias.value = '';
    await loadIdentity();
  } catch (e) { identityError.value = String((e as Error)?.message || e); }
  finally { identitySaving.value = ''; }
}

async function deleteMemberIdentity(id: string) {
  identitySaving.value = id;
  identityError.value = '';
  try { await removeIdentityMember(id); await loadIdentity(); }
  catch (e) { identityError.value = String((e as Error)?.message || e); }
  finally { identitySaving.value = ''; }
}

async function actIdentity(id: string, action: 'approve' | 'reject' | 'split') {
  identitySaving.value = id;
  identityError.value = '';
  try {
    const c = identityCandidates.value.find((x) => x.id === id);
    let ownerConfirm = false;
    if (action === 'approve') {
      if (c && (c.members || []).some((m) => !String(m.nickname || m.realName || '').trim())) {
        identityError.value = '每个账号至少填昵称或姓名，再确认身份';
        return;
      }
      if (c && c.target === 'owner') {
        if (!window.confirm('确认这是主人？此操作会改变 owner 根身份。')) return;
        ownerConfirm = true;
      }
    }
    if (c) await updateIdentityCandidate(c.id, c.members, c.aliases || [], String(c.members[0]?.realName || c.members[0]?.nickname || '').trim());
    await decideIdentity(id, action, '', ownerConfirm);
    await loadIdentity();
  } catch (e) {
    identityError.value = String((e as Error)?.message || e);
  } finally {
    identitySaving.value = '';
  }
}

async function reopenIdentityCard(id: string) {
  identitySaving.value = id;
  identityError.value = '';
  try {
    await reopenIdentity(id);
    await loadIdentity();
  } catch (e) {
    identityError.value = String((e as Error)?.message || e);
  } finally {
    identitySaving.value = '';
  }
}

async function saveIdentityNames(c: { id: string; members: Array<{ platform: 'qq' | 'wechat'; userId: string; nickname?: string; realName?: string; displayName?: string }>; aliases?: string[] }) {
  identitySaving.value = c.id;
  identityError.value = '';
  try {
    if ((c.members || []).some((m) => !String(m.nickname || m.realName || '').trim())) {
      identityError.value = '每个账号至少填昵称或姓名';
      return;
    }
    await updateIdentityCandidate(c.id, c.members, c.aliases || [], String(c.members[0]?.realName || c.members[0]?.nickname || '').trim());
    await loadIdentity();
  } catch (e) {
    identityError.value = String((e as Error)?.message || e);
  } finally {
    identitySaving.value = '';
  }
}

async function loadFacts() {
  factError.value = '';
  try {
    const asOf = factAsOf.value ? new Date(factAsOf.value).getTime() : 0;
  const d = await fetchFacts(factScope.value.trim() || 'gui:whale', factQuery.value.trim(), factPage.value, factPageSize, Number.isFinite(asOf) ? asOf : 0);
    facts.value = d.items || [];
    factTotal.value = d.total || 0;
    if (!facts.value.length && factPage.value > 1) {
      factPage.value -= 1;
      return loadFacts();
    }
    const c = await fetchCorrections();
    corrections.value = (c.candidates || []).filter((x) => x.status === 'pending');
    const f = await fetchConflicts();
    conflicts.value = (f.candidates || []).filter((x) => x.status === 'pending');
  } catch (e) {
    factError.value = String((e as Error)?.message || e);
  }
}

function searchFacts() {
  factPage.value = 1;
  return loadFacts();
}

async function searchProvenance() {
  const q = provenanceQuery.value.trim();
  provenanceError.value = '';
  provenanceItems.value = [];
  if (!q) return;
  provenanceLoading.value = true;
  try {
    const d = await fetchProvenance(q);
    provenanceItems.value = d.items || [];
  } catch (e) {
    provenanceError.value = String((e as Error)?.message || e);
  } finally {
    provenanceLoading.value = false;
  }
}

async function actCorrection(id: string, action: 'approve' | 'reject') {
  factSaving.value = id;
  correctionError.value = '';
  try {
    await decideCorrection(id, action);
    await loadFacts();
  } catch (e) {
    correctionError.value = String((e as Error)?.message || e);
  } finally {
    factSaving.value = '';
  }
}

async function actConflict(id: string, action: 'approve' | 'reject') {
  factSaving.value = id;
  correctionError.value = '';
  try {
    await decideConflict(id, action);
    await loadFacts();
  } catch (e) {
    correctionError.value = String((e as Error)?.message || e);
  } finally {
    factSaving.value = '';
  }
}

async function saveFactRow(f: FactEntry) {
  factSaving.value = f.id;
  factError.value = '';
  try {
    await saveFact(factScope.value.trim() || 'gui:whale', f.id, {
      text: f.text, subjectId: f.subjectId, audience: f.audience, about: f.about,
    });
    await loadFacts();
  } catch (e) {
    factError.value = String((e as Error)?.message || e);
  } finally {
    factSaving.value = '';
  }
}

async function removeFactRow(f: FactEntry) {
  factSaving.value = f.id;
  factError.value = '';
  try {
    await removeFact(factScope.value.trim() || 'gui:whale', f.id);
    await loadFacts();
  } catch (e) {
    factError.value = String((e as Error)?.message || e);
  } finally {
    factSaving.value = '';
  }
}

async function refresh() {
  if (view.value === 'access') {
    await Promise.all([loadStatus(), loadAccess(), loadServices()]);
  } else if (view.value === 'slang') {
    await Promise.all([loadStatus(), loadSlang()]);
  } else if (view.value === 'identity') {
    await Promise.all([loadStatus(), loadIdentity()]);
  } else if (view.value === 'facts') {
    await Promise.all([loadStatus(), loadFacts()]);
  } else if (view.value === 'style') {
    await Promise.all([loadStatus(), loadStyle()]);
  } else if (view.value === 'model') {
    await loadModel();
  } else {
    await Promise.all([loadStatus(), loadLogs(), loadServices()]);
  }
}

async function loadStyle() {
  styleError.value = '';
  try { styleData.value = await fetchStyle(); }
  catch (e) { styleError.value = String((e as Error)?.message || e); }
}

async function submitStyleFeedback() {
  styleSaving.value = true;
  styleError.value = '';
  try {
    await addStyleFeedback({ text: styleReply.value.trim(), score: styleScore.value, reason: styleReason.value.trim() });
    styleReply.value = '';
    styleReason.value = '';
    await loadStyle();
  } catch (e) { styleError.value = String((e as Error)?.message || e); }
  finally { styleSaving.value = false; }
}

async function submitStyleCorpus() {
  styleSaving.value = true;
  styleError.value = '';
  try {
    await addStyleCorpus({ text: styleCorpusText.value.trim(), kind: styleCorpusKind.value });
    styleCorpusText.value = '';
    await loadStyle();
  } catch (e) { styleError.value = String((e as Error)?.message || e); }
  finally { styleSaving.value = false; }
}

async function runStyleAction(action: 'learn' | 'apply' | 'undo') {
  styleSaving.value = true;
  styleError.value = '';
  try {
    const d = await styleAction(action);
    await loadStyle();
  } catch (e) { styleError.value = String((e as Error)?.message || e); }
  finally { styleSaving.value = false; }
}

async function loadModel() {
  modelError.value = '';
  try {
    modelData.value = await fetchModel();
    modelProvider.value = modelData.value.settings.provider || modelData.value.current?.provider || '';
    const p = modelData.value.providers.find((x) => x.id === modelProvider.value);
    modelBaseUrl.value = modelData.value.settings.baseUrl || p?.baseUrl || '';
    modelName.value = modelData.value.settings.model || p?.model || '';
    const j = (modelData.value as any).judge || {};
    judgeProvider.value = j.provider || 'zhipu';
    judgeBaseUrl.value = j.baseUrl || 'https://open.bigmodel.cn/api/paas/v4';
    judgeName.value = j.model || 'glm-4-flash';
    judgeTimeout.value = Number(j.timeoutMs) || 8000;
  } catch (e) { modelError.value = String((e as Error)?.message || e); }
}

function chooseModelProvider() {
  const p = modelData.value?.providers.find((x) => x.id === modelProvider.value);
  if (!p) return;
  modelBaseUrl.value = p.baseUrl;
  modelName.value = p.model;
}

async function saveModelSettings() {
  modelSaving.value = true;
  modelError.value = '';
  try {
    await saveModel({ provider: modelProvider.value, baseUrl: modelBaseUrl.value.trim(), model: modelName.value.trim(), apiKey: modelKey.value.trim() });
    modelKey.value = '';
    await loadModel();
  } catch (e) { modelError.value = String((e as Error)?.message || e); }
  finally { modelSaving.value = false; }
}

function chooseJudgeProvider() {
  const p = modelData.value?.providers.find((x) => x.id === judgeProvider.value);
  if (!p) return;
  judgeBaseUrl.value = p.baseUrl;
  judgeName.value = p.model;
}

async function saveJudgeSettings() {
  judgeSaving.value = true;
  modelError.value = '';
  try {
    await saveJudgeModel({ provider: judgeProvider.value, baseUrl: judgeBaseUrl.value.trim(), model: judgeName.value.trim(), apiKey: judgeKey.value.trim(), timeoutMs: Number(judgeTimeout.value) || 8000 });
    judgeKey.value = '';
    await loadModel();
  } catch (e) { modelError.value = String((e as Error)?.message || e); }
  finally { judgeSaving.value = false; }
}

async function switchView(next: 'monitor' | 'access' | 'slang' | 'identity' | 'facts' | 'style' | 'model') {
  view.value = next;
  await refresh();
}

onMounted(async () => {
  await refresh();
  timer = window.setInterval(() => {
    if (!document.hidden) { void loadStatus(); void loadServices(); }
  }, 5000);
});

onUnmounted(() => {
  if (timer) window.clearInterval(timer);
});
</script>

<template>
  <NConfigProvider :theme="theme">
    <NGlobalStyle />
    <main class="page">
      <header class="header">
        <div>
          <h1 class="title">鲸鲸控制台</h1>
          <p class="subtitle">{{ view === 'monitor' ? '监控' : view === 'access' ? '多端接入' : view === 'slang' ? '共享黑话库' : view === 'identity' ? '身份审核' : view === 'style' ? '说话风格' : '长期记忆' }} · {{ loading ? '刷新中…' : '自动刷新 5s' }}</p>
        </div>
        <div class="header-actions">
          <NButton size="small" :type="view === 'monitor' ? 'primary' : 'default'" @click="switchView('monitor')">监控</NButton>
          <NButton size="small" :type="view === 'access' ? 'primary' : 'default'" @click="switchView('access')">接入</NButton>
          <NButton size="small" :type="view === 'slang' ? 'primary' : 'default'" @click="switchView('slang')">黑话</NButton>
          <NButton size="small" :type="view === 'identity' ? 'primary' : 'default'" @click="switchView('identity')">身份</NButton>
          <NButton size="small" :type="view === 'facts' ? 'primary' : 'default'" @click="switchView('facts')">记忆</NButton>
          <NButton size="small" :type="view === 'style' ? 'primary' : 'default'" @click="switchView('style')">风格</NButton>
          <NButton size="small" :type="view === 'model' ? 'primary' : 'default'" @click="switchView('model')">模型</NButton>
          <a class="link" :href="status?.links.snowluma || 'http://127.0.0.1:5099'" target="_blank" rel="noreferrer noopener">打开 SnowLuma 控制台</a>
          <NButton size="small" type="primary" :loading="loading" @click="refresh">刷新</NButton>
        </div>
      </header>

      <p v-if="error" class="empty">状态读取失败：{{ error }}</p>
      <p v-if="serviceError" class="empty">服务操作失败：{{ serviceError }}</p>

      <section v-if="view === 'identity'" class="grid">
        <article class="card wide">
          <p class="card-title">身份解析预览</p>
          <p class="meta">用一条真实账号试算：她会把这个 sender 认成谁。只读，不写身份。</p>
          <div class="identity-form">
            <label class="identity-field"><span>平台</span>
              <select v-model="resolvePlatform" class="text-input"><option value="qq">QQ</option><option value="wechat">微信</option></select>
            </label>
            <label class="identity-field"><span>账号 ID</span>
              <input v-model="resolveUserId" class="text-input" placeholder="QQ号 / wxid" />
              <small>平台稳定 ID，不是昵称</small>
            </label>
            <label class="identity-field"><span>群 chatId（可选）</span>
              <input v-model="resolveChatId" class="text-input" placeholder="QQ群号 / 微信群 room id" />
              <small>填了才检查该群的特殊昵称/可见性</small>
            </label>
            <label class="identity-field"><span>&nbsp;</span>
              <NButton size="small" @click="runResolveIdentity">解析</NButton>
            </label>
          </div>
          <p v-if="resolveResult" class="meta">
            {{ resolveResult.known ? '已知：' + resolveResult.label + '（' + resolveResult.role + '）' : '未知/不可见：' + resolveResult.role }}
            <NButton v-if="!resolveResult.known && resolveResult.role === 'unknown'" size="tiny" @click="addUnknownCandidate">加入候选</NButton>
          </p>

          <p class="card-title">群成员身份</p>
          <p class="meta">owner/whale/relationship 只读。member 批准后，adapter 下一条群消息即可识别；未知账号不会自动升 owner。</p>
          <div v-for="m in Object.values(identity?.identities || {}).filter((x) => !['owner', 'whale', 'relationship:owner'].includes(x.id))" :key="m.id" class="identity-card">
            <p><NTag size="small" type="info">{{ m.label }}</NTag> <span class="meta">内部 ID：{{ m.id }}</span></p>
            <p class="meta">{{ (m.members || []).map((x) => x.platform + ':' + x.userId + (x.nickname ? '（' + x.nickname + '）' : '')).join('；') }}</p>
            <NButton size="small" type="error" ghost :loading="identitySaving === m.id" @click="deleteMemberIdentity(m.id)">删除</NButton>
          </div>
          <div class="identity-form">
            <label class="identity-field"><span>身份 ID</span>
              <input v-model="memberId" class="text-input" placeholder="person_zhang" />
              <small>小写英文，内部唯一；同一个 ID 再保存就是更新</small>
            </label>
            <label class="identity-field"><span>显示名</span>
              <input v-model="memberLabel" class="text-input" placeholder="张三" />
              <small>你希望她怎么称呼这个人</small>
            </label>
            <label class="identity-field"><span>平台</span>
              <select v-model="memberPlatform" class="text-input"><option value="qq">QQ</option><option value="wechat">微信</option></select>
            </label>
            <label class="identity-field"><span>账号 ID</span>
              <input v-model="memberUserId" class="text-input" placeholder="QQ号 / wxid" />
              <small>稳定 ID；不要填昵称</small>
            </label>
            <label class="identity-field"><span>当前昵称</span>
              <input v-model="memberNickname" class="text-input" placeholder="小张" />
              <small>群里现在叫什么，可空</small>
            </label>
            <label class="identity-field"><span>群 chatId（可选）</span>
              <input v-model="memberGroupChatId" class="text-input" placeholder="QQ群号 / 微信群 room id" />
              <small>只在某个群用特殊称呼时填</small>
            </label>
            <label class="identity-field"><span>该群显示名（可选）</span>
              <input v-model="memberGroupAlias" class="text-input" placeholder="这个群里叫小张" />
              <small>只影响这个群</small>
            </label>
            <label class="identity-field"><span>该群是否标注</span>
              <label class="meta"><input v-model="memberGroupVisible" type="checkbox" /> 在该群显示身份</label>
              <small>取消勾选：这个群不标身份，但仍保留账号记录</small>
            </label>
            <label class="identity-field"><span>&nbsp;</span>
              <NButton size="small" type="primary" :loading="identitySaving === 'member'" @click="saveMemberIdentity">新增 / 更新 member</NButton>
            </label>
          </div>

          <p class="card-title">待审核身份候选</p>
          <p class="meta">模型只能提出候选；确认后才合并身份并重绑事实。证据是触发候选的群内原话。</p>
          <p v-if="identityError" class="empty">身份读取失败：{{ identityError }}</p>
          <p v-if="!pendingIdentities.length" class="empty">暂无待审身份候选。</p>
          <div v-for="c in pendingIdentities" :key="c.id" class="identity-card">
            <p>
              <NTag :type="c.status === 'pending' ? 'warning' : c.status === 'approved' ? 'success' : 'default'" size="small">{{ identityStatusLabels[c.status] }}</NTag>
              <strong class="identity-label">{{ c.label || '未命名' }}</strong>
              <span class="meta"> 置信度 {{ Math.round((c.confidence || 0) * 100) }}% · {{ proposedByLabel(c.proposedBy) }}</span>
              <span class="meta"> 目标：{{ c.target === 'owner' ? '主人根身份（危险）' : (c.target === 'member' ? '普通成员' : c.target) }}</span>
            </p>
            <p class="identity-members">
              <span v-for="m in c.members" :key="m.platform + m.userId" class="identity-member">
                <span class="identity-account">{{ platformLabel(m.platform) }} · {{ m.nickname || c.label || '未命名' }}</span>
                <label class="identity-name-field">
                  <span>昵称</span>
                  <input v-model="m.nickname" class="text-input identity-name-input" :disabled="c.status !== 'pending'" />
                </label>
                <label class="identity-name-field">
                  <span>姓名</span>
                  <input v-model="m.realName" class="text-input identity-name-input" :disabled="c.status !== 'pending'" />
                </label>
              </span>
            </p>
            <p class="meta">证据：{{ (c.evidence || []).map((e) => e.text).filter(Boolean).join(' / ') || '—' }}</p>
            <p class="meta">影响事实 {{ (c.affectedFacts || []).length }} 条</p>
            <p v-for="f in (c.affectedFacts || []).slice(0, 3)" :key="f.id" class="identity-fact">· {{ f.text }}</p>
            <div class="identity-actions">
              <template v-if="c.status === 'pending'">
                <NButton size="small" :loading="identitySaving === c.id" @click="saveIdentityNames(c)">保存昵称</NButton>
                <NButton size="small" type="primary" :loading="identitySaving === c.id" @click="actIdentity(c.id, 'approve')">{{ c.target === 'owner' ? '确认合并到主人' : '确认身份' }}</NButton>
                <NButton size="small" :loading="identitySaving === c.id" @click="actIdentity(c.id, 'reject')">{{ c.target === 'owner' ? '不是同一人' : '不是此人' }}</NButton>
                <NButton v-if="c.target === 'owner'" size="small" :loading="identitySaving === c.id" @click="actIdentity(c.id, 'split')">拆分</NButton>
              </template>
              <NButton v-else size="small" :loading="identitySaving === c.id" @click="reopenIdentityCard(c.id)">重新打开</NButton>
            </div>
          </div>
        </article>
      </section>

      <section v-if="view === 'style'" class="grid">
        <article class="card wide">
          <p class="card-title">说话风格学习</p>
          <p class="meta">只选好/坏，不写原因；系统自动从 episode 配前一句。学习只生成候选，不会自动生效。</p>
          <div class="header-actions">
            <NButton size="small" type="primary" :loading="styleSaving" @click="runStyleAction('learn')">生成候选</NButton>
            <NButton size="small" :loading="styleSaving" @click="runStyleAction('apply')">应用候选</NButton>
            <NButton size="small" :loading="styleSaving" @click="runStyleAction('undo')">回滚</NButton>
          </div>
          <p v-if="styleError" class="empty">风格操作失败：{{ styleError }}</p>
          <p v-if="styleData" class="meta">
            反馈 {{ styleData.stats.feedback }}（高 {{ styleData.stats.high }} / 低 {{ styleData.stats.low }}）
            · 语料 {{ styleData.stats.corpus }} · 已应用 v{{ styleData.stats.version }}
            · 候选 {{ styleData.stats.candidate ? '有' : '无' }}
          </p>
          <div v-if="styleData?.candidate" class="identity-card">
            <p><NTag type="warning" size="small">候选 v{{ styleData.candidate.version }}</NTag></p>
            <p class="meta">styleCard</p>
            <p v-for="x in styleData.candidate.styleCard || []" :key="x" class="meta">- {{ x }}</p>
            <p class="meta">不要</p>
            <p v-for="x in styleData.candidate.negativeRules || []" :key="x" class="meta">- {{ x }}</p>
            <p class="meta">例子 {{ (styleData.candidate.exemplars || []).length }} 组</p>
          </div>
          <div v-if="styleData?.learnt?.styleCard?.length" class="identity-card">
            <p><NTag type="success" size="small">已应用 v{{ styleData.learnt.version }}</NTag></p>
            <p v-for="x in styleData.learnt.styleCard" :key="x" class="meta">- {{ x }}</p>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">录入一条她的回复</p>
          <p class="meta">前一句会自动配；配不到会标 missing，不阻塞。原因可以留空。</p>
          <textarea v-model="styleReply" class="persona-input" rows="3" placeholder="她对你说的话" />
          <div class="header-actions">
            <select v-model.number="styleScore" class="text-input">
              <option :value="5">5 很好</option>
              <option :value="4">4 不错</option>
              <option :value="3">3 一般</option>
              <option :value="2">2 不太行</option>
              <option :value="1">1 很怪</option>
            </select>
            <input v-model="styleReason" class="text-input" placeholder="原因（可空：太完整/总结腔/客服腔）" />
            <NButton size="small" type="primary" :loading="styleSaving" @click="submitStyleFeedback">记录</NButton>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">喂语料</p>
          <textarea v-model="styleCorpusText" class="persona-input" rows="3" placeholder="一句你觉得像人/不像人的话" />
          <div class="header-actions">
            <select v-model="styleCorpusKind" class="text-input">
              <option value="positive">正例</option>
              <option value="bad">反例</option>
            </select>
            <NButton size="small" type="primary" :loading="styleSaving" @click="submitStyleCorpus">加入语料</NButton>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">最近反馈</p>
          <p v-for="f in (styleData?.feedback || []).slice(-10).reverse()" :key="f.id" class="meta">
            {{ f.score }} 分 · {{ f.text }} · 前一句：{{ f.context || '（未配到）' }} · {{ f.pairing || '' }}
          </p>
        </article>

        <article class="card wide">
          <p class="card-title">语料</p>
          <p v-for="c in (styleData?.corpus || []).slice(-10).reverse()" :key="c.id" class="meta">
            {{ c.kind === 'bad' ? '反例' : '正例' }} · {{ c.text }} · 前一句：{{ c.context || '（未配到）' }}
          </p>
        </article>
      </section>

      <section v-if="view === 'model'" class="grid">
        <article class="card wide">
          <p class="card-title">模型服务</p>
          <p class="meta">只影响 careLlm（风格学习、群聊 judge、黑话、主动关心）；主聊天模型不动。CFFF 仅校园网，Key 由用户自己填。</p>
          <p v-if="modelError" class="empty">模型设置失败：{{ modelError }}</p>
          <p v-if="modelData?.current" class="meta">
            当前：{{ modelData.current.providerLabel }} · {{ modelData.current.model }} · key {{ modelData.current.keyMasked || '未填' }}
          </p>
          <div class="header-actions">
            <select v-model="modelProvider" class="text-input" @change="chooseModelProvider">
              <option v-for="p in modelData?.providers || []" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select>
            <input v-model="modelBaseUrl" class="text-input" placeholder="Base URL" />
            <input v-model="modelName" class="text-input" placeholder="模型 id" />
            <input v-model="modelKey" class="text-input" type="password" placeholder="API Key（留空不修改）" />
            <NButton size="small" type="primary" :loading="modelSaving" @click="saveModelSettings">保存并生效</NButton>
          </div>
          <p class="meta">{{ modelData?.providers.find((p) => p.id === modelProvider)?.hint || '' }}</p>
        </article>
        <article class="card wide">
          <p class="card-title">Judge 模型（群聊判断/黑话提取）</p>
          <p class="meta">独立于 careLlm；默认智谱 GLM-4-Flash 免费。没配 Key 时回退 careLlm。</p>
          <div class="header-actions">
            <select v-model="judgeProvider" class="text-input" @change="chooseJudgeProvider">
              <option v-for="p in modelData?.providers || []" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select>
            <input v-model="judgeBaseUrl" class="text-input" placeholder="Base URL" />
            <input v-model="judgeName" class="text-input" placeholder="模型 id" />
            <input v-model="judgeKey" class="text-input" type="password" placeholder="API Key（留空不修改）" />
            <input v-model="judgeTimeout" class="text-input" type="number" placeholder="timeout ms" />
            <NButton size="small" type="primary" :loading="judgeSaving" @click="saveJudgeSettings">保存 judge</NButton>
          </div>
        </article>
      </section>

      <section v-if="view === 'facts'" class="grid">
        <article class="card full">
          <p class="card-title">长期记忆 fact 编辑</p>
          <p class="meta">只通过 memory-server 修改；保存后向量失效并重新计算。subjectId=关于谁，audience=谁能看；改错身份时两者一起改，或删除。</p>
          <p v-if="correctionError" class="empty">纠正候选操作失败：{{ correctionError }}</p>
          <div v-for="c in corrections" :key="c.id" class="identity-card">
            <p><NTag type="warning" size="small">待审纠正</NTag><span class="meta"> {{ scopeLabel(c.scope) }} · 置信 {{ Math.round((c.confidence || 0) * 100) }}%</span></p>
            <p class="meta">旧：{{ c.oldHint || '—' }}</p>
            <p class="meta">新：{{ c.newFact }}</p>
            <p class="meta">证据：{{ c.evidence || '—' }}</p>
            <p class="meta">确认后：作废旧事实并写入新事实；忽略只关闭候选。</p>
            <div class="identity-actions">
              <NButton size="small" type="primary" :loading="factSaving === c.id" @click="actCorrection(c.id, 'approve')">确认纠正</NButton>
              <NButton size="small" :loading="factSaving === c.id" @click="actCorrection(c.id, 'reject')">忽略</NButton>
            </div>
          </div>
          <div v-for="c in conflicts" :key="c.id" class="identity-card">
            <p><NTag type="warning" size="small">待审冲突</NTag><span class="meta"> {{ scopeLabel(c.scope) }} · {{ conflictRuleLabels[c.rule] || c.rule || '规则' }} · {{ conflictRelationLabels[c.relation] || c.relation || '待判断' }}</span></p>
            <p class="meta">旧：{{ c.oldText }}</p>
            <p class="meta">新：{{ c.newText }}</p>
            <p class="meta">理由：{{ c.reason || '—' }}</p>
            <p class="meta">确认后：新事实取代旧事实；拒绝保留旧事实。</p>
            <div class="identity-actions">
              <NButton size="small" type="primary" :loading="factSaving === c.id" @click="actConflict(c.id, 'approve')">新事实取代旧</NButton>
              <NButton size="small" :loading="factSaving === c.id" @click="actConflict(c.id, 'reject')">保留旧</NButton>
            </div>
          </div>
          <div class="header-actions">
            <input v-model="factScope" class="text-input" placeholder="scope，如 gui:whale" />
            <input v-model="factQuery" class="text-input" placeholder="搜索文字" @keyup.enter="loadFacts" />
            <input v-model="factAsOf" class="text-input" type="datetime-local" title="按该时间点查看事实（留空为当前）" />
            <NButton size="small" @click="searchFacts">查询</NButton>
            <span class="meta">共 {{ factTotal }} 条 · 第 {{ factPage }} 页</span>
          </div>
          <p v-if="factError" class="empty">记忆操作失败：{{ factError }}</p>
          <p v-if="!facts.length" class="empty">没有匹配的 active fact。</p>
          <div v-for="f in facts" :key="f.id" class="fact-card">
            <textarea v-model="f.text" class="persona-input fact-text" rows="2" />
            <div class="header-actions fact-fields">
              <label class="meta">关于谁（subjectId）
                <select v-model="f.subjectId" class="text-input">
                  <option value="">（未定）</option>
                  <option value="owner">owner</option>
                  <option value="whale">whale</option>
                  <option value="relationship:owner">relationship:owner</option>
                  <option value="group">group</option>
                  <option value="other">other</option>
                </select>
              </label>
              <label class="meta">谁能看（audience）
                <select v-model="f.audience" class="text-input">
                  <option value="scope">scope</option>
                  <option value="owner">owner</option>
                  <option value="self">self</option>
                </select>
              </label>
              <span class="meta">id {{ f.id }} · {{ f.state }}</span>
              <span v-if="f.episodeId" class="meta" :title="f.episodeId">来源 episode {{ f.episodeId }}</span>
              <span v-else-if="f.provenanceFrom" class="meta" :title="f.provenanceFrom">来源消息 {{ f.provenanceFrom }}</span>
              <NButton size="small" type="primary" :loading="factSaving === f.id" @click="saveFactRow(f)">保存</NButton>
              <NButton size="small" type="error" ghost :loading="factSaving === f.id" @click="removeFactRow(f)">删除</NButton>
            </div>
          </div>
          <div class="header-actions" style="margin-top: 12px">
            <NButton size="small" :disabled="factPage <= 1" @click="factPage -= 1; loadFacts()">上一页</NButton>
            <NButton size="small" :disabled="factPage * factPageSize >= factTotal" @click="factPage += 1; loadFacts()">下一页</NButton>
            <span class="meta">共 {{ factTotal }} 条 · 每页 {{ factPageSize }}</span>
          </div>
          <div class="header-actions" style="margin-top: 12px">
            <input v-model="provenanceQuery" class="text-input" placeholder="按消息 id 反向查 fact" @keyup.enter="searchProvenance" />
            <NButton size="small" :loading="provenanceLoading" @click="searchProvenance">查来源</NButton>
            <span class="meta" v-if="provenanceItems.length">命中 {{ provenanceItems.length }} 条 fact</span>
          </div>
          <p v-if="provenanceError" class="empty">溯源失败：{{ provenanceError }}</p>
          <div v-for="p in provenanceItems" :key="p.scope + ':' + p.id" class="identity-card">
            <p><NTag size="small">fact</NTag><span class="meta"> {{ p.scope }} · {{ p.id }}</span></p>
            <p class="meta">{{ p.text }}</p>
          </div>
        </article>
      </section>

      <section v-if="view === 'monitor'" class="grid">
        <article class="card wide">
          <p class="card-title">platform-adapter</p>
          <div class="metric">
            <span class="dot" :class="status?.adapter.ok ? 'ok' : 'bad'" />
            {{ status?.adapter.ok ? '正常' : '不可用' }}
          </div>
          <p class="meta">8788 · {{ status?.adapter.ok ? 'HTTP 200' : (status?.adapter.error || '连接失败') }}</p>
        </article>

        <article class="card wide">
          <p class="card-title">SnowLuma</p>
          <div class="metric">
            <span class="dot" :class="status?.snowluma.onebot ? 'ok' : 'bad'" />
            {{ status?.snowluma.onebot ? 'OneBot 在线' : 'OneBot 离线' }}
          </div>
          <p class="meta">
            WebUI {{ status?.snowluma.webui ? '在线' : '离线' }} ·
            <a class="link" :href="status?.links.snowluma || 'http://127.0.0.1:5099'" target="_blank" rel="noreferrer noopener">:5099</a>
          </p>
        </article>

        <article class="card wide">
          <p class="card-title">QQ transport-only</p>
          <div class="metric">
            <span class="dot" :class="qq?.connected ? 'ok' : qq?.starting ? 'bad' : 'bad'" />
            {{ qqLabel }}
            <NTag size="small" :type="qqTagType">{{ qq?.selfId || '未登录' }}</NTag>
          </div>
          <p class="meta">
            {{ qq?.nickname || 'SnowLuma 个人号' }} · 最后入站 {{ ago(qq?.lastInboundAt) }} · 最后出站 {{ ago(qq?.lastOutboundAt) }}
          </p>
          <p v-if="qq?.lastError" class="meta">最近错误：{{ qq.lastError }}</p>
          <div class="header-actions" style="margin-top: 10px">
            <NButton
              size="small"
              type="primary"
              :disabled="!services?.snowluma.onebot || services?.qqTransport.running"
              :loading="starting === 'qq-transport'"
              @click="startOne('qq-transport')"
            >启动 QQ transport</NButton>
            <NButton
              size="small"
              type="error"
              :disabled="!services?.qqTransport.running"
              :loading="stopping === 'qq-transport'"
              @click="stopOne('qq-transport')"
            >停止 QQ transport</NButton>
            <span class="meta">{{ services?.qqTransport.running ? '进程已在运行' : services?.snowluma.onebot ? 'OneBot 在线，可以启动' : '等待 OneBot 3000/3001' }}</span>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">微信 bridge</p>
          <div class="metric">
            <span class="dot" :class="status?.wechat.alive ? 'ok' : 'bad'" />
            {{ status?.wechat.alive ? '进程在线' : '进程离线' }}
          </div>
          <p class="meta">PID {{ status?.wechat.pid || '—' }} · ready {{ status?.wechat.readyAt || '—' }}</p>
          <label class="check-row">
            <input v-model="bridgeConfirmed" type="checkbox" />
            已只保留机器人号窗口
          </label>
          <div class="header-actions" style="margin-top: 10px">
            <NButton
              size="small"
              type="primary"
              :disabled="!bridgeConfirmed || services?.wechatBridge.running"
              :loading="starting === 'wechat-bridge'"
              @click="startOne('wechat-bridge')"
            >启动微信 bridge</NButton>
            <NButton
              size="small"
              type="error"
              :disabled="!services?.wechatBridge.running"
              :loading="stopping === 'wechat-bridge'"
              @click="stopOne('wechat-bridge')"
            >停止微信 bridge</NButton>
            <span v-if="services?.wechatBridge.stopFlag" class="meta">当前被 stop flag 挂起</span>
            <span v-else-if="services?.wechatBridge.running" class="meta">进程已在运行</span>
          </div>
        </article>

        <article class="card full">
          <p class="card-title">端口</p>
          <div class="ports">
            <span v-for="p in status?.ports || []" :key="p.port" class="port">
              <span class="dot" :class="p.ok ? 'ok' : 'bad'" />
              {{ p.name }} :{{ p.port }}
            </span>
          </div>
          <p class="meta">最后刷新 {{ fmt(status?.at) }}</p>
        </article>

        <article class="card full">
          <p class="card-title">日志</p>
          <div class="header-actions" style="margin-bottom: 10px">
            <NButton
              v-for="s in sources"
              :key="s.id"
              size="small"
              :type="logSource === s.id ? 'primary' : 'default'"
              @click="selectSource(s.id)"
            >{{ s.label }}</NButton>
            <NButton size="small" @click="loadLogs">重新读取</NButton>
          </div>
          <div v-if="logs.length" class="logs">{{ logs.join('\n') }}</div>
          <p v-else class="empty">暂无日志。</p>
        </article>
      </section>

      <section v-else-if="view === 'slang'" class="grid">
        <article class="card full">
          <p class="card-title">共享黑话库</p>
          <p class="meta">QQ / 微信共用一个库；候选由两端群消息提取，只有你确认后才会进入 prompt。</p>
          <p class="meta" v-if="slang">候选 {{ slang.stats.byStatus.candidate || 0 }} · 已确认 {{ slang.stats.byStatus.confirmed || 0 }} · 已拒绝 {{ slang.stats.byStatus.rejected || 0 }}</p>
          <div class="header-actions" style="margin-bottom: 12px">
            <NButton v-for="s in slangStatuses" :key="s" size="small"
              :type="slangStatus === s ? 'primary' : 'default'" @click="slangStatus = s">{{ slangStatusLabels[s] }}</NButton>
            <span class="meta">平台</span>
            <NButton v-for="p in slangPlatforms" :key="p" size="small"
              :type="slangPlatform === p ? 'primary' : 'default'" @click="slangPlatform = p">{{ p }}</NButton>
            <NButton size="small" @click="loadSlang">刷新</NButton>
          </div>
          <p v-if="slangError" class="empty">黑话库操作失败：{{ slangError }}</p>
          <div class="header-actions" style="margin-bottom: 12px">
            <input v-model="newSlangContent" class="text-input" placeholder="词 / 梗" />
            <input v-model="newSlangMeaning" class="text-input" placeholder="含义" />
            <select v-model="newSlangPlatform" class="text-input">
              <option value="global">global</option>
              <option value="qq">qq</option>
              <option value="wechat">wechat</option>
            </select>
            <NButton size="small" type="primary" :loading="slangSaving === 'new'" @click="addSlang">手动添加（已确认）</NButton>
          </div>
          <div class="list">
            <div v-for="e in slangRows" :key="e.id" class="list-row">
              <span style="min-width: 180px">
                <strong>{{ e.content }}</strong>
                <span class="meta"> · {{ e.platform }} / {{ e.scope }} · {{ e.status }}</span>
              </span>
              <span class="meta" style="flex: 1">{{ e.meaning || '（无含义）' }}</span>
              <span class="meta">{{ e.source }} · ×{{ e.count }}</span>
              <NButton v-if="e.status !== 'confirmed'" size="tiny" type="primary" ghost :loading="slangSaving === e.id" @click="setSlangStatus(e.id, 'confirmed')">确认</NButton>
              <NButton v-if="e.status !== 'rejected'" size="tiny" type="error" ghost :loading="slangSaving === e.id" @click="setSlangStatus(e.id, 'rejected')">拒绝</NButton>
              <NButton size="tiny" type="error" :loading="slangSaving === e.id" @click="removeSlang(e.id)">删除</NButton>
            </div>
            <p v-if="!slangRows.length" class="empty">没有符合筛选条件的词条。</p>
          </div>
        </article>
      </section>

      <section v-else-if="view === 'access'" class="grid">
        <article class="card full">
          <p class="card-title">平台接入</p>
          <div class="header-actions" style="margin-bottom: 12px">
            <NButton size="small" :type="accessPlatform === 'qq' ? 'primary' : 'default'" @click="accessPlatform = 'qq'">QQ</NButton>
            <NButton size="small" :type="accessPlatform === 'wechat' ? 'primary' : 'default'" @click="accessPlatform = 'wechat'">微信</NButton>
            <NButton size="small" type="primary" :loading="saving" @click="saveCurrentAccess">保存</NButton>
            <NTag size="small" :type="online[accessPlatform] ? 'success' : 'error'">{{ online[accessPlatform] ? '在线' : '离线' }}</NTag>
            <NButton size="small" :type="online[accessPlatform] ? 'error' : 'success'" ghost @click="toggleOnline(accessPlatform)">
              {{ online[accessPlatform] ? '下线' : '上线' }}
            </NButton>
          </div>
          <p v-if="accessError" class="empty">读取/保存失败：{{ accessError }}</p>
          <p class="meta">只有 allowlist 里的会话会进入 adapter；未批准会话只显示在下面。</p>
          <label v-if="accessPlatform === 'qq'" class="check-row">
            <input v-model="platformAccess.allowAllGroups" type="checkbox" />
            允许所有群（危险，SnowLuma 会收到账号全部群消息）
          </label>
          <div v-if="accessPlatform === 'qq'" class="header-actions" style="margin-top: 10px">
            <span class="meta">主人 QQ（共用微信主人记忆）</span>
            <input v-model="platformAccess.owner" class="text-input" placeholder="QQ 号" />
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">允许的群</p>
          <div class="list">
            <div v-for="id in platformAccess.groups" :key="id" class="list-row">
              <code>{{ id }}</code>
              <NButton size="tiny" type="error" ghost @click="removeGroup(id)">移除</NButton>
            </div>
            <p v-if="!platformAccess.groups.length" class="empty">还没有允许的群。</p>
          </div>
          <div class="header-actions" style="margin-top: 12px">
            <input v-model="newGroup" class="text-input" placeholder="群号" @keyup.enter="addGroup" />
            <NButton size="small" @click="addGroup">添加</NButton>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">允许的私聊</p>
          <div class="list">
            <div v-for="id in platformAccess.privates" :key="id" class="list-row">
              <code>{{ id }}</code>
              <NButton size="tiny" type="error" ghost @click="removePrivate(id)">移除</NButton>
            </div>
            <p v-if="!platformAccess.privates.length" class="empty">还没有允许的私聊。</p>
          </div>
          <div class="header-actions" style="margin-top: 12px">
            <input v-model="newPrivate" class="text-input" placeholder="QQ 号 / wxid" @keyup.enter="addPrivate" />
            <NButton size="small" @click="addPrivate">添加</NButton>
          </div>
        </article>

        <article class="card full">
          <p class="card-title">全局人设</p>
          <p class="meta">影响微信和 QQ；保存前会自动备份。只改人设正文，运行规则段落保留。</p>
          <textarea v-model="persona" class="persona-input" rows="9" spellcheck="false" />
          <div class="header-actions" style="margin-top: 10px">
            <NButton size="small" type="primary" :loading="personaSaving" @click="savePersonaText">保存人设</NButton>
            <span class="meta">{{ persona.length }} 字符</span>
          </div>
        </article>

        <article class="card full">
          <p class="card-title">待批准：群</p>
          <div v-if="pendingGroups.length" class="list">
            <div v-for="g in pendingGroups" :key="g.id" class="list-row">
              <span><strong>{{ g.name }}</strong> <code>{{ g.id }}</code></span>
              <span class="meta">最后 {{ ago(g.lastAt) }} · {{ g.count }} 条</span>
              <NButton size="tiny" type="primary" @click="approveGroup(g.id)">允许</NButton>
            </div>
          </div>
          <p v-else class="empty">暂无待批准群。transport 收到未授权群消息后会出现在这里。</p>
        </article>

        <article class="card full">
          <p class="card-title">待批准：私聊</p>
          <div v-if="pendingPrivates.length" class="list">
            <div v-for="p in pendingPrivates" :key="p.id" class="list-row">
              <span><strong>{{ p.name }}</strong> <code>{{ p.id }}</code></span>
              <span class="meta">最后 {{ ago(p.lastAt) }} · {{ p.count }} 条</span>
              <NButton size="tiny" type="primary" @click="approvePrivate(p.id)">允许</NButton>
            </div>
          </div>
          <p v-else class="empty">暂无待批准私聊。</p>
        </article>
      </section>
    </main>
  </NConfigProvider>
</template>
