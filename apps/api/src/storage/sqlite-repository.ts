import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  BatchDataType,
  DataOrigin,
  DataSourceType,
  ImportBatch,
  IssueKind,
  IssueWorkflowStatus,
  OperatingMode,
  OrderLine,
  ParseIssue,
  RefundEvent,
  Shop,
  ShopInspectionResult,
} from '@inspector/core-engine';
import {
  AutoCollectAnalysis,
  AutoCollectRunRow,
  AutoCollectRunStatus,
  AutoCollectShopResult,
  AutoCollectTrigger,
  DuplicateBatchLookup,
  IssueEntity,
  IssueLogRecord,
  IssueRecord,
  LocalAiAnalysisRecord,
  LocalAiProvider,
  LocalAiSkillId,
  LocalAiSpecialFinding,
  OAuthStateRow,
  PlatformAppRow,
  PlatformCheckNote,
  ShopApiCredentialRow,
  ShopAuthStatus,
  ShopSyncStateRow,
  SnapshotHistoryItem,
  SnapshotRecord,
  StoredParseIssue,
  TrialTimingRecord,
  UpdatePlatformCheckInput,
  UserAccount,
} from '../types.js';
import { InspectorRepository } from './repository.js';

function rowToShop(row: Record<string, unknown>): Shop {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    platform: String(row.platform),
    site: String(row.site),
    reportTimezone: String(row.report_timezone),
    defaultCurrency: String(row.default_currency),
    ownerName: String(row.owner_name),
    dataSourceType: String(row.data_source_type) as DataSourceType,
    operatingMode: String(row.operating_mode) as OperatingMode,
    erpSource: row.erp_source ? String(row.erp_source) : null,
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

function rowToBatch(row: Record<string, unknown>): ImportBatch {
  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    dataType: String(row.data_type) as BatchDataType,
    sourceType: String(row.source_type) as DataSourceType,
    dataOrigin: String(row.data_origin) as DataOrigin,
    fileName: String(row.file_name),
    fileHash: String(row.file_hash),
    coverageStartUtc: String(row.coverage_start_utc),
    coverageEndUtc: String(row.coverage_end_utc),
    isCoverageVerified: Boolean(row.is_coverage_verified),
    rowCount: Number(row.row_count),
    validRowCount: Number(row.valid_row_count),
    issueRowCount: Number(row.issue_row_count),
    importedBy: String(row.imported_by),
    importedAt: String(row.imported_at),
  };
}

function rowToSnapshot(row: Record<string, unknown>): SnapshotRecord {
  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    ruleVersion: String(row.rule_version),
    dataOrigin: String(row.data_origin) as DataOrigin,
    status: String(row.status),
    isTriggered: Boolean(row.is_triggered),
    tCutoffUtc: row.t_cutoff_utc ? String(row.t_cutoff_utc) : null,
    prevDenom: Number(row.prev_denom),
    prevNumer: Number(row.prev_numer),
    currDenom: Number(row.curr_denom),
    currNumer: Number(row.curr_numer),
    deltaPctPoints: row.delta_pct_points === null ? null : Number(row.delta_pct_points),
    systemHint: String(row.system_hint),
    revisionNo: Number(row.revision_no),
    isLatest: Boolean(row.is_latest),
    isRevised: Boolean(row.is_revised),
    previousSnapshotId: row.previous_snapshot_id ? String(row.previous_snapshot_id) : null,
    fingerprint: String(row.fingerprint),
    computedAt: String(row.computed_at),
    result: JSON.parse(String(row.result_json)) as ShopInspectionResult,
  };
}

