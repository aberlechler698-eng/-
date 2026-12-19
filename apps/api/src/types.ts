import {
  BatchDataType,
  DataOrigin,
  DataSourceType,
  IssueKind,
  IssueWorkflowStatus,
  OperatingMode,
  ParseIssue,
  ShopInspectionResult,
} from '@inspector/core-engine';

export interface UserAccount {
  id: string;
  username: string;
  displayName: string;
  role: 'MANAGER' | 'OPERATOR';
  title: string;
  authorizedShopIds: string[];
}

export interface CreateShopInput {
  code: string;
  name: string;
  platform: string;
  site: string;
  reportTimezone: string;
  defaultCurrency: string;
  ownerName: string;
  dataSourceType?: DataSourceType;
  operatingMode?: OperatingMode;
  erpSource?: string | null;
}

export interface SnapshotRecord {
  id: string;
  shopId: string;
  ruleVersion: string;
  dataOrigin: DataOrigin;
  status: string;
  isTriggered: boolean;
  tCutoffUtc: string | null;
  prevDenom: number;
  prevNumer: number;
  currDenom: number;
  currNumer: number;
  deltaPctPoints: number | null;
  systemHint: string;
  revisionNo: number;
  isLatest: boolean;
  isRevised: boolean;
  previousSnapshotId: string | null;
  fingerprint: string;
  computedAt: string;
  result: ShopInspectionResult;
}

export interface SnapshotHistoryItem {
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
}

export interface IssueLogRecord {
  id: string;
  actionType: string;
  actor: string;
  fromStatus: string | null;
  toStatus: string | null;
  message: string;
  snapshotId: string | null;
  createdAt: string;
}

