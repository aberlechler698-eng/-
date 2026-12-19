import type {
  AnalysisOverviewResponse,
  AnalysisRuleConfig,
  AutoCollectAnalysis,
  AutoCollectStatus,
  AutoCollectTrigger,
  DailyChecklistResponse,
  DomesticOAuthAppSummary,
  DomesticOverviewResponse,
  DomesticPlatformSpec,
  DomesticShopBinding,
  IssueRecord,
  LocalAiAnalysisRecord,
  LocalAiConfigMasked,
  LocalAiProvider,
  LocalAiSkillId,
  PlatformEntry,
  QianniuOverviewResponse,
  Shop,
  ShopDrilldownResponse,
  TrialTiming,
  UserAccount,
} from './types';

async function request<T>(url: string, userId: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('X-User-Id', userId);
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(url, { ...init, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `请求失败（HTTP ${resp.status}）`);
  }
  return data as T;
}

export const api = {
  listUsers: () => request<{ users: UserAccount[] }>('/api/users', 'admin'),
  resetDemo: (userId: string) => request<{ ok: boolean; message: string }>('/api/demo/reset', userId, { method: 'POST' }),
  resetShowcaseDemo: (userId: string) =>
    request<{ ok: boolean; shopCount: number; message: string }>('/api/demo/reset-showcase', userId, {
      method: 'POST',
    }),
  getChecklist: (userId: string) => request<DailyChecklistResponse>('/api/checklist', userId),
  listShops: (userId: string) => request<{ shops: Shop[] }>('/api/shops', userId),
  createShop: (userId: string, body: Record<string, unknown>) =>
    request<{ shop: Shop }>('/api/shops', userId, { method: 'POST', body: JSON.stringify(body) }),
  getDrilldown: (userId: string, shopId: string) =>
    request<ShopDrilldownResponse>(`/api/shops/${shopId}/drilldown`, userId),
  updateIssue: (
    userId: string,
    issueId: string,
    body: { status?: string; assignee?: string; note?: string; elapsedMinutes?: number | null },
  ) =>
    request<{ issue: IssueRecord }>(`/api/issues/${issueId}`, userId, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  previewImport: (userId: string, formData: FormData) =>
    request<{
      fileHash: string;
      headers: string[];
      detectedPiiHeaders: string[];
      suggestedMapping: Record<string, string | undefined>;
      totalRows: number;
      validRows: number;
      issueRows: number;
      inferredCoverageStartUtc: string | null;
      inferredCoverageEndUtc: string | null;
      sampleRows: Record<string, unknown>[];
      issuesPreview: Array<{ sourceRowNo: number; code: string; severity: string; message: string }>;
    }>('/api/imports/preview', userId, { method: 'POST', body: formData }),
  commitImport: (userId: string, formData: FormData) =>
    request<{ duplicate: boolean; message: string; issueCount: number }>(
      '/api/imports/commit',
      userId,
      { method: 'POST', body: formData },
    ),
  listSamples: (userId: string) =>
    request<{ samples: Array<{ key: string; fileName: string; note: string }> }>('/api/samples', userId),
  listTimings: (userId: string) => request<{ timings: TrialTiming[] }>('/api/timings', userId),
  addTiming: (userId: string, body: Record<string, unknown>) =>
    request<{ timing: TrialTiming }>('/api/timings', userId, { method: 'POST', body: JSON.stringify(body) }),
  getPlatforms: (userId: string) =>
    request<{ totalCandidatePlatforms: number; totalLiveVerifiedShops: number; entries: PlatformEntry[] }>(
      '/api/platforms',
      userId,
    ),
  updatePlatform: (userId: string, platformId: string, body: Record<string, unknown>) =>
    request<{ platform: PlatformEntry }>(`/api/platforms/${platformId}`, userId, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getDomesticPlatforms: (userId: string) =>
    request<{
      specs: DomesticPlatformSpec[];
      oauthApps: DomesticOAuthAppSummary[];
      domesticShops: DomesticShopBinding[];
    }>('/api/domestic/platforms', userId),
  saveDomesticOAuthApp: (userId: string, platform: string, body: Record<string, unknown>) =>
    request<{ app: DomesticOAuthAppSummary }>(`/api/domestic/apps/${platform}`, userId, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  createDomesticAuthorizeUrl: (userId: string, shopId: string, body?: { externalShopId?: string }) =>
    request<{
      shopId: string;
      shopName: string;
      platform: string;
      state: string;
      callbackUrl: string;
      authorizeUrl: string | null;
      requiresBrowserRedirect: boolean;
      grantMode: string;
      hint: string;
    }>(`/api/domestic/oauth/${shopId}/authorize-url`, userId, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),
  exchangeDomesticOAuth: (userId: string, shopId: string, body: { code?: string; externalShopId?: string }) =>
    request<{ configured: boolean; authStatus: string; lastTestMessage?: string }>(
      `/api/domestic/oauth/${shopId}/exchange`,
      userId,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  refreshDomesticOAuth: (userId: string, shopId: string) =>
    request<{ configured: boolean; authStatus: string; lastTestMessage?: string }>(
      `/api/domestic/oauth/${shopId}/refresh`,
      userId,
      { method: 'POST' },
    ),
  revokeDomesticOAuth: (userId: string, shopId: string) =>
    request<{ configured: boolean; authStatus: string; lastTestMessage?: string }>(
      `/api/domestic/oauth/${shopId}/revoke`,
      userId,
      { method: 'POST' },
    ),
  getDomesticCredentials: (userId: string, shopId: string) =>
    request<{
      configured: boolean;
      masked: {
        appKey: string;
        appSecret: string;
        accessToken: string;
        shopId: string;
        tokenMode: 'static' | 'managed';
        sourceId: string;
      } | null;
      lastTestStatus?: string;
      lastTestMessage?: string;
    }>(`/api/domestic/credentials/${shopId}`, userId),
  saveDomesticCredentials: (userId: string, shopId: string, body: Record<string, unknown>) =>
    request<{ configured: boolean }>(`/api/domestic/credentials/${shopId}`, userId, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  testDomesticConnection: (userId: string, body: Record<string, unknown>) =>
    request<{
      ok: boolean;
      platform: string;
      mode: string;
      gatewayUrl: string;
      methodTested: string;
      signaturePreview: string;
      message: string;
      rawSnippet?: string;
    }>('/api/domestic/test-connection', userId, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  syncDomesticShop: (userId: string, shopId: string, body: Record<string, unknown>) =>
    request<{
      mode: string;
      dataOrigin: string;
      ordersCount: number;
      refundsCount: number;
      duplicateOrders?: boolean;
      duplicateRefunds?: boolean;
      warnings: string[];
      signedPreview?: { gatewayUrl: string; method: string; signatureSample: string };
      syncMeta?: { strategy: string; pagesFetched: number; slices?: number; truncated: boolean };
      qianniuSummary?: QianniuOverviewResponse['shops'][number]['summary'];
    }>(`/api/domestic/sync/${shopId}`, userId, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getQianniuOverview: (userId: string) =>
    request<QianniuOverviewResponse>('/api/domestic/qianniu/overview', userId),
  getDomesticOverview: (userId: string, platform?: string) =>
    request<DomesticOverviewResponse>(
      platform ? `/api/domestic/overview?platform=${encodeURIComponent(platform)}` : '/api/domestic/overview',
      userId,
    ),
  resetShopRetryState: (userId: string, shopId: string) =>
    request<{ ok?: boolean }>(`/api/domestic/shops/${shopId}/reset-retry`, userId, { method: 'POST' }),
  getAutoCollectStatus: (userId: string) =>
    request<AutoCollectStatus>('/api/auto-collect/status', userId),
  triggerAutoCollect: (userId: string, triggerType: AutoCollectTrigger = 'MANUAL', force = false) =>
    request<{ run: NonNullable<AutoCollectStatus['latestRun']>; skipped: boolean; status: AutoCollectStatus }>(
      '/api/auto-collect/trigger',
      userId,
      { method: 'POST', body: JSON.stringify({ triggerType, force }) },
    ),
  getAnalysisOverview: (userId: string) =>
    request<AnalysisOverviewResponse>('/api/analysis/overview', userId),
  updateAnalysisRules: (userId: string, body: Partial<AnalysisRuleConfig>) =>
    request<{ ruleConfig: AnalysisRuleConfig; analysis: AutoCollectAnalysis }>(
      '/api/analysis/rules',
      userId,
      { method: 'PUT', body: JSON.stringify(body) },
    ),
  updateLocalAiConfig: (
    userId: string,
    body: {
      enabled?: boolean;
      provider?: LocalAiProvider;
      baseUrl?: string;
      model?: string;
      apiKey?: string;
      timeoutMs?: number;
      temperature?: number;
      skillIds?: LocalAiSkillId[];
      localOnlyGuard?: boolean;
    },
  ) =>
    request<{ config: LocalAiConfigMasked }>('/api/local-ai/config', userId, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  testLocalAi: (
    userId: string,
    body?: { provider?: LocalAiProvider; baseUrl?: string; model?: string; apiKey?: string; localOnlyGuard?: boolean },
  ) =>
    request<{ ok: boolean; provider: LocalAiProvider; baseUrl: string; models: string[]; message: string }>(
      '/api/local-ai/test',
      userId,
      { method: 'POST', body: JSON.stringify(body ?? {}) },
    ),
  previewLocalAiPrompt: (userId: string, body: { focusQuestion?: string; skillIds?: LocalAiSkillId[] }) =>
    request<{
      systemPrompt: string;
      userPrompt: string;
      promptPreview: string;
      skillIds: LocalAiSkillId[];
      dataMode: string;
      piiGuarantee: string;
    }>('/api/local-ai/preview-prompt', userId, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  runLocalAiAnalyze: (userId: string, body: { focusQuestion?: string; skillIds?: LocalAiSkillId[] }) =>
    request<{ record: LocalAiAnalysisRecord; analysis: AutoCollectAnalysis }>(
      '/api/local-ai/analyze',
      userId,
      { method: 'POST', body: JSON.stringify(body) },
    ),
};
