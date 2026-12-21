<script setup lang="ts">
import Glossary from './Glossary.vue';
import { bridgeDisplay } from './bridge-status.js';
import TracePanel from './TracePanel.vue';
import ReplyPicker from './ReplyPicker.vue';
import StyleReview from './StyleReview.vue';
import FactRow from './FactRow.vue';
import ConsoleShell from './ConsoleShell.vue';
import GroupRules from './GroupRules.vue';
import Members from './Members.vue';
import { computed, watch, onMounted, onUnmounted, ref } from 'vue';
import { darkTheme, NButton, NConfigProvider, NGlobalStyle, NModal, NInput, NTag, useOsTheme } from 'naive-ui';
import { fetchAccess, fetchIdentity, decideIdentity, reopenIdentity, updateIdentityCandidate, validateGroups, resolveIdentity, proposeIdentityMember, fetchFacts, fetchProvenance, saveFact, removeFact, fetchCorrections, decideCorrection, fetchConflicts, decideConflict, fetchStyle, addStyleFeedback, addStyleCorpus, styleAction, fetchModel, saveModel, saveJudgeModel, fetchLogs, fetchOnline, fetchPersona, fetchSeen, fetchSlang, fetchStatus, saveAccess, saveOnline, savePersona, saveSlangEntry, startConsoleService, stopConsoleService, updateSlangEntry, deleteSlangEntry, type AccessResponse, type ConflictCandidate, type CorrectionCandidate, type FactEntry, type IdentityState, type ModelState, type OnlineState, type SeenResponse, type SlangResponse, type StyleState, type Status } from './api';

const osTheme = useOsTheme();
const theme = computed(() => (osTheme.value === 'dark' ? darkTheme : null));

const status = ref<Status | null>(null);
const success = ref('');
let toastTimer: number;
function notifySaved(message: string) {
  success.value = message;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { success.value = ''; }, 3200);
}
const error = ref('');
const services = computed(() => status.value?.services ?? null);
const wx = computed(() => services.value?.wechatBridge);
const serviceError = ref('');
const starting = ref('');
const stopping = ref('');
const bridgeConfirmed = ref(false);
const logs = ref<string[]>([]);
const logFilter = ref('');
const shownLogs = computed(() => logs.value.filter(line => line.toLowerCase().includes(logFilter.value.toLowerCase().trim())));
let logRequest = 0;
const logSource = ref('adapter');
const loading = ref(false);
let timer: number | undefined;

const traceRefresh = ref(0);
const view = ref<'trace' | 'monitor' | 'access' | 'slang' | 'identity' | 'facts' | 'style' | 'model'>('monitor');
const identity = ref<IdentityState | null>(null);
const identityError = ref('');
const identitySaving = ref('');
const identityCandidates = computed(() => identity.value?.candidates || []);
const pendingIdentities = computed(() => identityCandidates.value.filter((c) => c.status === 'pending'));
const identityTab = ref('members');
const reviewMode = ref('pending');
const reviewSearch = ref('');
const reviewRows = computed(() => identityCandidates.value.filter(c =>
  (reviewMode.value === 'pending') === (c.status === 'pending') &&
  [c.label, ...c.members.flatMap(m => [m.nickname, m.realName, m.userId])].some(v => v?.toLowerCase().includes(reviewSearch.value.toLowerCase().trim()))));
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
const scopeOptions = ref(['gui:whale','self:whale']);
async function loadScopes() {
  try {
    const { access } = await fetchAccess();
    const all = new Set(['gui:whale','self:whale']);
    for (const platform of ['qq','wechat'] as const) {
      const p = access[platform];
      for (const id of p.groups) all.add(platform + ':g:' + id);
      for (const id of p.privates) if (id !== p.owner) all.add(platform + ':u:' + id);
    }
    scopeOptions.value = [...all];
  } catch { /* Manual scope input remains available when the adapter is offline. */ }
}
const factScope = ref('gui:whale');
const factQuery = ref('');
const factAsOf = ref('');
const facts = ref<FactEntry[]>([]);
const factTotal = ref(0);
const factPage = ref(1);
const factPageSize = 20;
const factTab = ref('browse');
const editingFact = ref('');
const factBusy = ref(false);
let factRequest = 0;
const resultFilter = ref({scope:'gui:whale', q:'', date:''});
const queryDirty = computed(() => factScope.value.trim() !== resultFilter.value.scope || factQuery.value.trim() !== resultFilter.value.q || factAsOf.value !== resultFilter.value.date);
const readOnlyFacts = computed(() => Boolean(resultFilter.value.date || queryDirty.value || factBusy.value || factError.value));
function traceFact(id:string) { provenanceQuery.value = id; factTab.value = 'source'; void searchProvenance(); }

