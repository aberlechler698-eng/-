/**
 * 核心领域类型定义（零框架耦合，可直接复用到 NestJS 或企业现有后台）
 */

export type DataOrigin = 'DEMO' | 'REAL';

export type DataSourceType = 'CSV_IMPORT' | 'XLSX_IMPORT' | 'ERP_API' | 'PLATFORM_API';

export type OperatingMode =
  | 'SELF_OPERATED'
  | 'SEMI_MANAGED'
  | 'FULLY_MANAGED'
  | 'INDEPENDENT_SITE';

export type BatchDataType = 'orders' | 'refunds';

export type RefundOutcome =
  | 'SUCCEEDED'
  | 'PENDING'
  | 'REJECTED'
  | 'CANCELLED'
  | 'SHIPPING_ONLY'
  | 'UNKNOWN';

export type ParseIssueCode =
  | 'UNKNOWN_TIMEZONE'
  | 'MISSING_SUB_ORDER_ID'
  | 'INVALID_TIMESTAMP'
  | 'UNMATCHED_REFUND_SUB_ORDER'
  | 'UNATTRIBUTABLE_REFUND'
  | 'PII_STRIPPED'
  | 'CURRENCY_MISSING'
  | 'AMBIGUOUS_STATUS';

export type InspectionStatus =
  | 'TRIGGERED'
  | 'NORMAL'
  | 'BELOW_MIN_SAMPLE'
  | 'DATA_ISSUE';

export type IssueWorkflowStatus =
  | 'pending'
  | 'in_progress'
  | 'resolved'
  | 'false_positive';

export type IssueKind = 'BUSINESS_ANOMALY' | 'DATA_PROBLEM';

export interface Shop {
  id: string;
  code: string;
  name: string;
  platform: string;
  site: string;
  reportTimezone: string;
  defaultCurrency: string;
  ownerName: string;
  dataSourceType: DataSourceType;
  operatingMode: OperatingMode;
  erpSource: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface ImportBatch {
  id: string;
  shopId: string;
  dataType: BatchDataType;
  sourceType: DataSourceType;
  dataOrigin: DataOrigin;
  fileName: string;
  fileHash: string;
  coverageStartUtc: string;
  coverageEndUtc: string;
  isCoverageVerified: boolean;
  rowCount: number;
  validRowCount: number;
  issueRowCount: number;
  importedBy: string;
  importedAt: string;
}

export interface OrderLine {
  shopId: string;
  platform: string;
  site: string;
  orderId: string;
  subOrderId: string;
  sku: string;
  productName: string;
  paidAtRaw: string;
  paidAtUtc: string;
  sourceTimezone: string;
  paymentStatus: string;
  isPaid: boolean;
  amount: number | null;
  currency: string;
  batchId: string;
  sourceRowNo: number;
  dataOrigin: DataOrigin;
  /** 平台特有非 PII 业务元数据（如千牛发货时间 consignTime、规格 skuProperties、原始交易状态 tradeStatus） */
  platformMeta?: Record<string, string | number | boolean | null>;
}

export interface RefundEvent {
  shopId: string;
  platform: string;
  site: string;
  orderId: string;
  subOrderId: string;
  refundId: string;
  refundStatusRaw: string;
  refundOutcome: RefundOutcome;
  refundSuccessAtRaw: string;
  refundSuccessAtUtc: string | null;
  sourceTimezone: string;
  refundAmount: number | null;
  currency: string;
  refundReason: string;
  isPartial: boolean;
  isShippingOnly: boolean;
  batchId: string;
  sourceRowNo: number;
  dataOrigin: DataOrigin;
  /** 平台特有非 PII 业务元数据（如千牛退款阶段 refundPhase、是否退货 hasGoodReturn、货物状态 goodStatus、客服介入 csStatus） */
  platformMeta?: Record<string, string | number | boolean | null>;
}

export interface ParseIssue {
  id?: string;
  batchId: string;
  shopId: string;
  dataType: BatchDataType;
  sourceRowNo: number;
  code: ParseIssueCode;
  severity: 'error' | 'warning';
  message: string;
  rawSnippet: string;
}

export interface RuleConfig {
  ruleVersion: string;
  windowHours: number;
  batchDays: number;
  minDenominator: number;
  minDeltaPctPoints: number;
  maxUnattributableRefunds: number;
}

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  ruleVersion: 'refund_168h_v1',
  windowHours: 168,
  batchDays: 7,
  minDenominator: 100,
  minDeltaPctPoints: 3.0,
  maxUnattributableRefunds: 0,
};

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

export interface DataIssueDetail {
  code: string;
  message: string;
}

export interface ShopInspectionResult {
  shopId: string;
  ruleVersion: string;
  dataOrigin: DataOrigin;
  status: InspectionStatus;
  isTriggered: boolean;
  systemHint: string;
  nextAction: string;
  tCutoffUtc: string | null;
  prevRangeUtc: { start: string; end: string } | null;
  currRangeUtc: { start: string; end: string } | null;
  observingRangeUtc: { start: string; end: string } | null;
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
  dataIssues: DataIssueDetail[];
  parseIssueCount: number;
  shippingOnlyRefundCount: number;
  unattributableRefundCount: number;
  sourceBatchIds: string[];
  currencyBreakdowns: CurrencyBreakdown[];
  skuBreakdowns: SkuBreakdown[];
  evidences: SubOrderEvidence[];
}

/**
 * 构造跨平台、跨店唯一的子订单复合键（防止两店同号互相覆盖）
 */
export function buildSubOrderCompositeKey(
  platform: string,
  shopId: string,
  site: string,
  subOrderId: string,
): string {
  return `${platform.trim().toLowerCase()}::${shopId.trim()}::${site.trim().toUpperCase()}::${subOrderId.trim()}`;
}

/**
 * 对子订单号做去标识化展示，仅保留前后缀用于人工回到原报表核对
 */
export function maskSubOrderId(subOrderId: string): string {
  const clean = subOrderId.trim();
  if (clean.length <= 6) {
    return `${clean.slice(0, 2)}***`;
  }
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}
