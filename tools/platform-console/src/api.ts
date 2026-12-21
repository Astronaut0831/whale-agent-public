function assertOk(d: any, label: string): void {
  if (d && d.ok === false) throw new Error(d.error || label);
}

export interface PortStatus {
  name: string;
  port: number;
  ok: boolean;
}

export interface Status {
  at: number;
  ports: PortStatus[];
  sizes?: {name:string;bytes:number|null;missing?:boolean}[];
  consoleProtocol?:number;
  adapter: { consoleProtocol?:number; ok: boolean; status?: number; error?: string };
  services: ServicesState | null;
  serviceError?: string;
  wechat: ServicesState['wechatBridge'] | null;
  qqTransport: ServicesState['qqTransport'] | null;
  snowluma: { url: string; webui: boolean; onebot: boolean };
  links: { gui: string; snowluma: string };
}

export async function fetchStatus(): Promise<Status> {
  const r = await fetch('/api/status');
  if (!r.ok) throw new Error('status HTTP ' + r.status);
  return r.json();
}

export async function fetchLogs(source: string, tail = 100): Promise<string[]> {
  const r = await fetch('/api/logs?source=' + encodeURIComponent(source) + '&tail=' + tail);
  if (!r.ok) throw new Error('logs HTTP ' + r.status);
  const d = await r.json();
  return Array.isArray(d.lines) ? d.lines : [];
}

export interface PlatformAccess {
  participation?: Record<string,string>;
  previousOwner?:string;
  groups: string[];
  privates: string[];
  allowAllGroups?: boolean;
  owner?: string;
}

export interface AccessResponse {
  access: {
    wechat: PlatformAccess;
    qq: PlatformAccess;
  };
}

export interface SeenEntry {
  name?: string;
  lastAt?: number;
  count?: number;
}

export interface SeenResponse {
  seen: Record<string, { groups?: Record<string, SeenEntry>; privates?: Record<string, SeenEntry> }>;
}

export async function fetchAccess(): Promise<AccessResponse> {
  const r = await fetch('/api/access');
  if (!r.ok) throw new Error('access HTTP ' + r.status);
  return r.json();
}

export async function fetchSeen(): Promise<SeenResponse> {
  const r = await fetch('/api/seen');
  if (!r.ok) throw new Error('seen HTTP ' + r.status);
  return r.json();
}

export async function saveAccess(platform: 'qq' | 'wechat', access: PlatformAccess): Promise<void> {
  const r = await fetch('/api/access', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform, ...access }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'save access HTTP ' + r.status);
  assertOk(d, 'save access failed');
}

export interface OnlineState {
  wechat: boolean;
  qq: boolean;
}

export async function fetchOnline(): Promise<{ online: OnlineState }> {
  const r = await fetch('/api/online');
  if (!r.ok) throw new Error('online HTTP ' + r.status);
  return r.json();
}

export async function saveOnline(platform: 'qq' | 'wechat', online: boolean): Promise<void> {
  const r = await fetch('/api/online', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform, online }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'save online HTTP ' + r.status);
  assertOk(d, 'save online failed');
}

export async function fetchPersona(): Promise<{persona:string;protectedText:string;revision:string}> {
  const r = await fetch('/api/persona');
  if (!r.ok) throw new Error('persona HTTP ' + r.status);
  const d = await r.json();
  return d;
}

export async function savePersona(persona:string, revision:string): Promise<string> {
  const r = await fetch('/api/persona', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ persona,revision }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'save persona HTTP ' + r.status);
  return d.revision;
  assertOk(d, 'save persona failed');
}

export interface SlangEntry {
  id: string;
  platform: 'global' | 'qq' | 'wechat';
  scope: string;
  content: string;
  meaning: string;
  usage: string;
  example: string;
  risk: string;
  sources: string[];
  evidence: Array<{ sender?: string; text?: string; time?: number; platform?: string }>;
  status: 'candidate' | 'confirmed' | 'rejected';
  source: 'manual' | 'ai';
  count: number;
  createdAt: string;
  updatedAt: string;
}

export interface SlangResponse {
  ok: boolean;
  entries: SlangEntry[];
  stats: { total: number; byStatus: Record<string, number>; byPlatform: Record<string, number> };
}

export async function fetchSlang(): Promise<SlangResponse> {
  const r = await fetch('/api/slang');
  if (!r.ok) throw new Error('slang HTTP ' + r.status);
  return r.json();
}