function rowToIssueEntity(row: Record<string, unknown>): IssueEntity {
  return {
    id: String(row.id),
    shopId: String(row.shop_id),
    ruleVersion: String(row.rule_version),
    issueKind: String(row.issue_kind) as IssueKind,
    dataOrigin: String(row.data_origin) as DataOrigin,
    status: String(row.status) as IssueWorkflowStatus,
    title: String(row.title),
    assignee: String(row.assignee),
    note: String(row.note),
    latestSnapshotId: String(row.latest_snapshot_id),
    triggerCount: Number(row.trigger_count),
    isRevised: Boolean(row.is_revised),
    elapsedMinutes: row.elapsed_minutes === null ? null : Number(row.elapsed_minutes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/**
 * 基于 Node 内置 node:sqlite 的仓储实现。
 * 全部 SQL 语句与行映射均收口于本类，保证上层业务逻辑与数据库解耦。
 */
export class SqliteInspectorRepository implements InspectorRepository {
  constructor(private readonly db: DatabaseSync) {}

  runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  resetOperationalData(): void {
    // 切换或重置演示数据时同步清空计时、凭据、退避、采集与 AI 历史，杜绝重复行与跨场景残留
    this.db.exec(`
      DELETE FROM issue_logs;
      DELETE FROM inspection_issues;
      DELETE FROM inspection_snapshots;
      DELETE FROM parse_issues;
      DELETE FROM refund_events;
      DELETE FROM order_lines;
      DELETE FROM import_batches;
      DELETE FROM trial_timings;
      DELETE FROM shop_api_credentials;
      DELETE FROM shop_sync_states;
      DELETE FROM oauth_states;
      DELETE FROM auto_collect_runs;
      DELETE FROM local_ai_analyses;
      DELETE FROM user_shop_scopes;
      DELETE FROM shops;
      DELETE FROM users;
    `);
  }

  countShops(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM shops').get() as { cnt: number };
    return Number(row.cnt);
  }

  insertUser(user: Omit<UserAccount, 'authorizedShopIds'>): void {
    this.db
      .prepare('INSERT INTO users (id, username, display_name, role, title) VALUES (?, ?, ?, ?, ?)')
      .run(user.id, user.username, user.displayName, user.role, user.title);
  }

  listUsers(): UserAccount[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY id').all() as Array<Record<string, unknown>>;
    const scopeStmt = this.db.prepare('SELECT shop_id FROM user_shop_scopes WHERE user_id = ? ORDER BY shop_id');
    return rows.map((r) => {
      const scopes = scopeStmt.all(String(r.id)) as Array<{ shop_id: string }>;
      return {
        id: String(r.id),
        username: String(r.username),
        displayName: String(r.display_name),
        role: String(r.role) as 'MANAGER' | 'OPERATOR',
        title: String(r.title),
        authorizedShopIds: scopes.map((s) => s.shop_id),
      };
    });
  }

  findUserById(userId: string): UserAccount | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const scopes = this.db
      .prepare('SELECT shop_id FROM user_shop_scopes WHERE user_id = ? ORDER BY shop_id')
      .all(userId) as Array<{ shop_id: string }>;
    return {
      id: String(row.id),
      username: String(row.username),
      displayName: String(row.display_name),
      role: String(row.role) as 'MANAGER' | 'OPERATOR',
      title: String(row.title),
      authorizedShopIds: scopes.map((s) => s.shop_id),
    };
  }

  grantShopAccess(userId: string, shopId: string, accessLevel = 'FULL'): void {
    this.db
      .prepare('INSERT OR IGNORE INTO user_shop_scopes (user_id, shop_id, access_level) VALUES (?, ?, ?)')
      .run(userId, shopId, accessLevel);
  }

  listShopsByIds(shopIds: string[]): Shop[] {
    if (shopIds.length === 0) return [];
    const placeholders = shopIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(`SELECT * FROM shops WHERE id IN (${placeholders}) ORDER BY code`)
      .all(...shopIds) as Array<Record<string, unknown>>;
    return rows.map(rowToShop);
  }

  findShopById(shopId: string): Shop | null {
    const row = this.db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToShop(row) : null;
  }

  insertShop(shop: Shop): void {
    this.db
      .prepare(
        `INSERT INTO shops (
          id, code, name, platform, site, report_timezone, default_currency,
          owner_name, data_source_type, operating_mode, erp_source, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        shop.id,
        shop.code,
        shop.name,
        shop.platform,
        shop.site,
        shop.reportTimezone,
        shop.defaultCurrency,
        shop.ownerName,
        shop.dataSourceType,
        shop.operatingMode,
        shop.erpSource,
        shop.isActive ? 1 : 0,
        shop.createdAt,
      );
  }

  findDuplicateBatch(lookup: DuplicateBatchLookup): ImportBatch | null {
    const row = this.db
      .prepare(
        `SELECT * FROM import_batches
         WHERE shop_id = ? AND data_type = ? AND file_hash = ?
           AND coverage_start_utc = ? AND coverage_end_utc = ?`,
      )
      .get(
        lookup.shopId,
        lookup.dataType,
        lookup.fileHash,
        lookup.coverageStartUtc,
        lookup.coverageEndUtc,
      ) as Record<string, unknown> | undefined;
    return row ? rowToBatch(row) : null;
  }

  findBatchById(batchId: string): ImportBatch | null {
    const row = this.db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToBatch(row) : null;
  }

  insertImportBatch(batch: ImportBatch): void {
    this.db
      .prepare(
        `INSERT INTO import_batches (
          id, shop_id, data_type, source_type, data_origin, file_name, file_hash,
          coverage_start_utc, coverage_end_utc, is_coverage_verified,
          row_count, valid_row_count, issue_row_count, imported_by, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        batch.id,
        batch.shopId,
        batch.dataType,
        batch.sourceType,
        batch.dataOrigin,
        batch.fileName,
        batch.fileHash,
        batch.coverageStartUtc,
        batch.coverageEndUtc,
        batch.isCoverageVerified ? 1 : 0,
        batch.rowCount,
        batch.validRowCount,
        batch.issueRowCount,
        batch.importedBy,
        batch.importedAt,
      );
  }

  insertOrderLines(batchId: string, orders: OrderLine[]): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO order_lines (
        shop_id, platform, site, order_id, sub_order_id, sku, product_name,
        paid_at_raw, paid_at_utc, source_timezone, payment_status, is_paid,
        amount, currency, batch_id, source_row_no, data_origin, platform_meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const o of orders) {
      stmt.run(
        o.shopId,
        o.platform,
        o.site,
        o.orderId,
        o.subOrderId,
        o.sku,
        o.productName,
        o.paidAtRaw,
        o.paidAtUtc,
        o.sourceTimezone,
        o.paymentStatus,
        o.isPaid ? 1 : 0,
        o.amount,
        o.currency,
        batchId,
        o.sourceRowNo,
        o.dataOrigin,
        JSON.stringify(o.platformMeta ?? {}),
      );
    }
  }

  insertRefundEvents(batchId: string, refunds: RefundEvent[]): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO refund_events (
        shop_id, platform, site, order_id, sub_order_id, refund_id,
        refund_status_raw, refund_outcome, refund_success_at_raw, refund_success_at_utc,
        source_timezone, refund_amount, currency, refund_reason,
        is_partial, is_shipping_only, batch_id, source_row_no, data_origin, platform_meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of refunds) {
      stmt.run(
        r.shopId,
        r.platform,
        r.site,
        r.orderId,
        r.subOrderId,
        r.refundId,
        r.refundStatusRaw,
        r.refundOutcome,
        r.refundSuccessAtRaw,
        r.refundSuccessAtUtc,
        r.sourceTimezone,
        r.refundAmount,
        r.currency,
        r.refundReason,
        r.isPartial ? 1 : 0,
        r.isShippingOnly ? 1 : 0,
        batchId,
        r.sourceRowNo,
        r.dataOrigin,
        JSON.stringify(r.platformMeta ?? {}),
      );
    }
  }

  insertParseIssues(batchId: string, shopId: string, issues: ParseIssue[], createdAt: string): void {
    if (issues.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO parse_issues (
        id, batch_id, shop_id, data_type, source_row_no, code, severity, message, raw_snippet, resolved, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);
    for (const pi of issues) {
      stmt.run(
        `pi_${randomUUID().slice(0, 10)}`,
        batchId,
        shopId,
        pi.dataType,
        pi.sourceRowNo,
        pi.code,
        pi.severity,
        pi.message,
        pi.rawSnippet,
        createdAt,
      );
    }
  }

  listBatchesByShop(shopId: string, order: 'asc' | 'desc'): ImportBatch[] {
    const dir = order === 'asc' ? 'ASC' : 'DESC';
    const rows = this.db
      .prepare(`SELECT * FROM import_batches WHERE shop_id = ? ORDER BY imported_at ${dir}`)
      .all(shopId) as Array<Record<string, unknown>>;
    return rows.map(rowToBatch);
  }

  findLatestImportAt(shopId: string): string | null {
    const row = this.db
      .prepare('SELECT imported_at FROM import_batches WHERE shop_id = ? ORDER BY imported_at DESC LIMIT 1')
      .get(shopId) as { imported_at: string } | undefined;
    return row?.imported_at ?? null;
  }

  private mapOrderRow(r: Record<string, unknown>): OrderLine {
    return {
      shopId: String(r.shop_id),
      platform: String(r.platform),
      site: String(r.site),
      orderId: String(r.order_id),
      subOrderId: String(r.sub_order_id),
      sku: String(r.sku),
      productName: String(r.product_name),
      paidAtRaw: String(r.paid_at_raw),
      paidAtUtc: String(r.paid_at_utc),
      sourceTimezone: String(r.source_timezone),
      paymentStatus: String(r.payment_status),
      isPaid: Boolean(r.is_paid),
      amount: r.amount === null ? null : Number(r.amount),
      currency: String(r.currency),
      batchId: String(r.batch_id),
      sourceRowNo: Number(r.source_row_no),
      dataOrigin: String(r.data_origin) as DataOrigin,
      platformMeta: r.platform_meta_json
        ? (JSON.parse(String(r.platform_meta_json)) as Record<string, string | number | boolean | null>)
        : undefined,
    };
  }

  private mapRefundRow(r: Record<string, unknown>): RefundEvent {
    return {
      shopId: String(r.shop_id),
      platform: String(r.platform),
      site: String(r.site),
      orderId: String(r.order_id),
      subOrderId: String(r.sub_order_id),
      refundId: String(r.refund_id),
      refundStatusRaw: String(r.refund_status_raw),
      refundOutcome: String(r.refund_outcome) as RefundEvent['refundOutcome'],
      refundSuccessAtRaw: String(r.refund_success_at_raw),
      refundSuccessAtUtc: r.refund_success_at_utc ? String(r.refund_success_at_utc) : null,
      sourceTimezone: String(r.source_timezone),
      refundAmount: r.refund_amount === null ? null : Number(r.refund_amount),
      currency: String(r.currency),
      refundReason: String(r.refund_reason),
      isPartial: Boolean(r.is_partial),
      isShippingOnly: Boolean(r.is_shipping_only),
      batchId: String(r.batch_id),
      sourceRowNo: Number(r.source_row_no),
      dataOrigin: String(r.data_origin) as DataOrigin,
      platformMeta: r.platform_meta_json
        ? (JSON.parse(String(r.platform_meta_json)) as Record<string, string | number | boolean | null>)
        : undefined,
    };
  }

  listOrderLinesByShop(shopId: string): OrderLine[] {
    const rows = this.db
      .prepare('SELECT * FROM order_lines WHERE shop_id = ?')
      .all(shopId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapOrderRow(r));
  }

  listOrderLinesByShopSince(shopId: string, sinceUtcIso: string): OrderLine[] {
    const rows = this.db
      .prepare('SELECT * FROM order_lines WHERE shop_id = ? AND paid_at_utc >= ?')
      .all(shopId, sinceUtcIso) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapOrderRow(r));
  }

  listRefundEventsByShop(shopId: string): RefundEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM refund_events WHERE shop_id = ?')
      .all(shopId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRefundRow(r));
  }

  listRefundEventsByShopSince(shopId: string, sinceUtcIso: string): RefundEvent[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM refund_events WHERE shop_id = ? AND (refund_success_at_utc IS NULL OR refund_success_at_utc >= ?)',
      )
      .all(shopId, sinceUtcIso) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRefundRow(r));
  }

  findLatestCoverageEndUtc(shopId: string): string | null {
    const row = this.db
      .prepare(
        'SELECT MAX(coverage_end_utc) as max_end FROM import_batches WHERE shop_id = ? AND is_coverage_verified = 1',
      )
      .get(shopId) as { max_end: string | null } | undefined;
    return row?.max_end ?? null;
  }

  listParseIssuesByShop(shopId: string, onlyUnresolved = false): StoredParseIssue[] {
    const sql = onlyUnresolved
      ? 'SELECT * FROM parse_issues WHERE shop_id = ? AND resolved = 0 ORDER BY created_at DESC'
      : 'SELECT * FROM parse_issues WHERE shop_id = ? ORDER BY created_at DESC';
    const rows = this.db.prepare(sql).all(shopId) as Array<Record<string, unknown>>;
    return rows.map((p) => ({
      id: String(p.id),
      batchId: String(p.batch_id),
      shopId: String(p.shop_id),
      dataType: String(p.data_type) as BatchDataType,
      sourceRowNo: Number(p.source_row_no),
      code: String(p.code) as ParseIssue['code'],
      severity: String(p.severity) as 'error' | 'warning',
      message: String(p.message),
      rawSnippet: String(p.raw_snippet),
      resolved: Boolean(p.resolved),
      createdAt: String(p.created_at),
    }));
  }

  findLatestSnapshot(shopId: string, ruleVersion?: string): SnapshotRecord | null {
    const row = ruleVersion
      ? (this.db
          .prepare(
            `SELECT * FROM inspection_snapshots
             WHERE shop_id = ? AND rule_version = ? AND is_latest = 1
             ORDER BY computed_at DESC LIMIT 1`,
          )
          .get(shopId, ruleVersion) as Record<string, unknown> | undefined)
      : (this.db
          .prepare(
            `SELECT * FROM inspection_snapshots
             WHERE shop_id = ? AND is_latest = 1
             ORDER BY computed_at DESC LIMIT 1`,
          )
          .get(shopId) as Record<string, unknown> | undefined);
    return row ? rowToSnapshot(row) : null;
  }

  findSnapshotById(snapshotId: string): SnapshotRecord | null {
    const row = this.db
      .prepare('SELECT * FROM inspection_snapshots WHERE id = ?')
      .get(snapshotId) as Record<string, unknown> | undefined;
    return row ? rowToSnapshot(row) : null;
  }

  listSnapshotHistory(shopId: string, limit: number): SnapshotHistoryItem[] {
    const rows = this.db
      .prepare('SELECT * FROM inspection_snapshots WHERE shop_id = ? ORDER BY revision_no DESC LIMIT ?')
      .all(shopId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      revisionNo: Number(r.revision_no),
      isLatest: Boolean(r.is_latest),
      isRevised: Boolean(r.is_revised),
      status: String(r.status),
      dataOrigin: String(r.data_origin),
      prevNumer: Number(r.prev_numer),
      prevDenom: Number(r.prev_denom),
      currNumer: Number(r.curr_numer),
      currDenom: Number(r.curr_denom),
      deltaPctPoints: r.delta_pct_points === null ? null : Number(r.delta_pct_points),
      systemHint: String(r.system_hint),
      computedAt: String(r.computed_at),
    }));
  }

  markSnapshotsNotLatest(shopId: string, ruleVersion: string): void {
    this.db
      .prepare('UPDATE inspection_snapshots SET is_latest = 0 WHERE shop_id = ? AND rule_version = ?')
      .run(shopId, ruleVersion);
  }

  insertSnapshot(snapshot: SnapshotRecord): void {
    this.db
      .prepare(
        `INSERT INTO inspection_snapshots (
          id, shop_id, rule_version, data_origin, status, is_triggered,
          t_cutoff_utc, prev_denom, prev_numer, curr_denom, curr_numer,
          delta_pct_points, system_hint, revision_no, is_latest, is_revised,
          previous_snapshot_id, fingerprint, result_json, computed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        snapshot.id,
        snapshot.shopId,
        snapshot.ruleVersion,
        snapshot.dataOrigin,
        snapshot.status,
        snapshot.isTriggered ? 1 : 0,
        snapshot.tCutoffUtc,
        snapshot.prevDenom,
        snapshot.prevNumer,
        snapshot.currDenom,
        snapshot.currNumer,
        snapshot.deltaPctPoints,
        snapshot.systemHint,
        snapshot.revisionNo,
        snapshot.isLatest ? 1 : 0,
        snapshot.isRevised ? 1 : 0,
        snapshot.previousSnapshotId,
        snapshot.fingerprint,
        JSON.stringify(snapshot.result),
        snapshot.computedAt,
      );
  }

  listOpenIssuesByShop(shopId: string, ruleVersion?: string): IssueEntity[] {
    const rows = ruleVersion
      ? (this.db
          .prepare(
            `SELECT * FROM inspection_issues
             WHERE shop_id = ? AND rule_version = ? AND status IN ('pending', 'in_progress')
             ORDER BY updated_at DESC`,
          )
          .all(shopId, ruleVersion) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            `SELECT * FROM inspection_issues
             WHERE shop_id = ? AND status IN ('pending', 'in_progress')
             ORDER BY updated_at DESC`,
          )
          .all(shopId) as Array<Record<string, unknown>>);
    return rows.map(rowToIssueEntity);
  }

  listIssuesWithLogsByShop(shopId: string): IssueRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM inspection_issues WHERE shop_id = ? ORDER BY updated_at DESC')
      .all(shopId) as Array<Record<string, unknown>>;
    const logStmt = this.db.prepare('SELECT * FROM issue_logs WHERE issue_id = ? ORDER BY created_at DESC');
    return rows.map((row) => {
      const entity = rowToIssueEntity(row);
      const logs = (logStmt.all(entity.id) as Array<Record<string, unknown>>).map((l) => ({
        id: String(l.id),
        actionType: String(l.action_type),
        actor: String(l.actor),
        fromStatus: l.from_status ? String(l.from_status) : null,
        toStatus: l.to_status ? String(l.to_status) : null,
        message: String(l.message),
        snapshotId: l.snapshot_id ? String(l.snapshot_id) : null,
        createdAt: String(l.created_at),
      }));
      return { ...entity, logs };
    });
  }

  findIssueById(issueId: string): IssueEntity | null {
    const row = this.db.prepare('SELECT * FROM inspection_issues WHERE id = ?').get(issueId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToIssueEntity(row) : null;
  }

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
  }): void {
    this.db
      .prepare(
        `INSERT INTO inspection_issues (
          id, shop_id, rule_version, issue_kind, data_origin, status, title,
          assignee, note, latest_snapshot_id, trigger_count, is_revised, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, '', ?, 1, ?, ?, ?)`,
      )
      .run(
        issue.id,
        issue.shopId,
        issue.ruleVersion,
        issue.issueKind,
        issue.dataOrigin,
        issue.title,
        issue.assignee,
        issue.latestSnapshotId,
        issue.isRevised ? 1 : 0,
        issue.createdAt,
        issue.createdAt,
      );
  }

  updateIssueOnRetrigger(params: {
    issueId: string;
    title: string;
    latestSnapshotId: string;
    conclusionChanged: boolean;
    dataOrigin: DataOrigin;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE inspection_issues
         SET title = ?, latest_snapshot_id = ?, trigger_count = trigger_count + 1,
             is_revised = CASE WHEN ? = 1 THEN 1 ELSE is_revised END,
             data_origin = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        params.title,
        params.latestSnapshotId,
        params.conclusionChanged ? 1 : 0,
        params.dataOrigin,
        params.updatedAt,
        params.issueId,
      );
  }

  updateIssueOnDataProblemCleared(params: {
    issueId: string;
    nextStatus: IssueWorkflowStatus;
    latestSnapshotId: string;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE inspection_issues
         SET status = ?, is_revised = 1, latest_snapshot_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(params.nextStatus, params.latestSnapshotId, params.updatedAt, params.issueId);
  }

  updateIssueByActor(params: {
    issueId: string;
    status: IssueWorkflowStatus;
    assignee: string;
    note: string;
    elapsedMinutes: number | null;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE inspection_issues
         SET status = ?, assignee = ?, note = ?, elapsed_minutes = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        params.status,
        params.assignee,
        params.note,
        params.elapsedMinutes,
        params.updatedAt,
        params.issueId,
      );
  }

  insertIssueLog(log: IssueLogRecord & { issueId: string }): void {
    this.db
      .prepare(
        `INSERT INTO issue_logs (id, issue_id, action_type, actor, from_status, to_status, message, snapshot_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        log.id,
        log.issueId,
        log.actionType,
        log.actor,
        log.fromStatus,
        log.toStatus,
        log.message,
        log.snapshotId,
        log.createdAt,
      );
  }

  listTrialTimings(): TrialTimingRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM trial_timings ORDER BY work_date DESC, created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workDate: String(r.work_date),
      operatorName: String(r.operator_name),
      shopScope: String(r.shop_scope),
      mode: String(r.mode) as 'BASELINE_REPLAY' | 'SYSTEM_TRIAL',
      exportMinutes: Number(r.export_minutes),
      checkMinutes: Number(r.check_minutes),
      recordMinutes: Number(r.record_minutes),
      totalMinutes: Number(r.total_minutes),
      baselineMinutes: r.baseline_minutes === null ? null : Number(r.baseline_minutes),
      anomalyVerified: Boolean(r.anomaly_verified),
      note: String(r.note),
      createdAt: String(r.created_at),
    }));
  }

  insertTrialTiming(record: TrialTimingRecord): void {
    this.db
      .prepare(
        `INSERT INTO trial_timings (
          id, work_date, operator_name, shop_scope, mode,
          export_minutes, check_minutes, record_minutes, total_minutes,
          baseline_minutes, anomaly_verified, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.workDate,
        record.operatorName,
        record.shopScope,
        record.mode,
        record.exportMinutes,
        record.checkMinutes,
        record.recordMinutes,
        record.totalMinutes,
        record.baselineMinutes,
        record.anomalyVerified ? 1 : 0,
        record.note,
        record.createdAt,
      );
  }

  listPlatformCheckNotes(): PlatformCheckNote[] {
    const rows = this.db.prepare('SELECT * FROM platform_check_notes').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      platformId: String(r.platform_id),
      companyInUse: Boolean(r.company_in_use),
      erpCovered: String(r.erp_covered),
      ownerName: String(r.owner_name),
      liveVerifiedShops: Number(r.live_verified_shops),
      accessible: String(r.accessible),
      readableOrders: String(r.readable_orders),
      readableAfterSales: String(r.readable_after_sales),
      computable168hRate: String(r.computable_168h_rate),
      sustainableSync: String(r.sustainable_sync),
      note: String(r.note),
      updatedAt: String(r.updated_at),
    }));
  }

  upsertPlatformCheckNote(
    platformId: string,
    payload: UpdatePlatformCheckInput,
    updatedAt: string,
  ): void {
    const existing = this.db
      .prepare('SELECT * FROM platform_check_notes WHERE platform_id = ?')
      .get(platformId) as Record<string, unknown> | undefined;

    this.db
      .prepare(
        `INSERT INTO platform_check_notes (
          platform_id, company_in_use, erp_covered, owner_name, live_verified_shops,
          accessible, readable_orders, readable_after_sales, computable_168h_rate, sustainable_sync,
          note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform_id) DO UPDATE SET
          company_in_use=excluded.company_in_use,
          erp_covered=excluded.erp_covered,
          owner_name=excluded.owner_name,
          live_verified_shops=excluded.live_verified_shops,
          accessible=excluded.accessible,
          readable_orders=excluded.readable_orders,
          readable_after_sales=excluded.readable_after_sales,
          computable_168h_rate=excluded.computable_168h_rate,
          sustainable_sync=excluded.sustainable_sync,
          note=excluded.note,
          updated_at=excluded.updated_at`,
      )
      .run(
        platformId,
        (payload.companyInUse ?? Boolean(existing?.company_in_use)) ? 1 : 0,
        payload.erpCovered ?? String(existing?.erp_covered ?? ''),
        payload.ownerName ?? String(existing?.owner_name ?? ''),
        payload.liveVerifiedShops ?? Number(existing?.live_verified_shops ?? 0),
        payload.accessible ?? String(existing?.accessible ?? 'NOT_VERIFIED'),
        payload.readableOrders ?? String(existing?.readable_orders ?? 'NOT_VERIFIED'),
        payload.readableAfterSales ?? String(existing?.readable_after_sales ?? 'NOT_VERIFIED'),
        payload.computable168hRate ?? String(existing?.computable_168h_rate ?? 'NOT_VERIFIED'),
        payload.sustainableSync ?? String(existing?.sustainable_sync ?? 'NOT_VERIFIED'),
        payload.note ?? String(existing?.note ?? ''),
        updatedAt,
      );
  }

  hasOnlyLegacyOverseasDemo(): boolean {
    const shops = this.db.prepare('SELECT id, site FROM shops').all() as Array<{ id: string; site: string }>;
    if (shops.length === 0) return false;
    const hasOverseas = shops.some((s) => ['US', 'UK', 'DE'].includes(String(s.site).toUpperCase()));
    if (!hasOverseas) return false;
    const realBatches = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM import_batches WHERE data_origin = 'REAL'")
      .get() as { cnt: number };
    const savedCreds = this.db.prepare('SELECT COUNT(*) AS cnt FROM shop_api_credentials').get() as { cnt: number };
    return realBatches.cnt === 0 && savedCreds.cnt === 0;
  }

  private rowToCredential(r: Record<string, unknown>): ShopApiCredentialRow {
    return {
      shopId: String(r.shop_id),
      platform: String(r.platform),
      encryptedPayload: String(r.encrypted_payload),
      authStatus: String(r.auth_status ?? 'UNBOUND') as ShopAuthStatus,
      expiresAtUtc: r.expires_at_utc ? String(r.expires_at_utc) : null,
      refreshExpiresAtUtc: r.refresh_expires_at_utc ? String(r.refresh_expires_at_utc) : null,
      externalSubjectId: String(r.external_subject_id ?? ''),
      externalSubjectName: String(r.external_subject_name ?? ''),
      scopesJson: String(r.scopes_json ?? '[]'),
      grantMode: String(r.grant_mode ?? 'authorization_code'),
      lastTestStatus: String(r.last_test_status),
      lastTestMessage: String(r.last_test_message),
      lastTestedAt: r.last_tested_at ? String(r.last_tested_at) : null,
      updatedBy: String(r.updated_by),
      updatedAt: String(r.updated_at),
    };
  }

  listShopApiCredentials(): ShopApiCredentialRow[] {
    const rows = this.db.prepare('SELECT * FROM shop_api_credentials').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.rowToCredential(r));
  }

  findShopApiCredential(shopId: string): ShopApiCredentialRow | null {
    const r = this.db
      .prepare('SELECT * FROM shop_api_credentials WHERE shop_id = ?')
      .get(shopId) as Record<string, unknown> | undefined;
    return r ? this.rowToCredential(r) : null;
  }

  upsertShopApiCredential(record: Omit<ShopApiCredentialRow, 'lastTestedAt'>): void {
    this.db
      .prepare(
        `INSERT INTO shop_api_credentials (
          shop_id, platform, encrypted_payload, auth_status, expires_at_utc, refresh_expires_at_utc,
          external_subject_id, external_subject_name, scopes_json, grant_mode,
          last_test_status, last_test_message, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(shop_id) DO UPDATE SET
          platform=excluded.platform,
          encrypted_payload=excluded.encrypted_payload,
          auth_status=excluded.auth_status,
          expires_at_utc=excluded.expires_at_utc,
          refresh_expires_at_utc=excluded.refresh_expires_at_utc,
          external_subject_id=excluded.external_subject_id,
          external_subject_name=excluded.external_subject_name,
          scopes_json=excluded.scopes_json,
          grant_mode=excluded.grant_mode,
          last_test_status=excluded.last_test_status,
          last_test_message=excluded.last_test_message,
          updated_by=excluded.updated_by,
          updated_at=excluded.updated_at`,
      )
      .run(
        record.shopId,
        record.platform,
        record.encryptedPayload,
        record.authStatus,
        record.expiresAtUtc,
        record.refreshExpiresAtUtc,
        record.externalSubjectId,
        record.externalSubjectName,
        record.scopesJson,
        record.grantMode,
        record.lastTestStatus,
        record.lastTestMessage,
        record.updatedBy,
        record.updatedAt,
      );
  }

  updateShopApiCredentialTestResult(
    shopId: string,
    status: string,
    message: string,
    testedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE shop_api_credentials
         SET last_test_status = ?, last_test_message = ?, last_tested_at = ?
         WHERE shop_id = ?`,
      )
      .run(status, message, testedAt, shopId);
  }

  listPlatformApps(): PlatformAppRow[] {
    const rows = this.db.prepare('SELECT * FROM platform_apps ORDER BY platform').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      platform: String(r.platform),
      appKey: String(r.app_key),
      encryptedAppSecret: String(r.encrypted_app_secret),
      redirectUri: String(r.redirect_uri),
      scope: String(r.scope),
      serviceId: String(r.service_id),
      grantMode: String(r.grant_mode),
      updatedBy: String(r.updated_by),
      updatedAt: String(r.updated_at),
    }));
  }

  findPlatformApp(platform: string): PlatformAppRow | null {
    const r = this.db.prepare('SELECT * FROM platform_apps WHERE platform = ?').get(platform) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      platform: String(r.platform),
      appKey: String(r.app_key),
      encryptedAppSecret: String(r.encrypted_app_secret),
      redirectUri: String(r.redirect_uri),
      scope: String(r.scope),
      serviceId: String(r.service_id),
      grantMode: String(r.grant_mode),
      updatedBy: String(r.updated_by),
      updatedAt: String(r.updated_at),
    };
  }

  upsertPlatformApp(app: PlatformAppRow): void {
    this.db
      .prepare(
        `INSERT INTO platform_apps (
          platform, app_key, encrypted_app_secret, redirect_uri, scope, service_id, grant_mode, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform) DO UPDATE SET
          app_key=excluded.app_key,
          encrypted_app_secret=excluded.encrypted_app_secret,
          redirect_uri=excluded.redirect_uri,
          scope=excluded.scope,
          service_id=excluded.service_id,
          grant_mode=excluded.grant_mode,
          updated_by=excluded.updated_by,
          updated_at=excluded.updated_at`,
      )
      .run(
        app.platform,
        app.appKey,
        app.encryptedAppSecret,
        app.redirectUri,
        app.scope,
        app.serviceId,
        app.grantMode,
        app.updatedBy,
        app.updatedAt,
      );
  }

  insertOAuthState(row: OAuthStateRow): void {
    this.db
      .prepare(
        `INSERT INTO oauth_states (
          state, shop_id, platform, grant_mode, external_shop_id, initiated_by, created_at, expires_at_utc, consumed_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.state,
        row.shopId,
        row.platform,
        row.grantMode,
        row.externalShopId,
        row.initiatedBy,
        row.createdAt,
        row.expiresAtUtc,
        row.consumedAtUtc,
      );
  }

  findOAuthState(state: string): OAuthStateRow | null {
    const r = this.db.prepare('SELECT * FROM oauth_states WHERE state = ?').get(state) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      state: String(r.state),
      shopId: String(r.shop_id),
      platform: String(r.platform),
      grantMode: String(r.grant_mode),
      externalShopId: String(r.external_shop_id),
      initiatedBy: String(r.initiated_by),
      createdAt: String(r.created_at),
      expiresAtUtc: String(r.expires_at_utc),
      consumedAtUtc: r.consumed_at_utc ? String(r.consumed_at_utc) : null,
    };
  }

  markOAuthStateConsumed(state: string, consumedAtUtc: string): void {
    this.db
      .prepare('UPDATE oauth_states SET consumed_at_utc = ? WHERE state = ?')
      .run(consumedAtUtc, state);
  }

  private rowToAutoCollectRun(r: Record<string, unknown>): AutoCollectRunRow {
    let shopResults: AutoCollectShopResult[] = [];
    let analysis: AutoCollectAnalysis | null = null;
    try {
      shopResults = JSON.parse(String(r.shop_results_json || '[]')) as AutoCollectShopResult[];
    } catch {
      shopResults = [];
    }
    if (r.analysis_json) {
      try {
        analysis = JSON.parse(String(r.analysis_json)) as AutoCollectAnalysis;
      } catch {
        analysis = null;
      }
    }
    return {
      id: String(r.id),
      triggerType: String(r.trigger_type) as AutoCollectTrigger,
      status: String(r.status) as AutoCollectRunStatus,
      startedAtUtc: String(r.started_at_utc),
      finishedAtUtc: String(r.finished_at_utc),
      durationMs: Number(r.duration_ms),
      summaryMessage: String(r.summary_message),
      cooldownRemainingMs: Number(r.cooldown_remaining_ms ?? 0),
      shopResults,
      analysis,
    };
  }

  insertAutoCollectRun(run: AutoCollectRunRow): void {
    this.db
      .prepare(
        `INSERT INTO auto_collect_runs (
          id, trigger_type, status, started_at_utc, finished_at_utc,
          duration_ms, summary_message, cooldown_remaining_ms, shop_results_json, analysis_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.triggerType,
        run.status,
        run.startedAtUtc,
        run.finishedAtUtc,
        run.durationMs,
        run.summaryMessage,
        run.cooldownRemainingMs,
        JSON.stringify(run.shopResults),
        run.analysis ? JSON.stringify(run.analysis) : null,
      );
  }

  updateAutoCollectRunAnalysis(params: {
    runId: string;
    analysis: AutoCollectAnalysis;
    shopResults?: AutoCollectShopResult[];
    summaryMessage?: string;
  }): void {
    // 原位刷新最新有效采集的诊断结果，避免改变 finished_at_utc 干扰 1 小时冷却计时
    if (params.shopResults && params.summaryMessage !== undefined) {
      this.db
        .prepare(
          `UPDATE auto_collect_runs
           SET analysis_json = ?, shop_results_json = ?, summary_message = ?
           WHERE id = ?`,
        )
        .run(
          JSON.stringify(params.analysis),
          JSON.stringify(params.shopResults),
          params.summaryMessage,
          params.runId,
        );
      return;
    }
    this.db
      .prepare('UPDATE auto_collect_runs SET analysis_json = ? WHERE id = ?')
      .run(JSON.stringify(params.analysis), params.runId);
  }

  findLastEffectiveAutoCollectRun(): AutoCollectRunRow | null {
    const r = this.db
      .prepare(
        `SELECT * FROM auto_collect_runs
         WHERE status IN ('COMPLETED', 'PARTIAL')
         ORDER BY finished_at_utc DESC
         LIMIT 1`,
      )
      .get() as Record<string, unknown> | undefined;
    return r ? this.rowToAutoCollectRun(r) : null;
  }

  findLatestAutoCollectRun(): AutoCollectRunRow | null {
    const r = this.db
      .prepare('SELECT * FROM auto_collect_runs ORDER BY finished_at_utc DESC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    return r ? this.rowToAutoCollectRun(r) : null;
  }

  listAutoCollectRuns(limit = 20): AutoCollectRunRow[] {
    const rows = this.db
      .prepare('SELECT * FROM auto_collect_runs ORDER BY finished_at_utc DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToAutoCollectRun(r));
  }

  private rowToShopSyncState(r: Record<string, unknown>): ShopSyncStateRow {
    return {
      shopId: String(r.shop_id),
      consecutiveFailures: Number(r.consecutive_failures ?? 0),
      nextRetryAtUtc: r.next_retry_at_utc ? String(r.next_retry_at_utc) : null,
      retryPaused: Boolean(r.retry_paused),
      lastError: String(r.last_error ?? ''),
      lastTokenRefreshAtUtc: r.last_token_refresh_at_utc ? String(r.last_token_refresh_at_utc) : null,
      lastTokenRefreshStatus: String(r.last_token_refresh_status ?? ''),
      lastSuccessAtUtc: r.last_success_at_utc ? String(r.last_success_at_utc) : null,
      updatedAtUtc: String(r.updated_at_utc),
    };
  }

  findShopSyncState(shopId: string): ShopSyncStateRow | null {
    const r = this.db.prepare('SELECT * FROM shop_sync_states WHERE shop_id = ?').get(shopId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.rowToShopSyncState(r) : null;
  }

  listShopSyncStates(): ShopSyncStateRow[] {
    const rows = this.db.prepare('SELECT * FROM shop_sync_states').all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToShopSyncState(r));
  }

  upsertShopSyncState(state: ShopSyncStateRow): void {
    this.db
      .prepare(
        `INSERT INTO shop_sync_states (
          shop_id, consecutive_failures, next_retry_at_utc, retry_paused,
          last_error, last_token_refresh_at_utc, last_token_refresh_status,
          last_success_at_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(shop_id) DO UPDATE SET
          consecutive_failures = excluded.consecutive_failures,
          next_retry_at_utc = excluded.next_retry_at_utc,
          retry_paused = excluded.retry_paused,
          last_error = excluded.last_error,
          last_token_refresh_at_utc = excluded.last_token_refresh_at_utc,
          last_token_refresh_status = excluded.last_token_refresh_status,
          last_success_at_utc = excluded.last_success_at_utc,
          updated_at_utc = excluded.updated_at_utc`,
      )
      .run(
        state.shopId,
        state.consecutiveFailures,
        state.nextRetryAtUtc,
        state.retryPaused ? 1 : 0,
        state.lastError,
        state.lastTokenRefreshAtUtc,
        state.lastTokenRefreshStatus,
        state.lastSuccessAtUtc,
        state.updatedAtUtc,
      );
  }

  getSettingJson<T>(key: string): T | null {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  setSettingJson<T>(key: string, value: T, updatedAtUtc: string): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at_utc)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at_utc = excluded.updated_at_utc`,
      )
      .run(key, JSON.stringify(value), updatedAtUtc);
  }

  insertLocalAiAnalysis(record: LocalAiAnalysisRecord): void {
    this.db
      .prepare(
        `INSERT INTO local_ai_analyses (
          id, created_at_utc, created_by_user_id, provider, base_url, model, skill_ids_json,
          data_mode, focus_question, status, duration_ms, prompt_preview,
          headline, data_checks_summary, findings_json, next_actions_json,
          raw_response, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.createdAtUtc,
        record.createdByUserId ?? 'admin',
        record.provider,
        record.baseUrl,
        record.model,
        JSON.stringify(record.skillIds),
        record.dataMode,
        record.focusQuestion,
        record.status,
        record.durationMs,
        record.promptPreview,
        record.headline,
        record.dataChecksSummary,
        JSON.stringify(record.findings),
        JSON.stringify(record.nextActions),
        record.rawResponse,
        record.errorMessage,
      );
  }

  listLocalAiAnalyses(limit = 20, createdByUserId?: string): LocalAiAnalysisRecord[] {
    const rows = (
      createdByUserId
        ? this.db
            .prepare(
              'SELECT * FROM local_ai_analyses WHERE created_by_user_id = ? ORDER BY created_at_utc DESC LIMIT ?',
            )
            .all(createdByUserId, limit)
        : this.db
            .prepare('SELECT * FROM local_ai_analyses ORDER BY created_at_utc DESC LIMIT ?')
            .all(limit)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      createdAtUtc: String(r.created_at_utc),
      createdByUserId: String(r.created_by_user_id ?? 'admin'),
      provider: String(r.provider) as LocalAiProvider,
      baseUrl: String(r.base_url),
      model: String(r.model),
      skillIds: JSON.parse(String(r.skill_ids_json || '[]')) as LocalAiSkillId[],
      dataMode: String(r.data_mode) as LocalAiAnalysisRecord['dataMode'],
      focusQuestion: String(r.focus_question ?? ''),
      status: String(r.status) as LocalAiAnalysisRecord['status'],
      durationMs: Number(r.duration_ms ?? 0),
      promptPreview: String(r.prompt_preview ?? ''),
      headline: String(r.headline ?? ''),
      dataChecksSummary: String(r.data_checks_summary ?? ''),
      findings: JSON.parse(String(r.findings_json || '[]')) as LocalAiSpecialFinding[],
      nextActions: JSON.parse(String(r.next_actions_json || '[]')) as string[],
      rawResponse: String(r.raw_response ?? ''),
      errorMessage: String(r.error_message ?? ''),
    }));
  }
}
