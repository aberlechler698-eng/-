import {
  DataOrigin,
  ImportBatch,
  IssueKind,
  IssueWorkflowStatus,
  OrderLine,
  ParseIssue,
  RefundEvent,
  Shop,
} from '@inspector/core-engine';
import {
  AutoCollectAnalysis,
  AutoCollectRunRow,
  AutoCollectShopResult,
  DuplicateBatchLookup,
  IssueEntity,
  IssueLogRecord,
  IssueRecord,
  LocalAiAnalysisRecord,
  OAuthStateRow,
  PlatformAppRow,
  PlatformCheckNote,
  ShopApiCredentialRow,
  ShopSyncStateRow,
  SnapshotHistoryItem,
  SnapshotRecord,
  StoredParseIssue,
  TrialTimingRecord,
  UpdatePlatformCheckInput,
  UserAccount,
} from '../types.js';

/**
 * 持久化仓储抽象契约：
 * 上层 InspectorService 仅依赖本接口，不直接接触 SQLite SQL。
 * 后续若迁移到 PostgreSQL / Prisma / TypeORM，只需新增一个实现类替换 SqliteInspectorRepository。
 */
export interface InspectorRepository {
  runInTransaction<T>(fn: () => T): T;
  resetOperationalData(): void;
  countShops(): number;

  // 用户与店铺级权限范围
  insertUser(user: Omit<UserAccount, 'authorizedShopIds'>): void;
  listUsers(): UserAccount[];
  findUserById(userId: string): UserAccount | null;
  grantShopAccess(userId: string, shopId: string, accessLevel?: string): void;

  // 店铺台账
  listShopsByIds(shopIds: string[]): Shop[];
  findShopById(shopId: string): Shop | null;
  insertShop(shop: Shop): void;

  // 导入批次、订单行、退款事件与异常行
  findDuplicateBatch(lookup: DuplicateBatchLookup): ImportBatch | null;
  findBatchById(batchId: string): ImportBatch | null;
  insertImportBatch(batch: ImportBatch): void;
  insertOrderLines(batchId: string, orders: OrderLine[]): void;
  insertRefundEvents(batchId: string, refunds: RefundEvent[]): void;
  insertParseIssues(batchId: string, shopId: string, issues: ParseIssue[], createdAt: string): void;
  listBatchesByShop(shopId: string, order: 'asc' | 'desc'): ImportBatch[];
  findLatestImportAt(shopId: string): string | null;
  listOrderLinesByShop(shopId: string): OrderLine[];
  listOrderLinesByShopSince(shopId: string, sinceUtcIso: string): OrderLine[];
  listRefundEventsByShop(shopId: string): RefundEvent[];
  listRefundEventsByShopSince(shopId: string, sinceUtcIso: string): RefundEvent[];
  findLatestCoverageEndUtc(shopId: string): string | null;
  listParseIssuesByShop(shopId: string, onlyUnresolved?: boolean): StoredParseIssue[];

  // 巡检快照
  findLatestSnapshot(shopId: string, ruleVersion?: string): SnapshotRecord | null;
  findSnapshotById(snapshotId: string): SnapshotRecord | null;
  listSnapshotHistory(shopId: string, limit: number): SnapshotHistoryItem[];
  markSnapshotsNotLatest(shopId: string, ruleVersion: string): void;
  insertSnapshot(snapshot: SnapshotRecord): void;

  // 异常待办与流转留痕
  listOpenIssuesByShop(shopId: string, ruleVersion?: string): IssueEntity[];
  listIssuesWithLogsByShop(shopId: string): IssueRecord[];
  findIssueById(issueId: string): IssueEntity | null;
  insertIssue(issue: {
    id: string;
    shopId: string;
    ruleVersion: string;
    issueKind: IssueKind;
    dataOrigin: DataOrigin;
    title: string;
    assignee: string;
    latestSnapshotId: string;
    isRevised: boolean;
    createdAt: string;
  }): void;
  updateIssueOnRetrigger(params: {
    issueId: string;
    title: string;
    latestSnapshotId: string;
    conclusionChanged: boolean;
    dataOrigin: DataOrigin;
    updatedAt: string;
  }): void;
  updateIssueOnDataProblemCleared(params: {
    issueId: string;
    nextStatus: IssueWorkflowStatus;
    latestSnapshotId: string;
    updatedAt: string;
  }): void;
  updateIssueByActor(params: {
    issueId: string;
    status: IssueWorkflowStatus;
    assignee: string;
    note: string;
    elapsedMinutes: number | null;
    updatedAt: string;
  }): void;
  insertIssueLog(log: IssueLogRecord & { issueId: string }): void;

  // 运营回放与试用计时
  listTrialTimings(): TrialTimingRecord[];
  insertTrialTiming(record: TrialTimingRecord): void;

  // 21 平台核查与五级验收记录
  listPlatformCheckNotes(): PlatformCheckNote[];
  upsertPlatformCheckNote(
    platformId: string,
    payload: UpdatePlatformCheckInput,
    updatedAt: string,
  ): void;

  // 国内电商平台加密 API 凭据与 OAuth 应用/状态机
  hasOnlyLegacyOverseasDemo(): boolean;
  listShopApiCredentials(): ShopApiCredentialRow[];
  findShopApiCredential(shopId: string): ShopApiCredentialRow | null;
  upsertShopApiCredential(record: Omit<ShopApiCredentialRow, 'lastTestedAt'>): void;
  updateShopApiCredentialTestResult(
    shopId: string,
    status: string,
    message: string,
    testedAt: string,
  ): void;
  listPlatformApps(): PlatformAppRow[];
  findPlatformApp(platform: string): PlatformAppRow | null;
  upsertPlatformApp(app: PlatformAppRow): void;
  insertOAuthState(row: OAuthStateRow): void;
  findOAuthState(state: string): OAuthStateRow | null;
  markOAuthStateConsumed(state: string, consumedAtUtc: string): void;

  // 自动采集调度与多维诊断记录
  insertAutoCollectRun(run: AutoCollectRunRow): void;
  updateAutoCollectRunAnalysis(params: {
    runId: string;
    analysis: AutoCollectAnalysis;
    shopResults?: AutoCollectShopResult[];
    summaryMessage?: string;
  }): void;
  findLastEffectiveAutoCollectRun(): AutoCollectRunRow | null;
  findLatestAutoCollectRun(): AutoCollectRunRow | null;
  listAutoCollectRuns(limit?: number): AutoCollectRunRow[];

  // 单店自动续期与失败退避重试状态
  findShopSyncState(shopId: string): ShopSyncStateRow | null;
  listShopSyncStates(): ShopSyncStateRow[];
  upsertShopSyncState(state: ShopSyncStateRow): void;

  // 通用应用配置（规则阈值 / 本地 AI 配置）
  getSettingJson<T>(key: string): T | null;
  setSettingJson<T>(key: string, value: T, updatedAtUtc: string): void;

  // 本地 AI 特殊分析记录
  insertLocalAiAnalysis(record: LocalAiAnalysisRecord): void;
  listLocalAiAnalyses(limit?: number, createdByUserId?: string): LocalAiAnalysisRecord[];
}
