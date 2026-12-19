export interface UserAccount {
  id: string;
  username: string;
  displayName: string;
  role: 'MANAGER' | 'OPERATOR';
  title: string;
  authorizedShopIds: string[];
}

export interface Shop {
  id: string;
  code: string;
  name: string;
  platform: string;
  site: string;
  reportTimezone: string;
  defaultCurrency: string;
  ownerName: string;
  dataSourceType: string;
  operatingMode: string;
  erpSource: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface CurrencyBreakdown {
  currency: string;
  prevOrderCount: number;
  prevOrderAmount: number | null;
  prevRefundAmount: number | null;
  currOrderCount: number;
  currRefunded168hCount: number;
  currOrderAmount: number | null;
  currRefundAmount: number | null;
  hasReliableAmount: boolean;
}

export interface SkuBreakdown {
  sku: string;
  productName: string;
  prevPaidCount: number;
  prevRefunded168hCount: number;
  prevRate: number | null;
  currPaidCount: number;
  currRefunded168hCount: number;
  currRate: number | null;
  deltaPctPoints: number | null;
  shareOfCurrRefunds: number;
  shareOfCurrOrders: number;
  currencies: string[];
  topReasons: Array<{ reason: string; count: number }>;
}

export interface SubOrderEvidence {
  compositeKey: string;
  subOrderIdMasked: string;
  subOrderIdRef: string;
  orderIdRef: string;
  sku: string;
  productName: string;
  batchPeriod: 'prev' | 'curr' | 'observing';
  paidAtUtc: string;
  paidAtLocal: string;
  amount: number | null;
  currency: string;
  isRefunded168h: boolean;
  firstSuccessRefundAtUtc: string | null;
  firstSuccessRefundAtLocal: string | null;
  hoursToFirstSuccessRefund: number | null;
  successRefundEventCount: number;
  hasExact168hExclusion: boolean;
  refundReasons: string[];
  orderBatchId: string;
  orderRowNo: number;
  refundBatchIds: string[];
  refundRowNos: number[];
}

export interface StatisticalCheck {
  standardErrorPctPoints: number | null;
  zScore: number | null;
  pValueApprox: number | null;
  isSignificant95: boolean | null;
  note: string;
}

export interface ChecklistItem {
  shop: Shop;
  snapshot: {
    id: string;
    ruleVersion: string;
    dataOrigin: 'DEMO' | 'REAL';
    status: 'TRIGGERED' | 'NORMAL' | 'BELOW_MIN_SAMPLE' | 'DATA_ISSUE';
    isTriggered: boolean;
    tCutoffUtc: string | null;
    prevDenom: number;
    prevNumer: number;
    currDenom: number;
    currNumer: number;
    deltaPctPoints: number | null;
    systemHint: string;
    nextAction: string;
    revisionNo: number;
    isRevised: boolean;
    prevRangeLocalLabel: string | null;
    currRangeLocalLabel: string | null;
    observingRangeLocalLabel: string | null;
    observingOrderCount: number;
    statisticalCheck: StatisticalCheck;
    dataIssues: Array<{ code: string; message: string }>;
    currencyBreakdowns: CurrencyBreakdown[];
    topSku: SkuBreakdown | null;
    computedAt: string;
  };
  lastImportAt: string | null;
  openIssues: Array<{
    id: string;
    issueKind: string;
    status: 'pending' | 'in_progress' | 'resolved' | 'false_positive';
    title: string;
    assignee: string;
    note: string;
    triggerCount: number;
    isRevised: boolean;
    updatedAt: string;
  }>;
  unresolvedParseIssues: Array<{
    id: string;
    batchId: string;
    dataType: string;
    sourceRowNo: number;
    code: string;
    severity: string;
    message: string;
    rawSnippet: string;
  }>;
}

export interface DailyChecklistResponse {
  user: UserAccount;
  ruleConfig?: AnalysisRuleConfig;
  summary: {
    totalAuthorizedShops: number;
    comparableShopCount: number;
    businessAnomalyCount: number;
    dataProblemCount: number;
    openIssueCount: number;
    latestCutoffUtc: string | null;
    lastImportAt: string | null;
    realShopCount: number;
    demoShopCount: number;
    realBusinessAcceptanceStatus: 'DEMO_ONLY_UNVERIFIED' | 'HAS_REAL_IMPORT_PENDING_REVIEW';
  };
  businessAnomalies: ChecklistItem[];
  dataProblems: ChecklistItem[];
  normalOrLowSample: ChecklistItem[];
  allItems: ChecklistItem[];
}

export interface IssueRecord {
  id: string;
  shopId: string;
  ruleVersion: string;
  issueKind: string;
  dataOrigin: 'DEMO' | 'REAL';
  status: 'pending' | 'in_progress' | 'resolved' | 'false_positive';
  title: string;
  assignee: string;
  note: string;
  triggerCount: number;
  isRevised: boolean;
  elapsedMinutes: number | null;
  createdAt: string;
  updatedAt: string;
  logs: Array<{
    id: string;
    actionType: string;
    actor: string;
    fromStatus: string | null;
    toStatus: string | null;
    message: string;
    snapshotId: string | null;
    createdAt: string;
  }>;
}

export interface ShopDrilldownResponse {
  shop: Shop;
  latestSnapshot: {
    id: string;
    revisionNo: number;
    isRevised: boolean;
    dataOrigin: 'DEMO' | 'REAL';
    computedAt: string;
    result: {
      shopId: string;
      ruleVersion: string;
      dataOrigin: 'DEMO' | 'REAL';
      status: string;
      isTriggered: boolean;
      systemHint: string;
      nextAction: string;
      tCutoffUtc: string | null;
      prevRangeLocalLabel: string | null;
      currRangeLocalLabel: string | null;
      observingRangeLocalLabel: string | null;
      prevDenom: number;
      prevNumer: number;
      prevRate: number | null;
      currDenom: number;
      currNumer: number;
      currRate: number | null;
      observingOrderCount: number;
      deltaPctPoints: number | null;
      statisticalCheck: StatisticalCheck;
      dataIssues: Array<{ code: string; message: string }>;
      parseIssueCount: number;
      shippingOnlyRefundCount: number;
      unattributableRefundCount: number;
      sourceBatchIds: string[];
      currencyBreakdowns: CurrencyBreakdown[];
      skuBreakdowns: SkuBreakdown[];
      evidences: SubOrderEvidence[];
    };
  };
  snapshotHistory: Array<{
    id: string;
    revisionNo: number;
    isLatest: boolean;
    isRevised: boolean;
    status: string;
    dataOrigin: string;
    prevNumer: number;
    prevDenom: number;
    currNumer: number;
    currDenom: number;
    deltaPctPoints: number | null;
    systemHint: string;
    computedAt: string;
  }>;
  batches: Array<{
    id: string;
    dataType: string;
    sourceType: string;
    dataOrigin: string;
    fileName: string;
    coverageStartUtc: string;
    coverageEndUtc: string;
    isCoverageVerified: boolean;
    rowCount: number;
    validRowCount: number;
    issueRowCount: number;
    importedBy: string;
    importedAt: string;
  }>;
  issues: IssueRecord[];
  parseIssues: Array<{
    id: string;
    batchId: string;
    dataType: string;
    sourceRowNo: number;
    code: string;
    severity: string;
    message: string;
    rawSnippet: string;
    resolved: boolean;
    createdAt: string;
  }>;
}

export interface PlatformEntry {
  id: string;
  orderNo: number;
  name: string;
  category: string;
  priority: string;
  orderApiStatus: string;
  refundApiStatus: string;
  authSummary: string;
  readOnlyEndpoints: string[];
  keyCaveats: string[];
  reusableSdkLinks: Array<{ label: string; url: string }>;
  docLinks: Array<{ label: string; url: string }>;
  companyInUse: boolean;
  erpCovered: string;
  ownerName: string;
  liveVerifiedShops: number;
  fiveStage: {
    accessible: string;
    readableOrders: string;
    readableAfterSales: string;
    computable168hRate: string;
    sustainableSync: string;
  };
  note: string;
  updatedAt: string | null;
}

export interface TrialTiming {
  id: string;
  workDate: string;
  operatorName: string;
  shopScope: string;
  mode: 'BASELINE_REPLAY' | 'SYSTEM_TRIAL';
  exportMinutes: number;
  checkMinutes: number;
  recordMinutes: number;
  totalMinutes: number;
  baselineMinutes: number | null;
  anomalyVerified: boolean;
  note: string;
  createdAt: string;
}

export interface DomesticPlatformSpec {
  id: 'taobao' | 'doudian' | 'jd' | 'pinduoduo' | 'xiaohongshu' | 'weixin_store';
  name: string;
  gatewayUrl: string;
  signAlgorithm: string;
  contractStatus: 'DOCUMENTED' | 'PARTIAL_SCHEMA_LOGIN_REQUIRED';
  upstreamSource: string;
  requiredCredFields: string[];
  orderEndpoints: string[];
  refundEndpoints: string[];
  authGateWarning: string;
  caveats: string[];
}

export type OAuthGrantMode = 'authorization_code' | 'authorization_self' | 'client_credential';

export interface DomesticOAuthAppSummary {
  meta: {
    platform: DomesticPlatformSpec['id'];
    name: string;
    defaultGrantMode: OAuthGrantMode;
    supportedGrantModes: OAuthGrantMode[];
    authorizeBaseUrl: string | null;
    tokenEndpoint: string;
    refreshEndpoint: string;
    requiresBrowserRedirect: boolean;
    defaultScope: string;
    refreshRuleNote: string;
    docReference: string;
    merchantLoginUrl?: string;
    developerConsoleUrl?: string;
  };
  configured: boolean;
  appKeyMasked: string;
  appKeyRaw: string;
  appSecretMasked: string;
  redirectUri: string;
  scope: string;
  serviceId: string;
  grantMode: OAuthGrantMode;
  updatedAt: string | null;
}

export interface DomesticShopBinding {
  shop: Shop;
  hasCredentials: boolean;
  authStatus: 'UNBOUND' | 'AUTHORIZED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED';
  expiresAtUtc: string | null;
  refreshExpiresAtUtc: string | null;
  externalSubjectId: string;
  externalSubjectName: string;
  scopes: string[];
  grantMode: string;
  lastTestStatus: string;
  lastTestMessage: string;
  lastTestedAt: string | null;
}

export interface QianniuFieldMappingItem {
  domain: '订单' | '子订单' | '退款售后' | '隐私剥离';
  qianniuLabel: string;
  topApiField: string;
  exportHeaders: string[];
  internalField: string;
  syncPolicy: 'SYNCED' | 'DERIVED' | 'STRIPPED_PII';
  note: string;
}

export interface QianniuShopSummary {
  shopId: string;
  shopName: string;
  shopCode: string;
  tradeTotal: number;
  tradeStatusCounts: {
    toShip: number;
    shipped: number;
    finished: number;
    closedPaid: number;
    unpaid: number;
    other: number;
  };
  refundTotal: number;
  refundStatusCounts: {
    waitSellerAgree: number;
    waitBuyerReturn: number;
    waitSellerConfirm: number;
    sellerRefused: number;
    succeeded: number;
    closed: number;
    unknown: number;
  };
  refundBreakdown: {
    onsaleCount: number;
    aftersaleCount: number;
    refundOnlyCount: number;
    returnRefundCount: number;
    beforeShipCount: number;
    afterShipCount: number;
    csIntervenedCount: number;
    needsSellerActionCount: number;
  };
  topReasons: Array<{ reason: string; count: number }>;
  dataCoverageNote: string;
}

export interface QianniuShopCard {
  shop: Shop;
  authStatus: 'UNBOUND' | 'AUTHORIZED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED';
  externalSubjectId: string;
  externalSubjectName: string;
  expiresAtUtc: string | null;
  lastTestedAt: string | null;
  lastTestStatus: string;
  lastTestMessage: string;
  lastSyncAt: string | null;
  lastSourceType: string | null;
  coverageStartUtc: string | null;
  coverageEndUtc: string | null;
  batchCount: number;
  dataOrigin: 'DEMO' | 'REAL';
  snapshotStatus: string;
  currNumer: number;
  currDenom: number;
  prevNumer: number;
  prevDenom: number;
  deltaPctPoints: number | null;
  summary: QianniuShopSummary;
}

export interface QianniuOverviewResponse {
  appConfigured: boolean;
  redirectUri: string;
  spec: DomesticPlatformSpec;
  totals: {
    shopCount: number;
    authorizedShopCount: number;
    tradeTotal: number;
    toShip: number;
    shipped: number;
    finished: number;
    closedPaid: number;
    refundTotal: number;
    needsSellerAction: number;
    csIntervened: number;
    onsale: number;
    aftersale: number;
    refundOnly: number;
    returnRefund: number;
    beforeShip: number;
    afterShip: number;
  };
  shops: QianniuShopCard[];
  fieldMappings: QianniuFieldMappingItem[];
  syncBoundaries: string[];
}

export type AutoCollectTrigger = 'STARTUP' | 'APP_OPEN' | 'DAILY_0800' | 'MANUAL';

export interface AutoCollectShopResult {
  shopId: string;
  shopName: string;
  platform: string;
  collectStatus: 'SYNCED_LIVE' | 'SKIPPED_UNBOUND' | 'SKIPPED_EXPIRED' | 'SKIPPED_UNSUPPORTED' | 'FAILED';
  message: string;
  ordersCount: number;
  refundsCount: number;
  duplicateOrders?: boolean;
  duplicateRefunds?: boolean;
  recomputedStatus: string;
  dataOrigin: 'DEMO' | 'REAL';
}

export interface DiagnosisInsight {
  id: string;
  dimension:
    | 'REFUND_168H'
    | 'DATA_QUALITY'
    | 'PENDING_SHIP'
    | 'SHOP_IMBALANCE'
    | 'AUTH_HEALTH'
    | 'SKU_CONCENTRATION'
    | 'MIX_RATE_SHIFT';
  level: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  metric?: string;
  action: string;
  ruleId?: string;
  thresholdLabel?: string;
  shopId?: string;
  shopName?: string;
  platform?: string;
  sku?: string;
  dataOrigin: 'DEMO' | 'REAL' | 'MIXED';
}

export interface AnalysisRuleConfig {
  refundDeltaWarnPp: number;
  refundDeltaCriticalPp: number;
  minSampleDenom: number;
  skuConcentrationWarnPct: number;
  skuConcentrationCriticalPct: number;
  skuConcentrationMinCount: number;
  pendingShipWarnHours: number;
  pendingShipCriticalHours: number;
  shopRefundShareWarnPct: number;
  mixShiftShareThresholdPct: number;
  authExpireWarnHours: number;
  volumeGapRatio: number;
}

export interface MixRateSegment {
  sku: string;
  productName: string;
  prevSharePct: number;
  currSharePct: number;
  prevRatePct: number;
  currRatePct: number;
  rateEffectPp: number;
  mixEffectPp: number;
  totalContributionPp: number;
}

export interface ShopMixRateDecomposition {
  shopId: string;
  shopName: string;
  platform: string;
  dataOrigin: 'DEMO' | 'REAL';
  prevRatePct: number;
  currRatePct: number;
  totalDeltaPp: number;
  rateEffectPp: number;
  mixEffectPp: number;
  rateShareOfDeltaPct: number | null;
  mixShareOfDeltaPct: number | null;
  driver: 'RATE_DRIVEN' | 'MIX_DRIVEN' | 'MIXED' | 'STABLE' | 'INSUFFICIENT';
  summary: string;
  segments: MixRateSegment[];
}

export interface RuleEvaluationTrace {
  ruleId: string;
  ruleName: string;
  dimension: DiagnosisInsight['dimension'];
  thresholdLabel: string;
  hitCount: number;
  status: 'HIT' | 'CLEAR' | 'SKIPPED';
  note: string;
}

export type LocalAiProvider = 'ollama' | 'openai_compatible';
export type LocalAiSkillId = 'metric-movement-explainer' | 'ecommerce-returns-management';

export interface LocalAiConfigMasked {
  enabled: boolean;
  provider: LocalAiProvider;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  temperature: number;
  skillIds: LocalAiSkillId[];
  localOnlyGuard: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export interface SkillPlaybookMeta {
  id: LocalAiSkillId;
  name: string;
  repoUrl: string;
  starsLabel: string;
  license: string;
  summary: string;
  installCommand: string;
  fileRelativePath: string;
  loadedFrom: 'DISK_FILE' | 'EMBEDDED_FALLBACK';
  contentPreview: string;
}

export interface LocalAiSpecialFinding {
  headline: string;
  severity: 'critical' | 'warning' | 'info';
  shopName?: string;
  hypothesis: string;
  evidenceCited: string;
  rejectedHypothesis?: string;
  recommendedAction: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface LocalAiAnalysisRecord {
  id: string;
  createdAtUtc: string;
  provider: LocalAiProvider;
  baseUrl: string;
  model: string;
  skillIds: LocalAiSkillId[];
  dataMode: 'DEMO_ONLY' | 'MIXED' | 'REAL_ONLY';
  focusQuestion: string;
  status: 'SUCCEEDED' | 'OFFLINE' | 'ERROR';
  durationMs: number;
  promptPreview: string;
  headline: string;
  dataChecksSummary: string;
  findings: LocalAiSpecialFinding[];
  nextActions: string[];
  rawResponse: string;
  errorMessage: string;
}

export interface AnalysisOverviewResponse {
  ruleConfig: AnalysisRuleConfig;
  analysis: AutoCollectAnalysis;
  skills: SkillPlaybookMeta[];
  localAiConfig: LocalAiConfigMasked;
  history: LocalAiAnalysisRecord[];
}

export interface DiagnosisTaskSuggestion {
  id: string;
  insightId: string;
  title: string;
  ownerRole: '客服' | '仓储' | '运营' | '数据';
  priority: 'P0' | 'P1' | 'P2';
  dueAtUtc: string;
  reason: string;
  shopId?: string;
  shopName?: string;
  platform?: string;
}

export interface AutoCollectAnalysis {
  generatedAtUtc: string;
  dataMode: 'DEMO_ONLY' | 'MIXED' | 'REAL_ONLY';
  summary: {
    totalShops: number;
    liveSyncedShops: number;
    localAnalyzedShops: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    pendingShipTotal: number;
    pendingShipOver24h: number;
    pendingShipOver36h: number;
    shippingStatusAvailable: boolean;
    refundConcentrationTopShop: { shopId: string; shopName: string; count: number; sharePct: number } | null;
    currencyTotals: Array<{ currency: string; orderCount: number; paidAmount: number | null }>;
  };
  ruleConfig?: AnalysisRuleConfig;
  ruleTraces?: RuleEvaluationTrace[];
  mixRateDecompositions?: ShopMixRateDecomposition[];
  insights: DiagnosisInsight[];
  tasks: DiagnosisTaskSuggestion[];
}

export interface AutoCollectRun {
  id: string;
  triggerType: AutoCollectTrigger;
  status: 'COMPLETED' | 'PARTIAL' | 'SKIPPED_COOLDOWN' | 'FAILED';
  startedAtUtc: string;
  finishedAtUtc: string;
  durationMs: number;
  summaryMessage: string;
  cooldownRemainingMs: number;
  shopResults: AutoCollectShopResult[];
  analysis: AutoCollectAnalysis | null;
}

export interface AutoCollectStatus {
  cooldownMs: number;
  scheduleLabel: string;
  schedulerRunning: boolean;
  isRunningNow: boolean;
  nextScheduledAtUtc: string;
  lastEffectiveRunAtUtc: string | null;
  cooldownRemainingMs: number;
  canRunNow: boolean;
  latestRun: AutoCollectRun | null;
  lastEffectiveRun: AutoCollectRun | null;
  recentRuns: AutoCollectRun[];
  tokenPolicies?: Record<string, PlatformTokenRefreshPolicy>;
  shopSyncStates?: ShopSyncState[];
}

export interface PlatformTokenRefreshPolicy {
  platform: string;
  typicalAccessTtlHours: number;
  refreshBeforeExpiryMs: number;
  allowRefreshAfterExpiry: boolean;
  maxRemainingToRefreshMs?: number;
  policySummary: string;
}

export interface ShopSyncState {
  shopId: string;
  consecutiveFailures: number;
  nextRetryAtUtc: string | null;
  retryPaused: boolean;
  lastError: string;
  lastTokenRefreshAtUtc: string | null;
  lastTokenRefreshStatus: string;
  lastSuccessAtUtc: string | null;
  updatedAtUtc: string;
}

export interface DomesticOverviewResponse {
  byPlatform: Array<{
    platform: DomesticPlatformSpec['id'];
    name: string;
    contractStatus: 'DOCUMENTED' | 'PARTIAL_SCHEMA_LOGIN_REQUIRED';
    appConfigured: boolean;
    shopCount: number;
    authorizedCount: number;
    tradeTotal: number;
    refundTotal: number;
    needsSellerAction: number;
    csIntervened: number;
    tokenPolicy: PlatformTokenRefreshPolicy;
    links?: {
      portalAuthUrl: string;
      merchantLoginUrl: string;
      developerConsoleUrl: string;
      authorizeBaseUrl: string | null;
      docReference: string;
    };
  }>;
  shops: Array<{
    shop: Shop;
    platform: DomesticPlatformSpec['id'];
    authStatus: 'UNBOUND' | 'AUTHORIZED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED';
    externalSubjectId: string;
    externalSubjectName: string;
    expiresAtUtc: string | null;
    lastSyncAt: string | null;
    lastSourceType: string | null;
    batchCount: number;
    dataOrigin: 'DEMO' | 'REAL';
    snapshotStatus: string;
    currNumer: number;
    currDenom: number;
    prevNumer: number;
    prevDenom: number;
    deltaPctPoints: number | null;
    syncState: ShopSyncState | null;
    tokenPolicy: PlatformTokenRefreshPolicy;
    links?: {
      loginRedirectUrl: string;
      merchantLoginUrl: string;
      developerConsoleUrl: string;
      authorizeBaseUrl: string | null;
      docReference: string;
    };
    summary: QianniuShopSummary & { platform: string; statusLegend: string };
  }>;
  tokenPolicies: Record<string, PlatformTokenRefreshPolicy>;
  fieldMappings: QianniuFieldMappingItem[];
}