export async function saveSlangEntry(input: Partial<SlangEntry> & { content: string }): Promise<SlangEntry> {
  const r = await fetch('/api/slang', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'slang save HTTP ' + r.status);
  return d.entry;
}

export async function updateSlangEntry(id: string, input: Partial<SlangEntry>): Promise<SlangEntry> {
  const r = await fetch('/api/slang/' + encodeURIComponent(id), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'slang update HTTP ' + r.status);
  return d.entry;
}

export async function deleteSlangEntry(id: string): Promise<void> {
  const r = await fetch('/api/slang/' + encodeURIComponent(id), { method: 'DELETE' });
  if (!r.ok) throw new Error('slang delete HTTP ' + r.status);
}

export interface IdentityMember {
  groups?: { chatId: string; alias: string; visible: boolean; bot?: boolean }[];
  platform: 'qq' | 'wechat';
  userId: string;
  nickname?: string;
  realName?: string;
  displayName?: string;
}

export interface IdentityCandidate {
  aliases?: string[];
  label?: string;
  id: string;
  target: string;
  members: IdentityMember[];
  memberKeys: string[];
  evidence: Array<{ source?: string; text?: string; ts?: number }>;
  confidence: number;
  proposedBy: string;
  status: 'pending' | 'approved' | 'rejected' | 'split';
  createdAt: number;
  decidedAt: number;
  approvedBy?: string;
  reason?: string;
  affectedFacts?: Array<{ id: string; text: string; scope: string; subjectId?: string; audience?: string }>;
}

export interface IdentityState {
  ok: boolean;
  identities: Record<string, { id: string; label: string; aliases?: string[]; members: IdentityMember[]; updatedAt: number }>;
  map: Record<string, string>;
  candidates: IdentityCandidate[];
}

export async function fetchIdentity(): Promise<IdentityState> {
  const r = await fetch('/api/identity');
  if (!r.ok) throw new Error('identity HTTP ' + r.status);
  return r.json();
}

