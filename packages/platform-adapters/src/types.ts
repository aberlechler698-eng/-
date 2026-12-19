import { ImportBatch, OrderLine, RefundEvent, Shop } from '@inspector/core-engine';

export type PlatformCategory = 'PRIMARY_MARKETPLACE' | 'SECONDARY_MARKETPLACE' | 'INDEPENDENT_SITE' | 'ERP_BRIDGE';

export type DocCoverageLevel = 'DOCUMENTED' | 'PARTIAL_UNVERIFIED';

export type AcceptanceStageStatus = 'NOT_VERIFIED' | 'PASSED' | 'FAILED' | 'UNSUPPORTED';

/**
 * 逐店五级验收状态（对应《21个平台接口清单》第五节）
 * 任何平台未经真实公司店铺授权实测前，默认全部为 NOT_VERIFIED，绝不虚报已接入。
 */
export interface FiveStageAcceptance {
  accessible: AcceptanceStageStatus; // 可访问（店铺 ID、站点、可读权限一致）
  readableOrders: AcceptanceStageStatus; // 可读订单（分页拉全、含已退款单、去重稳定）
  readableAfterSales: AcceptanceStageStatus; // 可查售后（区分申请/拒绝/取消/补发/成功）
  computable168hRate: AcceptanceStageStatus; // 可计算 168h 早期退款率（字段与归属完整）
  sustainableSync: AcceptanceStageStatus; // 可持续同步（增量对账、补迟到、撤权停采）
}

export interface PlatformCatalogEntry {
  id: string;
  orderNo: number;
  name: string;
  category: PlatformCategory;
  priority: 'PRIORITY' | 'VERIFY_MODE' | 'OPTIONAL' | 'ERP_BACKUP';
  orderApiStatus: DocCoverageLevel;
  refundApiStatus: DocCoverageLevel;
  authSummary: string;
  readOnlyEndpoints: string[];
  keyCaveats: string[];
  reusableSdkLinks: Array<{ label: string; url: string }>;
  docLinks: Array<{ label: string; url: string }>;
  defaultLiveVerifiedShopCount: number; // 当前真实店铺已验证数量（默认为 0）
  defaultFiveStage: FiveStageAcceptance;
}

export interface SyncWindowRequest {
  shop: Shop;
  coverageStartUtc: string;
  coverageEndUtc: string;
}

export interface SyncFetchResult {
  batchMeta: Omit<ImportBatch, 'id' | 'importedAt'>;
  orders?: OrderLine[];
  refunds?: RefundEvent[];
  warnings: string[];
}

/**
 * 统一只读数据源连接器契约：
 * 首版使用 CSV/XLSX 导入连接器验证业务，后续公司取得开放平台或 ERP 授权后，
 * 只需实现本接口并注册到 ConnectorRegistry，即可无缝沿用同一套 168h 规则与核查工作流。
 */
export interface PlatformConnector {
  readonly platformId: string;
  readonly displayName: string;
  readonly mode: 'FILE_IMPORT' | 'LIVE_API_SKELETON';
  getCapabilities(): FiveStageAcceptance;
  fetchOrders(req: SyncWindowRequest): Promise<SyncFetchResult>;
  fetchRefunds(req: SyncWindowRequest): Promise<SyncFetchResult>;
}
