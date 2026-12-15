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
  adapter: { ok: boolean; status?: number; error?: string };
  wechat: { ready: boolean; readyAt: string | null; pid: number | null; alive: boolean };
  qqTransport: null | {
    connected?: boolean;
    starting?: boolean;
    lastInboundAt?: number;
    lastOutboundAt?: number;
    lastError?: string;
    selfId?: string;
    nickname?: string;
  };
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

export async function fetchPersona(): Promise<string> {
  const r = await fetch('/api/persona');
  if (!r.ok) throw new Error('persona HTTP ' + r.status);
  const d = await r.json();
  return String(d.persona || '');
}

export async function savePersona(persona: string): Promise<void> {
  const r = await fetch('/api/persona', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ persona }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'save persona HTTP ' + r.status);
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
  platform: 'qq' | 'wechat';
  userId: string;
  nickname?: string;
  realName?: string;
  displayName?: string;
}

export interface IdentityCandidate {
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
  identities: Record<string, { id: string; label: string; members: IdentityMember[]; updatedAt: number }>;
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

export async function saveIdentityMember(body: {
  id: string; label: string; platform: 'qq' | 'wechat'; userId: string; nickname?: string; aliases?: string[];
  groupChatId?: string; groupAlias?: string; groupVisible?: boolean;
}): Promise<void> {
  const r = await fetch('/api/identity/member', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      id: body.id, label: body.label, aliases: body.aliases || [],
      members: [{
        platform: body.platform, userId: body.userId, nickname: body.nickname, displayName: body.nickname,
        groups: body.groupChatId ? [{ chatId: body.groupChatId, alias: body.groupAlias || '', visible: body.groupVisible !== false }] : [],
      }],
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'identity member HTTP ' + r.status);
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

export async function saveFact(scope: string, id: string, patch: Partial<FactEntry>): Promise<void> {
  await factsCall({ scope, op: 'edit', id, ...patch });
}

export async function removeFact(scope: string, id: string): Promise<void> {
  await factsCall({ scope, op: 'remove', ref: id });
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
  ok: boolean;
  stats: { feedback: number; high: number; low: number; corpus: number; version: number; candidate: boolean };
  feedback: StyleFeedback[];
  corpus: StyleCorpus[];
  learnt: { version?: number; styleCard?: string[]; negativeRules?: string[]; exemplars?: Array<{ context: string; reply: string }> };
  candidate: null | { version?: number; styleCard?: string[]; negativeRules?: string[]; exemplars?: Array<{ context: string; reply: string }> };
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

export async function styleAction(action: 'learn' | 'apply' | 'undo'): Promise<{ diff?: string }> {
  const r = await fetch('/api/style/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'style HTTP ' + r.status);
  return d;
}

export interface ServicesState {
  snowluma: { webui: boolean; onebot: boolean };
  qqTransport: { running: boolean; lastError: string };
  wechatBridge: { running: boolean; ready: boolean; stopFlag: boolean };
}

export async function fetchServices(): Promise<ServicesState> {
  const r = await fetch('/api/services');
  if (!r.ok) throw new Error('services HTTP ' + r.status);
  return r.json();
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
export async function saveJudgeModel(body: { provider: string; baseUrl: string; model: string; apiKey?: string; timeoutMs?: number }): Promise<void> {
  const r = await fetch('/api/model/judge', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'judge model HTTP ' + r.status);
}
export async function saveModel(body: { provider: string; baseUrl: string; model: string; apiKey?: string }): Promise<void> {
  const r = await fetch('/api/model', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'model HTTP ' + r.status);
}