export async function proposeIdentityMember(platform: string, userId: string, label: string): Promise<void> {
  const r = await fetch('/api/identity/propose', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      target: 'member', label, proposedId: 'person_' + Date.now().toString(36),
      members: [{ platform, userId, nickname: label || userId }],
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity propose HTTP ' + r.status);
  assertOk(d, 'identity propose failed');
}

export async function resolveIdentity(platform: string, userId: string, chatId = ''): Promise<any> {
  const qs = new URLSearchParams({ platform, userId, chatId });
  const r = await fetch('/api/identity/resolve?' + qs.toString());
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity resolve HTTP ' + r.status);
  return d.result;
}

export function validateGroups(members: IdentityMember[]) {
  for (const member of members) {
    const ids = (member.groups || []).map(g => g.chatId.trim());
    if (ids.some(id => !id)) throw Error('请填写群号或移除空规则');
    if (new Set(ids).size !== ids.length) throw Error('同一账号在每个群只需要一条规则');
  }
}

export async function saveIdentityMember(body: IdentityState['identities'][string]): Promise<void> {
  const r = await fetch('/api/identity/member', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok || !d.ok) throw new Error(d.error || '保存失败 ' + r.status);
}

export async function removeIdentityMember(id: string): Promise<void> {
  const r = await fetch('/api/identity/member/remove', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity member HTTP ' + r.status);
}

export async function decideIdentity(id: string, action: 'approve' | 'reject' | 'split', reason = '', ownerConfirm = false): Promise<void> {
  const r = await fetch('/api/identity/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, approvedBy: 'master', reason, ownerConfirm }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity HTTP ' + r.status);
  if (d && d.ok === false) throw new Error(d.error || 'identity operation failed');
}

export async function reopenIdentity(id: string): Promise<void> {
  const r = await fetch('/api/identity/reopen', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity HTTP ' + r.status);
}

export async function updateIdentityCandidate(id: string, members: IdentityMember[], aliases: string[], label = ''): Promise<void> {
  const r = await fetch('/api/identity/update', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, members, aliases, label }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity HTTP ' + r.status);
}

export interface FactEntry {
  validFrom?: number; validTo?: number;
  index: number;
  id: string;
  text: string;
  state: string;
  importance?: number;
  confidence?: number;
  about?: string;
  subjectId?: string;
  episodeId?: string;
  provenanceFrom?: string;
  sourceStatus?: string;
  audience?: 'self' | 'owner' | 'scope';
}

export interface FactsResponse {
  ok: boolean;
  total: number;
  page?: number;
  pageSize?: number;
  hasMore?: boolean;
  items: FactEntry[];
}

async function factsCall(body: Record<string, unknown>): Promise<any> {
  const r = await fetch('/api/facts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'facts HTTP ' + r.status);
  if (d && d.ok === false) throw new Error(d.error || 'facts operation failed');
  return d;
}

export async function fetchFacts(scope: string, q = '', page = 1, pageSize = 50, asOf = 0): Promise<FactsResponse> {
  return factsCall({ scope, op: 'list', q, page, pageSize, ...(asOf ? { asOf } : {}) });
}

export async function fetchProvenance(messageId: string): Promise<any> {
  const r = await fetch('/api/provenance', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messageId }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'provenance HTTP ' + r.status);
  return d;
}

export async function saveFact(scope: string, id: string, patch: Partial<FactEntry>, expected?: Partial<FactEntry>): Promise<void> {
  await factsCall({ scope, op: 'edit', id, ...patch, expected });
}

export async function removeFact(scope: string, id: string, expected?: Partial<FactEntry>): Promise<void> {
  await factsCall({ scope, op: 'remove', ref: id, expected });
}

export interface CorrectionCandidate {
  id: string;
  scope: string;
  oldHint: string;
  newFact: string;
  evidence?: string;
  confidence?: number;
  source?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
}

export async function fetchCorrections(): Promise<{ ok: boolean; candidates: CorrectionCandidate[] }> {
  const r = await fetch('/api/corrections');
  if (!r.ok) throw new Error('corrections HTTP ' + r.status);
  return r.json();
}

export async function decideCorrection(id: string, action: 'approve' | 'reject'): Promise<void> {
  const r = await fetch('/api/corrections/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'corrections HTTP ' + r.status);
  if (d && d.ok === false) throw new Error(d.error || 'correction operation failed');
}

export interface ConflictCandidate {
  id: string;
  scope: string;
  oldText: string;
  newText: string;
  rule?: string;
  relation?: string;
  reason?: string;
  judge?: string;
  confidence?: number;
  status: 'pending' | 'approved' | 'rejected';
}

export async function fetchConflicts(): Promise<{ ok: boolean; candidates: ConflictCandidate[] }> {
  const r = await fetch('/api/conflicts');
  if (!r.ok) throw new Error('conflicts HTTP ' + r.status);
  return r.json();
}

export async function decideConflict(id: string, action: 'approve' | 'reject'): Promise<void> {
  const r = await fetch('/api/conflicts/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'conflicts HTTP ' + r.status);
  if (d && d.ok === false) throw new Error(d.error || 'conflict operation failed');
}

export interface StyleFeedback {
  id: string; score: number; reason?: string; text: string; context?: string; pairing?: string; ts?: number;
}
export interface StyleCorpus {
  id: string; text: string; kind: 'positive' | 'bad'; context?: string; pairing?: string; ts?: number;
}
export interface StyleState {
  model?: {source:string;provider:string;model:string;configured:boolean;error:string};
  ok: boolean;
  stats: { feedback: number; high: number; low: number; corpus: number; version: number; canUndo?: boolean; candidate: boolean };
  feedback: StyleFeedback[];
  corpus: StyleCorpus[];
  learnt: { updatedAt?: number; version?: number; styleCard?: string[]; negativeRules?: string[]; exemplars?: Array<{ context: string; reply: string }> };
  candidate: null | { createdAt?: number; evidence?: string[]; version?: number; styleCard?: string[]; negativeRules?: string[]; exemplars?: Array<{ context: string; reply: string }> };
}

export async function fetchStyle(): Promise<StyleState> {
  const r = await fetch('/api/style/data');
  if (!r.ok) throw new Error('style HTTP ' + r.status);
  return r.json();
}

export async function addStyleFeedback(body: { text: string; score: number; reason?: string }): Promise<void> {
  const r = await fetch('/api/style/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'style HTTP ' + r.status);
  assertOk(d, 'style operation failed');
}

export async function addStyleCorpus(body: { text: string; kind: 'positive' | 'bad' }): Promise<void> {
  const r = await fetch('/api/style/corpus', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'style HTTP ' + r.status);
  assertOk(d, 'style operation failed');
}

export async function styleAction(action: 'learn' | 'apply' | 'undo', options: object = {}): Promise<{ diff?: string }> {
  const r = await fetch('/api/style/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(options) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'style HTTP ' + r.status);
  return d;
}

interface BridgeStatus {
  running: boolean;
  stopFlag: boolean;
  unverified: boolean;
  alive: boolean;
  heartbeatFresh: boolean;
  authenticated: boolean;
  ready: boolean;
}

export interface ServicesState {
  stackStopped: boolean;
  legacyGuiSupervisor: boolean;
  signalsUnavailable: boolean;
  snowluma: { webui: boolean; onebot: boolean };
  qqTransport: BridgeStatus & {
    connected: boolean;
    starting: boolean;
    lastInboundAt?: number;
    lastOutboundAt?: number;
    lastError: string;
    selfId: string | null;
    nickname: string | null;
  };
  wechatBridge: BridgeStatus & {
    initialized: boolean;
    upstream: boolean;
    readyAt: string | null;
    pid: number | null;
  };
}

export async function startConsoleService(
  name: 'qq-transport' | 'wechat-bridge',
  body: Record<string, unknown> = {},
): Promise<{ ok: boolean; error?: string; alreadyRunning?: boolean }> {
  const r = await fetch('/api/services/' + name + '/start', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data: { ok?: boolean; error?: string; alreadyRunning?: boolean } = {};
  try { data = await r.json(); } catch { /* ignore */ }
  if (!r.ok) throw new Error(data.error || ('start HTTP ' + r.status));
  return { ok: Boolean(data.ok), alreadyRunning: data.alreadyRunning };
}

export async function stopConsoleService(
  name: 'qq-transport' | 'wechat-bridge',
): Promise<{ ok: boolean; stopped?: boolean; error?: string }> {
  const r = await fetch('/api/services/' + name + '/stop', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  let data: { ok?: boolean; stopped?: boolean; error?: string } = {};
  try { data = await r.json(); } catch { /* ignore */ }
  if (!r.ok) throw new Error(data.error || ('stop HTTP ' + r.status));
  return { ok: Boolean(data.ok), stopped: data.stopped };
}

export interface ModelProvider {
  id: string; label: string; baseUrl: string; model: string; models: string[]; hint?: string;
}
export interface ModelState {
  judge?: {provider:string; baseUrl:string; model:string; timeoutMs:number};
  judgeCurrent?: {provider:string; model:string; mock:boolean; timeoutMs:number};
  judgeFallback?: boolean;
  judgeWarning?: string;
  style?: StyleState['model'];
  ok: boolean;
  current: null | { provider: string; providerLabel: string; model: string; baseUrl: string; mock: boolean; keyMasked: string };
  providers: ModelProvider[];
  settings: { provider: string; baseUrl: string; model: string };
}
export async function fetchModel(): Promise<ModelState> {
  const r = await fetch('/api/model');
  if (!r.ok) throw new Error('model HTTP ' + r.status);
  return r.json();
}
export async function saveJudgeModel(body: { provider: string; baseUrl: string; model: string; timeoutMs?: number } | { follow:true }): Promise<void> {
  const r = await fetch('/api/model/judge', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'judge model HTTP ' + r.status);
}
export async function saveModel(body: { provider: string; baseUrl: string; model: string; apiKey?: string }): Promise<void> {
  const r = await fetch('/api/model', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'model HTTP ' + r.status);
}




export async function labelMemory(source:string,item:ReplySample,label:string){
  return replyRequest('feedback',{kind:'memory',source,key:item.key,revision:item.memoryRevision || 0,label});
}
export interface ReplySample {
  memoryLabel?:string; memoryRevision?:number;
  key: string; ts: number; context: string; text: string; score?: number;
  reason?: string; revision: number; includeContext: boolean;
}
export interface ReplyPage {
  source?: string;
  sources: { id: string; label: string; rated: number; pending: number }[];
  items: ReplySample[];
}
async function replyRequest(route: 'data'|'feedback', body: object) {
  const res = await fetch('/api/style/' + route, {
    method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok || !result.ok) throw Error(result.error || '读取或提交失败，请刷新');
  return result;
}
export function fetchReplies(source: string, rated: boolean): Promise<ReplyPage> {
  return replyRequest('data', { source, rated });
}
export function rateReply(source:string, item:ReplySample, score:number, reason:string, includeContext:boolean) {
  return replyRequest('feedback', {source, key:item.key, revision:item.revision, score, reason, includeContext});
}