const factError = ref('');
const factSaving = ref('');
const provenanceQuery = ref('');
const provenanceItems = ref<any[]>([]);
const provenanceError = ref('');
const provenanceLoading = ref(false);
const corrections = ref<CorrectionCandidate[]>([]);
const conflicts = ref<ConflictCandidate[]>([]);
const correctionError = ref('');
const replyRefresh = ref(0);
const styleData = ref<StyleState | null>(null);
const learning = ref(false);
const dialogOpen = ref(false);
const dialogTitle = ref('');
const dialogMessage = ref('');
function showFailure(title: string, message: string) {
  success.value = '';
  dialogTitle.value = title;
  dialogMessage.value = message;
  dialogOpen.value = true;
}
const styleSaving = ref(false);
const includeExamples = ref(false);
const styleReply = ref('');
const styleScore = ref(5);
const styleReason = ref('');
const styleCorpusText = ref('');
const styleCorpusKind = ref<'positive' | 'bad'>('positive');
const modelData = ref<ModelState | null>(null);
const modelSaving = ref(false);
const modelProvider = ref('');
const modelBaseUrl = ref('');
const modelName = ref('');
const judgeProvider = ref('zhipu');
const judgeBaseUrl = ref('https://open.bigmodel.cn/api/paas/v4');
const judgeName = ref('glm-4-flash');
const judgeTimeout = ref(8000);
const judgeSaving = ref(false);
const access = ref<AccessResponse | null>(null);
const seen = ref<SeenResponse | null>(null);
const accessPlatform = ref<'qq' | 'wechat'>('qq');
const online = ref<OnlineState>({ wechat: true, qq: true });
const accessError = ref('');
const saving = ref(false);
const persona = ref('');
const personaRevision = ref('');
const protectedText = ref('');
const personaSaving = ref(false);
const newGroup = ref('');
const newPrivate = ref('');
const slang = ref<SlangResponse | null>(null);
const slangError = ref('');
const sources = [
  { id: 'adapter', label: '适配器' },
  { id: 'wechatBridge', label: '微信消息桥' },
  { id: 'web', label: '主会话' },
  { id: 'qqTransport', label: 'QQ 消息桥' },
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
const qqDisplay = computed(() => bridgeDisplay(qq.value, 'qq'));
const wxDisplay = computed(() => bridgeDisplay(wx.value, 'wechat'));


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

async function loadSlang() {
  try {
    slang.value = await fetchSlang();
    slangError.value = '';
  } catch (e) {
    slangError.value = String((e as Error)?.message || e);
  }
}

const savedOwner=ref('');
async function loadAccess() {
  try {
    const [a, s, o] = await Promise.all([fetchAccess(), fetchSeen(), fetchOnline()]);
    access.value = a;
    savedOwner.value=a.access.qq.owner || '';
    seen.value = s;
    online.value = o.online;
    accessError.value = '';
  } catch (e) {
    accessError.value = String((e as Error)?.message || e);
    return;
  }
  try {
    const data = await fetchPersona();
    persona.value = data.persona;
    personaRevision.value = data.revision;
    protectedText.value = data.protectedText;
  } catch (e) { personaRevision.value=''; accessError.value=(e as Error).message; }
}

async function savePersonaText() {
  personaSaving.value = true;
  try {
    personaRevision.value = await savePersona(persona.value,personaRevision.value);
    accessError.value = '';
    notifySaved('人设已保存');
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
    const qq = accessPlatform.value==='qq';
    const nextOwner=(p.owner || '').trim();
    if (qq && savedOwner.value!==nextOwner && !confirm('确认更改 QQ 主人？新账号可以在私聊使用 /task 控制电脑。清空将移除控制台设置的主人。')) return;
    await saveAccess(accessPlatform.value, {
      groups: p.groups,
      participation: p.participation,
      privates: p.privates,
      allowAllGroups: p.allowAllGroups,
      owner: nextOwner,
      previousOwner:qq?savedOwner.value:undefined,
    });
    if (qq) savedOwner.value=nextOwner;
    accessError.value = '';
    await loadSeenOnly();
    notifySaved('接入设置已保存');
  } catch (e) {
    showFailure('接入设置保存失败',(e as Error).message);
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

function setParticipation(id:string,event:Event) {
  const p = access.value?.access[accessPlatform.value];
  if (p) p.participation = {...p.participation,[id]:(event.target as HTMLSelectElement).value};
}

function removeGroup(id: string) {
  if (!access.value) return;
  const p = access.value.access[accessPlatform.value];
  if(p.participation) delete p.participation[id];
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


let statusRequest = 0;
async function loadStatus() {
  const request = ++statusRequest;
  loading.value = true;
  try {
    const next = await fetchStatus();
    if (request !== statusRequest) return;
    status.value = next;
    error.value = next.serviceError || '';
  } catch (e) {
    if (request !== statusRequest) return;
    status.value = null;
    error.value = String((e as Error)?.message || e);
  } finally {
    if (request === statusRequest) loading.value = false;
  }
}

async function startOne(name: 'qq-transport' | 'wechat-bridge') {
  starting.value = name;
  serviceError.value = '';
  try {
    await startConsoleService(name, name === 'wechat-bridge' ? { confirmBotWindow: bridgeConfirmed.value } : {});
  } catch (e) {
    serviceError.value = String((e as Error)?.message || e);
  } finally {
    starting.value = '';
    await loadStatus();
  }
}

async function stopOne(name: 'qq-transport' | 'wechat-bridge') {
  if (!window.confirm('停止' + (name === 'qq-transport' ? ' QQ ' : '微信') + '消息桥并暂停自动恢复？手动启动后才会重新接收消息。')) return;
  stopping.value = name;
  serviceError.value = '';
  try {
    await stopConsoleService(name);
  } catch (e) {
    serviceError.value = String((e as Error)?.message || e);
  } finally {
    stopping.value = '';
    await loadStatus();
  }
}

async function loadLogs() {
  const request = ++logRequest;
  try {
    const lines = (await fetchLogs(logSource.value, 120)).slice().reverse();
    if (request === logRequest) logs.value = lines;
  } catch (e) {
    if (request === logRequest) logs.value = ['读取日志失败：' + String((e as Error)?.message || e)];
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

let resolveRequest = 0;
watch([resolvePlatform,resolveUserId,resolveChatId], () => {
  resolveResult.value = null;
  resolveRequest++;
});
async function runResolveIdentity() {
  if (!resolveUserId.value.trim()) { identityError.value='请填写账号'; return; }
  const request = ++resolveRequest;
  identityError.value = '';
  try {
    const result = await resolveIdentity(resolvePlatform.value, resolveUserId.value.trim(), resolveChatId.value.trim());
    if (request === resolveRequest) resolveResult.value = result;
  }
  catch (e) { identityError.value = String((e as Error)?.message || e); }
}

async function addUnknownCandidate() {
  identityError.value = '';
  try {
    if (!resolveResult.value || resolveResult.value.role !== "unknown") return;
    await proposeIdentityMember(resolvePlatform.value, resolveUserId.value.trim(), resolveResult.value?.label || resolveUserId.value.trim());
    identityTab.value = "review"; reviewMode.value = "pending"; reviewSearch.value = resolveUserId.value.trim();
    await loadIdentity();
  } catch (e) { identityError.value = String((e as Error)?.message || e); }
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
    if (c && action === "approve") validateGroups(c.members);
    if (c && action === "approve") await updateIdentityCandidate(c.id, c.members, c.aliases || [], String(c.members[0]?.realName || c.members[0]?.nickname || '').trim());
    await decideIdentity(id, action, '', ownerConfirm);
    await loadIdentity();
    notifySaved('审核已完成');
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
    reviewMode.value = "pending";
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
    validateGroups(c.members);
    await updateIdentityCandidate(c.id, c.members, c.aliases || [], String(c.members[0]?.realName || c.members[0]?.nickname || '').trim());
    await loadIdentity();
    notifySaved('候选信息已保存');
  } catch (e) {
    identityError.value = String((e as Error)?.message || e);
  } finally {
    identitySaving.value = '';
  }
}

async function loadFacts():Promise<void> {
  const request = ++factRequest;
  const filter = {scope:factScope.value.trim(), q:factQuery.value.trim(), date:factAsOf.value};
  const asOf = filter.date ? new Date(filter.date).getTime() : 0;
  factError.value = '';
  factBusy.value = true;
  try {
    if (!filter.scope || !Number.isFinite(asOf) || (filter.date && asOf <= 0)) throw Error('请检查会话范围和日期');
    const d = await fetchFacts(filter.scope, filter.q, factPage.value, factPageSize, asOf);
    if (request !== factRequest) return;
    resultFilter.value = filter;
    editingFact.value = '';
    facts.value = d.items || [];
    factTotal.value = d.total || 0;
    if (!facts.value.length && factPage.value > 1 && (factPage.value-1)*factPageSize >= factTotal.value) {
      factPage.value = Math.max(1,Math.ceil(factTotal.value / factPageSize));
      return loadFacts();
    }
    const [c,f] = await Promise.all([fetchCorrections(),fetchConflicts()]);
    if (request !== factRequest) return;
    corrections.value = (c.candidates || []).filter(x => x.status === 'pending');
    conflicts.value = (f.candidates || []).filter(x => x.status === 'pending');
  } catch(e) {
    if (request === factRequest) factError.value = (e as Error).message;
  } finally { if (request === factRequest) factBusy.value = false; }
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
  const original = facts.value.find(x => x.id === f.id);
  if (!original || readOnlyFacts.value || factSaving.value || !f.text.trim()) return;
  factSaving.value = f.id;
  factError.value = '';
  try {
    await saveFact(resultFilter.value.scope, f.id, {
      text: f.text, subjectId: f.subjectId, audience: f.audience, about: f.about,
    }, original);
    await loadFacts();
    notifySaved('记忆已保存');
  } catch (e) {
    factError.value = String((e as Error)?.message || e);
  } finally {
    factSaving.value = '';
  }
}

async function removeFactRow(f: FactEntry) {
  if (readOnlyFacts.value || factSaving.value) return;
  if (!window.confirm('确认删除这条记忆？\n' + f.text.slice(0, 100))) return;
  factSaving.value = f.id;
  factError.value = '';
  try {
    await removeFact(resultFilter.value.scope, f.id, f);
    await loadFacts();
  } catch (e) {
    factError.value = String((e as Error)?.message || e);
  } finally {
    factSaving.value = '';
  }
}

async function refresh() {
  if (view.value === 'trace') {
    traceRefresh.value++;
    await loadStatus();
  } else if (view.value === 'access') {
    await Promise.all([loadStatus(), loadAccess()]);
  } else if (view.value === 'slang') {
    await Promise.all([loadStatus(), loadSlang()]);
  } else if (view.value === 'identity') {
    await Promise.all([loadStatus(), loadIdentity()]);
  } else if (view.value === 'facts') {
    await Promise.all([loadStatus(), loadFacts(), loadScopes()]);
  } else if (view.value === 'style') {
    replyRefresh.value++;
    await Promise.all([loadStatus(), loadStyle()]);
  } else if (view.value === 'model') {
    await loadModel();
  } else {
    await Promise.all([loadStatus(), loadLogs()]);
  }
}

async function loadStyle() {
  try { styleData.value = await fetchStyle(); includeExamples.value=false; }
  catch (e) { showFailure('风格数据读取失败', String((e as Error)?.message || e)); }
}

async function submitStyleFeedback() {
  styleSaving.value = true;
  try {
    await addStyleFeedback({ text: styleReply.value.trim(), score: styleScore.value, reason: styleReason.value.trim() });
    notifySaved("已记录评分");
    styleReply.value = '';
    styleReason.value = '';
    await loadStyle();
  } catch (e) { showFailure('评分保存失败', String((e as Error)?.message || e)); }
  finally { styleSaving.value = false; }
}

async function submitStyleCorpus() {
  styleSaving.value = true;
  try {
    await addStyleCorpus({ text: styleCorpusText.value.trim(), kind: styleCorpusKind.value });
    notifySaved('语料已添加');
    styleCorpusText.value = '';
    await loadStyle();
  } catch (e) { showFailure('语料保存失败', String((e as Error)?.message || e)); }
  finally { styleSaving.value = false; }
}

async function runStyleAction(action: 'learn' | 'apply' | 'undo') {
  styleSaving.value = true;
  try {
    if (action==='undo' && !confirm('回退当前风格？待审候选也会清除。')) return;
    if (action==='learn' && styleData.value?.candidate && !confirm('重新生成将替换待审候选。继续吗？')) return;
    learning.value = action === 'learn';
    await styleAction(action, {createdAt:styleData.value?.candidate?.createdAt,updatedAt:styleData.value?.learnt.updatedAt,includeExamples:includeExamples.value});
    notifySaved(({learn:'已生成候选，请对照审核',apply:'已应用风格',undo:'已回退风格'})[action]);
    await loadStyle();
  } catch (e) { showFailure(({learn:'风格归纳失败',apply:'候选应用失败',undo:'风格回退失败'})[action], String((e as Error)?.message || e)); }
  finally { learning.value = false; styleSaving.value = false; }
}

async function loadModel() {
  try {
    modelData.value = await fetchModel();
    modelProvider.value = modelData.value.settings.provider || modelData.value.current?.provider || '';
    const p = modelData.value.providers.find((x) => x.id === modelProvider.value);
    modelBaseUrl.value = modelData.value.settings.baseUrl || p?.baseUrl || '';
    modelName.value = modelData.value.settings.model || p?.model || '';
    const j = modelData.value.judge ?? {provider:'',baseUrl:'',model:'',timeoutMs:8000};
    judgeProvider.value = j.provider || 'zhipu';
    judgeBaseUrl.value = j.baseUrl || 'https://open.bigmodel.cn/api/paas/v4';
    judgeName.value = j.model || 'glm-4-flash';
    judgeTimeout.value = Number(j.timeoutMs) || 8000;
  } catch (e) { showFailure('模型设置失败', String((e as Error)?.message || e)); }
}

function chooseModelProvider() {
  const p = modelData.value?.providers.find((x) => x.id === modelProvider.value);
  if (!p) return;
  modelBaseUrl.value = p.baseUrl;
  modelName.value = p.model;
}

async function saveModelSettings() {
  probeResult.value='';
  modelSaving.value = true;
  try {
    await saveModel({ provider: modelProvider.value, baseUrl: modelBaseUrl.value.trim(), model: modelName.value.trim() });
    await loadModel();
    notifySaved('辅助模型已保存');
  } catch (e) { showFailure('模型设置失败', String((e as Error)?.message || e)); }
  finally { modelSaving.value = false; }
}

const probing=ref('');
const probeResult=ref('');
async function probeModel(role:'auxiliary'|'judge'){
  probing.value=role;
  probeResult.value='';
  try{
    const r=await fetch('/api/model/probe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({role})});
    const d=await r.json();
    if(!r.ok || !d.ok)throw Error(d.error || '请求失败，请检查服务状态。');
    probeResult.value=(role==='judge'?'初筛':'辅助')+' · '+d.provider+' / '+d.model+' · 已响应 '+d.ms+' ms';
  }catch(e){showFailure('模型连接测试失败',(e as Error).message)}
  finally{probing.value=''}
}

function chooseJudgeProvider() {
  const p = modelData.value?.providers.find((x) => x.id === judgeProvider.value);
  if (!p) return;
  judgeBaseUrl.value = p.baseUrl;
  judgeName.value = p.model;
}

async function saveJudgeSettings(follow = false) {
  probeResult.value='';
  judgeSaving.value = true;
  try {
    await saveJudgeModel(follow ? {follow:true} : { provider: judgeProvider.value, baseUrl: judgeBaseUrl.value.trim(), model: judgeName.value.trim(), timeoutMs: Number(judgeTimeout.value) || 8000 });
    await loadModel();
    notifySaved('群聊初筛模型已保存');
  } catch (e) { showFailure('模型设置失败', String((e as Error)?.message || e)); }
  finally { judgeSaving.value = false; }
}

function openPage() {
  const key = location.hash.slice(1);
  view.value = ['monitor','trace','access','model','identity','facts','style','slang'].includes(key) ? key as typeof view.value : 'monitor';
  window.scrollTo(0, 0);
  void refresh();
}
onMounted(() => {
  window.addEventListener('hashchange', openPage);
  openPage();
  timer = window.setInterval(() => {
    if (view.value === 'monitor' && !document.hidden && !loading.value) void loadStatus();
  }, 5000);
});

onUnmounted(() => {
  window.removeEventListener('hashchange', openPage);
  clearTimeout(toastTimer);
  if (timer) window.clearInterval(timer);
});
</script>

<template>
  <NConfigProvider :theme="theme" :theme-overrides="{common:{primaryColor: theme ? '#79bbff' : '#1269cb', primaryColorHover: theme ? '#99ccff' : '#277bdc', primaryColorPressed: '#1659a9', borderRadius:'8px'}}">
    <NGlobalStyle />
    <NModal v-model:show="dialogOpen" preset="dialog" type="error" :title="dialogTitle"
      positive-text="知道了" :mask-closable="false" style="width:min(440px, calc(100vw - 32px))"
      @positive-click="dialogOpen = false">
      <p role="alert" style="overflow-wrap:anywhere; white-space:pre-wrap">{{dialogMessage}}</p>
    </NModal>
    <main class="page">
      <ConsoleShell :view="view" :link="status?.links.snowluma" :loading="loading" @refresh="refresh" />
      <div v-if="success" role="status" class="toast">{{ success }}</div>
      <p v-if="error" class="empty">状态读取失败：{{ error }}</p>
      <p v-if="services?.signalsUnavailable" class="empty">桥接心跳不可用，请检查 adapter 版本与令牌。</p>
      <p v-if="services?.legacyGuiSupervisor" class="empty">旧 GUI 监管器仍在运行，watchdog 已跳过 GUI。</p>
      <p v-if="serviceError" class="empty">服务操作失败：{{ serviceError }}</p>

      <p v-if="status && status.consoleProtocol !== 2" class="alert">控制台接口版本不匹配，请刷新页面并检查控制台服务版本。</p>
      <p v-else-if="status?.adapter.ok && status.adapter.consoleProtocol !== 2" class="alert">适配器接口版本不匹配，消息追踪和模型配置可能不可用。</p>
      <TracePanel @failed="showFailure('任务操作失败',$event)" v-if="view === 'trace'" :refresh="traceRefresh"/>
      <section v-if="view === 'identity'" class="grid">
        <div class="tabs">
          <button v-for="tab in [{id:'members',label:'群成员'}, {id:'review',label:'身份审核 · ' + pendingIdentities.length}, {id:'preview',label:'识别预览'}]"
            :aria-pressed="identityTab === tab.id" @click="identityTab = tab.id">{{ tab.label }}</button>
        </div>
        <p v-if="identityError" role="alert" class="alert">{{ identityError }}</p>
        <article v-show="identityTab === 'members'" class="card full">
          <Members v-if="identity" :state="identity" @changed="loadIdentity" />
        </article>
        <article v-show="identityTab === 'preview'" class="card full">
          <p class="card-title">身份解析预览</p>
          <p class="meta">输入账号和群号，查看鲸鲸在该群会如何识别对方。</p>
          <div class="identity-form">
            <label class="identity-field"><span>平台</span>
              <select v-model="resolvePlatform" class="text-input"><option value="qq">QQ</option><option value="wechat">微信</option></select>
            </label>
            <label class="identity-field"><span>账号 ID</span>
              <input v-model="resolveUserId" class="text-input" placeholder="QQ号 / wxid" />
              <small>平台稳定 ID，不是昵称</small>
            </label>
            <label class="identity-field"><span>群号 / 群 ID（可选）</span>
              <input v-model="resolveChatId" class="text-input" placeholder="QQ群号 / 微信群 room id" />
              <small>填了才检查该群的特殊昵称/可见性</small>
            </label>
            <label class="identity-field"><span>&nbsp;</span>
              <NButton size="small" @click="runResolveIdentity">解析</NButton>
            </label>
          </div>
          <p v-if="resolveResult" class="meta">
            {{ resolveResult.known ? '已知：' + resolveResult.label + '（' + ({bot:'其他机器人',member:'群成员',owner:'主人'} as Record<string,string>)[resolveResult.role] + '）' : '未知/不可见：' + resolveResult.role }}
            <NButton v-if="!resolveResult.known && resolveResult.role === 'unknown'" size="tiny" @click="addUnknownCandidate">加入候选</NButton>
          </p>

        </article>
        <article v-show="identityTab === 'review'" class="card full">
          <div class="header-actions">
            <select v-model="reviewMode" class="text-input" aria-label="审核状态"><option value="pending">待审核</option><option value="history">已处理</option></select>
            <input type="search" class="text-input" v-model="reviewSearch" placeholder="搜索昵称、姓名或账号">
          </div>
          <p class="meta">确认前请核对账号。添加群规则可为该群设置称呼、可见性和机器人身份。</p>
          <p v-if="!reviewRows.length" class="empty">暂无匹配的候选。</p>
          <div v-for="c in reviewRows" :key="c.id" class="identity-card">
            <p>
              <NTag :type="c.status === 'pending' ? 'warning' : c.status === 'approved' ? 'success' : 'default'" size="small">{{ identityStatusLabels[c.status] }}</NTag>
              <strong class="identity-label">{{ c.label || '未命名' }}</strong>
              <span class="meta"> 置信度 {{ Math.round((c.confidence || 0) * 100) }}% · {{ proposedByLabel(c.proposedBy) }}</span>
              <span class="meta"> 目标：{{ c.target === 'owner' ? '主人根身份（危险）' : (c.target === 'member' ? '普通成员' : c.target) }}</span>
            </p>
            <p class="identity-members">
              <span v-for="m in c.members" :key="m.platform + m.userId" class="identity-member">
                <span class="identity-account">{{ platformLabel(m.platform) }} · {{ m.userId }} · {{ m.nickname || c.label || '未命名' }}</span>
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
            <template v-if="c.status === 'pending' && c.target === 'member'">
              <GroupRules v-for="m in c.members" :key="m.platform + m.userId" :member="m"/>
            </template>
            <p class="meta">证据：{{ (c.evidence || []).map((e) => e.text).filter(Boolean).join(' / ') || '—' }}</p>
            <p class="meta">影响事实 {{ (c.affectedFacts || []).length }} 条</p>
            <p v-for="f in (c.affectedFacts || []).slice(0, 3)" :key="f.id" class="identity-fact">· {{ f.text }}</p>
            <div class="identity-actions">
              <template v-if="c.status === 'pending'">
                <NButton size="small" :loading="identitySaving === c.id" @click="saveIdentityNames(c)">保存修改</NButton>
                <NButton size="small" type="primary" :loading="identitySaving === c.id" @click="actIdentity(c.id, 'approve')">{{ c.target === 'owner' ? '确认合并到主人' : '确认身份' }}</NButton>
                <NButton size="small" :loading="identitySaving === c.id" @click="actIdentity(c.id, 'reject')">{{ c.target === 'owner' ? '不是同一人' : '不是此人' }}</NButton>
                <NButton v-if="c.target === 'owner'" size="small" :loading="identitySaving === c.id" @click="actIdentity(c.id, 'split')">拆分</NButton>
              </template>
              <NButton v-else-if="c.status !== 'approved'" size="small" :loading="identitySaving === c.id" @click="reopenIdentityCard(c.id)">重新打开</NButton>
            </div>
          </div>
        </article>
      </section>

      <section v-if="view === 'style'" class="grid">
          <ReplyPicker @failed="showFailure('回复评分失败', $event)" :key="replyRefresh" @saved="message => { notifySaved(message); loadStyle(); }"/>
          <StyleReview v-if="styleData" :data="styleData" :busy="styleSaving" :learning="learning" v-model="includeExamples" @action="runStyleAction"/>
        <article class="card wide">
          <p class="card-title">手动录入回复</p>
          <p class="meta">请粘贴完整回复。系统会尝试匹配前文，评分理由选填。</p>
          <textarea v-model="styleReply" class="persona-input" maxlength="500" rows="3" placeholder="她对你说的话" />
          <div class="header-actions">
            <select v-model.number="styleScore" class="text-input">
              <option :value="5">5 很好</option>
              <option :value="4">4 不错</option>
              <option :value="3">3 一般</option>
              <option :value="2">2 不太行</option>
              <option :value="1">1 很怪</option>
            </select>
            <input v-model="styleReason" class="text-input" placeholder="原因（可空：太完整/总结腔/客服腔）" />
            <NButton size="small" type="primary" :loading="styleSaving" :disabled="!styleReply.trim()" @click="submitStyleFeedback">记录</NButton>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">补充参考语料</p>
          <textarea v-model="styleCorpusText" class="persona-input" maxlength="1000" rows="3" placeholder="一句你觉得像人/不像人的话" />
          <div class="header-actions">
            <select v-model="styleCorpusKind" class="text-input">
              <option value="positive">正例</option>
              <option value="bad">反例</option>
            </select>
            <NButton size="small" type="primary" :loading="styleSaving" :disabled="!styleCorpusText.trim()" @click="submitStyleCorpus">加入语料</NButton>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">最近反馈</p>
          <p v-for="f in (styleData?.feedback || []).slice(-10).reverse()" :key="f.id" class="meta">
            {{ f.score }} 分 · {{ f.text }} · 前一句：{{ f.context || '（未配到）' }} · {{ f.reason || '未填写理由' }}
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
        <article class="card full">
          <p class="card-title">连接测试</p>
          <p class="meta">向当前生效的模型发送一条固定测试短句。不会携带聊天记录，可能消耗少量额度。</p>
          <div class="header-actions">
            <NButton v-for="role in (['auxiliary','judge'] as const)" :key="role" size="small" :disabled="!!probing || modelSaving || judgeSaving" :loading="probing===role" @click="probeModel(role)">{{role==='judge'?'测试初筛':'测试辅助模型'}}</NButton>
          </div>
          <p v-if="probeResult" role="status">{{probeResult}}</p>
        </article>
        <article class="card wide">
          <p class="card-title">辅助模型</p>
          <p class="meta">用于风格学习和主动关心。主聊天模型保持不变。</p>
          <p v-if="modelData?.current" class="meta">
            当前：{{ modelData.current.providerLabel }} · {{ modelData.current.model }} · key {{ modelData.current.keyMasked || '未配置或无需密钥' }} · 只从电脑端环境读取
          </p>
          <div class="model-form">
            <label class="identity-field">服务商<select v-model="modelProvider" class="text-input" @change="chooseModelProvider">
              <option v-for="p in modelData?.providers || []" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select></label>
            <label class="identity-field">服务地址<input v-model="modelBaseUrl" class="text-input" placeholder="Base URL" /></label>
            <label class="identity-field">模型名称<input v-model="modelName" class="text-input" placeholder="模型 id" /></label>
            <NButton size="small" type="primary" :loading="modelSaving" @click="saveModelSettings">保存并生效</NButton>
          </div>
          <p class="meta">{{ modelData?.providers.find((p) => p.id === modelProvider)?.hint || '' }}</p>
        </article>
        <article class="card wide">
          <p class="card-title">群聊初筛与黑话提取</p>
          <p class="meta">独立设置仅用于初筛和黑话提取。服务密钥从电脑端环境读取。</p>
          <p v-if="modelData?.judgeCurrent" class="meta">当前生效 · {{modelData.judgeFallback?'跟随辅助模型':'独立模型'}} · {{modelData.judgeCurrent.provider}} / {{modelData.judgeCurrent.model}} · {{modelData.judgeCurrent.mock?'不可用':modelData.judgeCurrent.timeoutMs+' ms'}}</p>
          <p v-else class="alert">未获取到初筛模型的运行状态。</p>
          <p v-if="modelData?.judgeWarning" class="alert">{{modelData.judgeWarning}}</p>
          <div class="model-form">
            <label class="identity-field">服务商<select v-model="judgeProvider" class="text-input" @change="chooseJudgeProvider">
              <option v-for="p in modelData?.providers || []" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select></label>
            <label class="identity-field">服务地址<input v-model="judgeBaseUrl" class="text-input" placeholder="Base URL" /></label>
            <label class="identity-field">模型名称<input v-model="judgeName" class="text-input" placeholder="模型 id" /></label>
            <label class="identity-field">超时（毫秒）<input v-model="judgeTimeout" class="text-input" type="number" placeholder="timeout ms" /></label>
            <NButton size="small" type="primary" :loading="judgeSaving" @click="saveJudgeSettings()">保存初筛设置</NButton>
            <NButton size="small" :disabled="judgeSaving" @click="saveJudgeSettings(true)">跟随辅助模型</NButton>
          </div>
        </article>
      </section>

      <section v-if="view === 'facts'" class="grid">
        <article class="card full">
          <div class="tabs">
            <button v-for="t in [{id:'browse',label:'记忆库'},{id:'review',label:'待核对 · '+(corrections.length+conflicts.length)},{id:'source',label:'按消息溯源'}]" :aria-pressed="factTab === t.id" @click="factTab=t.id">{{t.label}}</button>
          </div>
          <p v-if="factError" class="alert" role="alert">{{factError}}</p>
          <div v-show="factTab === 'review'">
          <p class="meta">以下为所有会话的待核对事项，审核前请确认来源会话。</p>
          <p v-if="!corrections.length && !conflicts.length" class="empty">没有待核对的纠正或冲突。</p>
          <p v-if="correctionError" class="empty">纠正候选操作失败：{{ correctionError }}</p>
          <div v-for="c in corrections" :key="c.id" class="identity-card">
            <p><NTag type="warning" size="small">待审纠正</NTag><span class="meta"> {{ scopeLabel(c.scope) }} · {{ c.scope }} · 置信 {{ Math.round((c.confidence || 0) * 100) }}%</span></p>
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
            <p><NTag type="warning" size="small">待审冲突</NTag><span class="meta"> {{ scopeLabel(c.scope) }} · {{ c.scope }} · {{ conflictRuleLabels[c.rule ?? ''] || c.rule || '规则' }} · {{ conflictRelationLabels[c.relation ?? ''] || c.relation || '待判断' }}</span></p>
            <p class="meta">旧：{{ c.oldText }}</p>
            <p class="meta">新：{{ c.newText }}</p>
            <p class="meta">理由：{{ c.reason || '—' }}</p>
            <p class="meta">确认后：新事实取代旧事实；拒绝保留旧事实。</p>
            <div class="identity-actions">
              <NButton size="small" type="primary" :loading="factSaving === c.id" @click="actConflict(c.id, 'approve')">新事实取代旧</NButton>
              <NButton size="small" :loading="factSaving === c.id" @click="actConflict(c.id, 'reject')">保留旧</NButton>
            </div>
          </div>
          </div>
          <div v-show="factTab === 'browse'">
            <form class="filters" @submit.prevent="searchFacts">
              <label>会话范围<input list="scopes" v-model="factScope" required class="text-input" placeholder="如 qq:g:群号"></label>
              <datalist id="scopes"><option v-for="scope in scopeOptions" :value="scope">{{scopeLabel(scope)}}</option></datalist>
              <label>关键词<input v-model="factQuery" type="search" class="text-input" placeholder="查找记忆内容"></label>
              <label>历史时间<input type="datetime-local" class="text-input" v-model="factAsOf"></label>
              <NButton type="primary" attr-type="submit" :loading="factBusy">查询</NButton>
              <NButton v-if="factAsOf || resultFilter.date" @click="factAsOf=''; searchFacts()">回到当前</NButton>
            </form>
            <p class="meta">{{scopeLabel(resultFilter.scope)}} · {{ resultFilter.scope }}　共 {{factTotal}} 条 · 第 {{factPage}} 页</p>
            <p v-if="queryDirty" class="notice">查询条件有变化。点击查询后再编辑。</p>
            <p v-else-if="resultFilter.date" class="notice">只读 · 按有效期筛选 {{resultFilter.date.replace('T',' ')}} 的记忆，内容以现存记录为准。</p>
            <p v-if="!facts.length && !factBusy" class="empty">没有匹配的记忆。</p>
            <FactRow v-for="f in facts" :key="f.id" :item="f" :readonly="readOnlyFacts"
              :editing="editingFact === f.id" :busy="!!factSaving || (!!editingFact && editingFact !== f.id)"
              @edit="editingFact=f.id" @cancel="editingFact=''" @save="saveFactRow" @remove="removeFactRow(f)" @trace="traceFact" />
          <div class="header-actions" style="margin-top: 12px">
            <NButton size="small" :disabled="queryDirty || factBusy || factPage <= 1" @click="factPage -= 1; loadFacts()">上一页</NButton>
            <NButton size="small" :disabled="queryDirty || factBusy || factPage * factPageSize >= factTotal" @click="factPage += 1; loadFacts()">下一页</NButton>
            <span class="meta">共 {{ factTotal }} 条 · 每页 {{ factPageSize }}</span>
          </div>
          </div>
          <div v-show="factTab === 'source'"><div class="header-actions">
            <input v-model="provenanceQuery"  class="text-input" placeholder="输入消息 ID 查关联记忆" @keyup.enter="searchProvenance" />
            <NButton size="small" :loading="provenanceLoading" @click="searchProvenance">查来源</NButton>
            <span class="meta" v-if="provenanceItems.length">命中 {{ provenanceItems.length }} 条记忆</span>
          </div>
          <p v-if="provenanceError" class="empty">溯源失败：{{ provenanceError }}</p>
          <div v-for="p in provenanceItems" :key="p.scope + ':' + p.id" class="identity-card">
            <p><NTag size="small">记忆</NTag><span class="meta"> {{ p.scope }} · {{ p.id }}</span></p>
            <p class="meta">{{ p.text }}</p>
          </div></div>
        </article>
      </section>

      <section v-if="view === 'monitor'" class="grid monitor">
        <article class="card wide">
          <p class="card-title">消息适配器</p>
          <a class="link" href="#trace">查看消息处理和任务</a>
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
          <p class="card-title">QQ 消息桥</p>
          <div class="metric">
            <span class="dot" :class="qqDisplay.tone" />
            {{ qqDisplay.label }}
            <NTag v-if="qqDisplay.tone === 'ok'" size="small" type="success">{{ qq?.selfId || '已连接' }}</NTag>
          </div>
          <p class="meta">
            {{ qq?.nickname || 'SnowLuma 个人号' }} · 最后入站 {{ ago(qq?.lastInboundAt) }} · 最后出站 {{ ago(qq?.lastOutboundAt) }}
          </p>
          <p v-if="qq?.lastError" class="meta">最近错误：{{ qq.lastError }}</p>
          <div class="header-actions" style="margin-top: 10px">
            <NButton
              size="small"
              type="primary"
              :disabled="!qqDisplay.controllable || !services?.qqTransport || services.stackStopped || !services.snowluma?.onebot || (services.qqTransport.running && !services.qqTransport.stopFlag)"
              :loading="starting === 'qq-transport'"
              @click="startOne('qq-transport')"
            >启动 QQ 消息桥</NButton>
            <NButton
              size="small"
              type="error"
              :disabled="!qqDisplay.controllable || !services?.qqTransport || (services.qqTransport.stopFlag && !services.qqTransport.running)"
              :loading="stopping === 'qq-transport'"
              @click="stopOne('qq-transport')"
            >停止 QQ 消息桥</NButton>
            <span v-if="services?.stackStopped" class="meta">整栈已暂停，请从启动入口恢复</span>
            <span v-else-if="services?.qqTransport?.stopFlag" class="meta">QQ 自动恢复已暂停</span>
            <span v-else-if="qqDisplay.controllable" class="meta">{{ services?.qqTransport?.running ? '进程已在运行' : services?.snowluma?.onebot ? 'OneBot 在线，可以启动' : '等待 OneBot 3000/3001' }}</span>
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">微信消息桥</p>
          <div class="metric">
            <span class="dot" :class="wxDisplay.tone" />
            {{ wxDisplay.label }}
          </div>
          <p class="meta">PID {{ wx?.pid || '—' }} · 初始化 {{ wx?.readyAt || '—' }}</p>
          <label class="check-row">
            <input v-model="bridgeConfirmed" type="checkbox" />
            已只保留机器人号窗口
          </label>
          <div class="header-actions" style="margin-top: 10px">
            <NButton
              size="small"
              type="primary"
              :disabled="!bridgeConfirmed || !wxDisplay.controllable || !services?.wechatBridge || services.stackStopped || (services.wechatBridge.running && !services.wechatBridge.stopFlag)"
              :loading="starting === 'wechat-bridge'"
              @click="startOne('wechat-bridge')"
            >启动微信消息桥</NButton>
            <NButton
              size="small"
              type="error"
              :disabled="!wxDisplay.controllable || !services?.wechatBridge || (services.wechatBridge.stopFlag && !services.wechatBridge.running)"
              :loading="stopping === 'wechat-bridge'"
              @click="stopOne('wechat-bridge')"
            >停止微信消息桥</NButton>
            <span v-if="services?.stackStopped" class="meta">整栈已暂停，请从启动入口恢复</span>
            <span v-else-if="services?.wechatBridge?.stopFlag" class="meta">微信自动恢复已暂停</span>
            <span v-else-if="services?.wechatBridge?.running" class="meta">进程已在运行</span>
          </div>
        </article>

        <article class="card full">
          <p class="card-title">端口检查</p>
          <div class="ports">
            <span v-for="p in status?.ports || []" :key="p.port" class="port">
              <span class="dot" :class="p.ok ? 'ok' : 'bad'" />
              {{ p.name }} :{{ p.port }}
            </span>
          </div>
          <p class="meta">最后刷新 {{ fmt(status?.at) }}</p>
        </article>

        <article class="card full">
          <p class="card-title">运行日志</p>
          <div class="header-actions" style="margin-bottom: 10px">
            <NButton
              v-for="s in sources"
              :key="s.id"
              size="small"
              :type="logSource === s.id ? 'primary' : 'default'"
              @click="selectSource(s.id)"
            >{{ s.label }}</NButton>
            <input class="text-input" type="search" aria-label="筛选日志" placeholder="筛选最近 120 条日志" v-model="logFilter">
            <NButton size="small" @click="loadLogs">重新读取</NButton>
          </div>
          <div v-if="shownLogs.length" class="logs">{{ shownLogs.join('\n') }}</div>
          <p v-else class="empty">{{ logFilter ? '没有匹配的日志' : '暂无日志' }}</p>
        </article>
        <article v-if="status?.sizes" class="card full">
          <details><summary>数据文件占用 · 只读</summary>
            <p class="meta">仅列出主要文件，不包含备份、媒体和轮换日志。</p>
            <div class="list-row" v-for="f in status.sizes" :key="f.name">
              <code style="overflow-wrap:anywhere">{{f.name}}</code>
              <span>{{f.bytes===null?(f.missing?'未创建':'无法读取'):(f.bytes/1024/1024).toFixed(2)+' MiB'}}</span>
            </div>
          </details>
        </article>
      </section>

      <section v-else-if="view === 'slang'" class="grid">
          <p v-if="slangError" class="alert">{{slangError}}</p>
          <Glossary v-if="slang" :entries="slang.entries" @reload="loadSlang" @saved="notifySaved"/>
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
          <p class="meta">允许的会话会进入消息适配器。下方列出等待批准的会话。</p>
          <label v-if="accessPlatform === 'qq'" class="check-row">
            <input v-model="platformAccess.allowAllGroups" type="checkbox" />
            允许所有群（危险，SnowLuma 会收到账号全部群消息）
          </label>
          <div v-if="accessPlatform === 'qq'" class="header-actions" style="margin-top: 10px">
            <span class="meta">主人 QQ（可在本人私聊使用 /task 控制电脑，群聊禁用）</span>
            <input v-model="platformAccess.owner" class="text-input" placeholder="QQ 号" />
          </div>
        </article>

        <article class="card wide">
          <p class="card-title">允许的群</p>
          <div class="list">
            <div v-for="id in platformAccess.groups" :key="id" class="list-row">
              <code>{{ id }}</code>
              <select style="width:auto;max-width:100%" class="text-input" :aria-label="'群聊参与 '+id" :value="platformAccess.participation?.[id] || 'natural'" @change="setParticipation(id,$event)">
                <option value="natural">自然接话</option><option value="lively">积极接梗</option>
                <option value="quiet">减少插话</option><option value="direct">仅 @ 或回复</option>
              </select>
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
          <p class="meta">聊天共用核心人设。<a href="#style">表达风格</a>单独审核，<a href="#identity">称呼与关系</a>按身份管理，<a href="#facts">长期经历</a>按记忆来源核对。后台任务使用独立会话。</p>
          <details v-if="protectedText"><summary>运行规则及附录 · 只读</summary><p style="white-space:pre-wrap;overflow-wrap:anywhere">{{protectedText}}</p></details>
          <p class="meta">影响微信和 QQ；保存前会自动备份。只改人设正文，运行规则段落保留。</p>
          <textarea v-model="persona" class="persona-input" rows="9" spellcheck="false" />
          <div class="header-actions" style="margin-top: 10px">
            <NButton size="small" type="primary" :loading="personaSaving" :disabled="!personaRevision" @click="savePersonaText">保存人设</NButton>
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