export interface IssueEntity {
  id: string;
  shopId: string;
  ruleVersion: string;
  issueKind: IssueKind;
  dataOrigin: DataOrigin;
  status: IssueWorkflowStatus;
  title: string;
  assignee: string;
  note: string;
  latestSnapshotId: string;
  triggerCount: number;
  isRevised: boolean;
  elapsedMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface IssueRecord extends IssueEntity {
  logs: IssueLogRecord[];
}

export interface StoredParseIssue extends ParseIssue {
  id: string;
  resolved: boolean;
  createdAt: string;
}

export interface UpdateIssueInput {
  status?: IssueWorkflowStatus;
  assignee?: string;
  note?: string;
  elapsedMinutes?: number | null;
}

export interface TrialTimingRecord {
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

export interface AddTrialTimingInput {
  workDate: string;
  operatorName: string;
  shopScope: string;
  mode: 'BASELINE_REPLAY' | 'SYSTEM_TRIAL';
  exportMinutes: number;
  checkMinutes: number;
  recordMinutes: number;
  baselineMinutes?: number | null;
  anomalyVerified: boolean;
  note?: string;
}

export interface PlatformCheckNote {
  platformId: string;
  companyInUse: boolean;
  erpCovered: string;
  ownerName: string;
  liveVerifiedShops: number;
  accessible: string;
  readableOrders: string;
  readableAfterSales: string;
  computable168hRate: string;
  sustainableSync: string;
  note: string;
  updatedAt: string;
}

export interface UpdatePlatformCheckInput {
  companyInUse?: boolean;
  erpCovered?: string;
  ownerName?: string;
  liveVerifiedShops?: number;
  accessible?: string;
  readableOrders?: string;
  readableAfterSales?: string;
  computable168hRate?: string;
  sustainableSync?: string;
  note?: string;
}

export interface DuplicateBatchLookup {
  shopId: string;
  dataType: BatchDataType;
  fileHash: string;
  coverageStartUtc: string;
  coverageEndUtc: string;
}

export type ShopAuthStatus = 'UNBOUND' | 'AUTHORIZED' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED';

export interface ShopApiCredentialRow {
  shopId: string;
  platform: string;
  encryptedPayload: string;
  authStatus: ShopAuthStatus;
  expiresAtUtc: string | null;
  refreshExpiresAtUtc: string | null;
  externalSubjectId: string;
  externalSubjectName: string;
  scopesJson: string;
  grantMode: string;
  lastTestStatus: string;
  lastTestMessage: string;
  lastTestedAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface PlatformAppRow {
  platform: string;
  appKey: string;
  encryptedAppSecret: string;
  redirectUri: string;
  scope: string;
  serviceId: string;
  grantMode: string;
  updatedBy: string;
  updatedAt: string;
}

export interface OAuthStateRow {
  state: string;
  shopId: string;
  platform: string;
  grantMode: string;
  externalShopId: string;
  initiatedBy: string;
  createdAt: string;
  expiresAtUtc: string;
  consumedAtUtc: string | null;
}

export type AutoCollectTrigger = 'STARTUP' | 'APP_OPEN' | 'DAILY_0800' | 'MANUAL';

export type AutoCollectRunStatus = 'COMPLETED' | 'PARTIAL' | 'SKIPPED_COOLDOWN' | 'FAILED';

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
  dataOrigin: DataOrigin;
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

/** 可配置的确定性分析规则阈值（持久化于 SQLite app_settings） */
export interface AnalysisRuleConfig {
  /** 168h 退款率涨幅注意阈值（百分点） */
  refundDeltaWarnPp: number;
  /** 168h 退款率涨幅严重阈值（百分点） */
  refundDeltaCriticalPp: number;
  /** 最小可比样本分母门槛 */
  minSampleDenom: number;
  /** 单 SKU 退款集中度注意阈值（%） */
  skuConcentrationWarnPct: number;
  /** 单 SKU 退款集中度严重阈值（%） */
  skuConcentrationCriticalPct: number;
  /** 单 SKU 退款集中度最小笔数 */
  skuConcentrationMinCount: number;
  /** 待发货超时预警（小时） */
  pendingShipWarnHours: number;
  /** 待发货超时严重（小时） */
  pendingShipCriticalHours: number;
  /** 跨店退款集中度预警（%） */
  shopRefundShareWarnPct: number;
  /** Mix vs. Rate 分解中判定为“结构主导”或“率升主导”的最小占比（%） */
  mixShiftShareThresholdPct: number;
  /** OAuth 令牌到期预警窗口（小时） */
  authExpireWarnHours: number;
  /** 跨店单量差距提示倍数 */
  volumeGapRatio: number;
}

export const DEFAULT_ANALYSIS_RULE_CONFIG: AnalysisRuleConfig = {
  refundDeltaWarnPp: 3.0,
  refundDeltaCriticalPp: 5.0,
  minSampleDenom: 100,
  skuConcentrationWarnPct: 40,
  skuConcentrationCriticalPct: 60,
  skuConcentrationMinCount: 3,
  pendingShipWarnHours: 24,
  pendingShipCriticalHours: 36,
  shopRefundShareWarnPct: 60,
  mixShiftShareThresholdPct: 55,
  authExpireWarnHours: 24,
  volumeGapRatio: 2.0,
};

/** 单个 SKU 的 Kitagawa 率/结构分解项 */
export interface MixRateSegment {
  sku: string;
  productName: string;
  prevSharePct: number;
  currSharePct: number;
  prevRatePct: number;
  currRatePct: number;
  /** 率效应（百分点）：自身退货/退款率变化贡献 */
  rateEffectPp: number;
  /** 结构效应（百分点）：订单占比变化贡献 */
  mixEffectPp: number;
  /** 合计贡献（百分点）= rateEffectPp + mixEffectPp */
  totalContributionPp: number;
}

/** 店铺级 Kitagawa Mix vs. Rate 退款率变化分解（源自 metric-movement-explainer Skill） */
export interface ShopMixRateDecomposition {
  shopId: string;
  shopName: string;
  platform: string;
  dataOrigin: DataOrigin;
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

/** 规则执行审计记录（让用户明确看到每条规则阈值与命中状态） */
export interface RuleEvaluationTrace {
  ruleId: string;
  ruleName: string;
  dimension: DiagnosisInsight['dimension'];
  thresholdLabel: string;
  hitCount: number;
  status: 'HIT' | 'CLEAR' | 'SKIPPED';
  note: string;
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

/** 本地部署 AI 接入协议 */
export type LocalAiProvider = 'ollama' | 'openai_compatible';

export type LocalAiSkillId = 'metric-movement-explainer' | 'ecommerce-returns-management';

export interface LocalAiConfig {
  enabled: boolean;
  provider: LocalAiProvider;
  /** 本地服务地址，如 http://127.0.0.1:11434 或 http://127.0.0.1:1234/v1 */
  baseUrl: string;
  /** 模型名称，如 qwen2.5:7b / llama3.1:8b / deepseek-r1:8b */
  model: string;
  /** 仅当本地网关启用鉴权时选填（默认不回传明文） */
  apiKey?: string;
  /** 超时时间（毫秒） */
  timeoutMs: number;
  /** 温度参数（偏低利于严谨归因） */
  temperature: number;
  /** 启用的 GitHub Skill 分析方法论 */
  skillIds: LocalAiSkillId[];
  /** 是否限制仅允许本机/内网地址（防脱敏数据意外发往公网） */
  localOnlyGuard: boolean;
}

export interface LocalAiConfigMasked extends Omit<LocalAiConfig, 'apiKey'> {
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export const DEFAULT_LOCAL_AI_CONFIG: LocalAiConfig = {
  enabled: true,
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'qwen2.5:7b',
  apiKey: '',
  timeoutMs: 60_000,
  temperature: 0.2,
  skillIds: ['metric-movement-explainer', 'ecommerce-returns-management'],
  localOnlyGuard: true,
};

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
  /** 发起本次分析的账号 ID，用于非负责人视角的 RBAC 历史隔离 */
  createdByUserId?: string;
  provider: LocalAiProvider;
  baseUrl: string;
  model: string;
  skillIds: LocalAiSkillId[];
  dataMode: 'DEMO_ONLY' | 'MIXED' | 'REAL_ONLY';
  focusQuestion: string;
  status: 'SUCCEEDED' | 'OFFLINE' | 'ERROR';
  durationMs: number;
  /** 发给本地 AI 的完全脱敏输入摘要（零买家 PII） */
  promptPreview: string;
  /** 结构化输出（若模型遵循 JSON 格式） */
  headline: string;
  dataChecksSummary: string;
  findings: LocalAiSpecialFinding[];
  nextActions: string[];
  rawResponse: string;
  errorMessage: string;
}

export interface AutoCollectRunRow {
  id: string;
  triggerType: AutoCollectTrigger;
  status: AutoCollectRunStatus;
  startedAtUtc: string;
  finishedAtUtc: string;
  durationMs: number;
  summaryMessage: string;
  cooldownRemainingMs: number;
  shopResults: AutoCollectShopResult[];
  analysis: AutoCollectAnalysis | null;
}

/** 单店自动续期与失败退避重试状态 */
export interface ShopSyncStateRow {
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
