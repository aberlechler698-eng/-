import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * 打开或初始化本地 SQLite 数据库（使用 Node 内置 node:sqlite，零原生编译依赖）。
 * 表结构保持标准关系型设计，未来切换 PostgreSQL 时只需实现 InspectorRepository 接口即可替换。
 */
export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  // 性能调优 PRAGMA（支持单机几万~几十万行订单高并发读写）
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA cache_size = -64000;'); // 64 MB 页缓存
  db.exec('PRAGMA temp_store = MEMORY;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      site TEXT NOT NULL,
      report_timezone TEXT NOT NULL,
      default_currency TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      data_source_type TEXT NOT NULL,
      operating_mode TEXT NOT NULL,
      erp_source TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_shop_scopes (
      user_id TEXT NOT NULL,
      shop_id TEXT NOT NULL,
      access_level TEXT NOT NULL DEFAULT 'FULL',
      PRIMARY KEY (user_id, shop_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS import_batches (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      data_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      data_origin TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_hash TEXT NOT NULL,
      coverage_start_utc TEXT NOT NULL,
      coverage_end_utc TEXT NOT NULL,
      is_coverage_verified INTEGER NOT NULL DEFAULT 1,
      row_count INTEGER NOT NULL DEFAULT 0,
      valid_row_count INTEGER NOT NULL DEFAULT 0,
      issue_row_count INTEGER NOT NULL DEFAULT 0,
      imported_by TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_import_batches_idempotent
      ON import_batches(shop_id, data_type, file_hash, coverage_start_utc, coverage_end_utc);

    CREATE TABLE IF NOT EXISTS order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      site TEXT NOT NULL,
      order_id TEXT NOT NULL,
      sub_order_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      product_name TEXT NOT NULL,
      paid_at_raw TEXT NOT NULL,
      paid_at_utc TEXT NOT NULL,
      source_timezone TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      is_paid INTEGER NOT NULL,
      amount REAL,
      currency TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      source_row_no INTEGER NOT NULL,
      data_origin TEXT NOT NULL,
      platform_meta_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
      FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_order_lines_unique_in_batch
      ON order_lines(platform, shop_id, site, sub_order_id, batch_id);

    CREATE INDEX IF NOT EXISTS idx_order_lines_shop ON order_lines(shop_id);
    CREATE INDEX IF NOT EXISTS idx_order_lines_shop_paid_at ON order_lines(shop_id, paid_at_utc);
    CREATE INDEX IF NOT EXISTS idx_order_lines_shop_sub_order ON order_lines(shop_id, sub_order_id);

    CREATE TABLE IF NOT EXISTS refund_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      site TEXT NOT NULL,
      order_id TEXT NOT NULL,
      sub_order_id TEXT NOT NULL,
      refund_id TEXT NOT NULL,
      refund_status_raw TEXT NOT NULL,
      refund_outcome TEXT NOT NULL,
      refund_success_at_raw TEXT NOT NULL,
      refund_success_at_utc TEXT,
      source_timezone TEXT NOT NULL,
      refund_amount REAL,
      currency TEXT NOT NULL,
      refund_reason TEXT NOT NULL,
      is_partial INTEGER NOT NULL DEFAULT 0,
      is_shipping_only INTEGER NOT NULL DEFAULT 0,
      batch_id TEXT NOT NULL,
      source_row_no INTEGER NOT NULL,
      data_origin TEXT NOT NULL,
      platform_meta_json TEXT NOT NULL DEFAULT '{}',
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
      FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_refund_events_unique_in_batch
      ON refund_events(platform, shop_id, site, sub_order_id, refund_id, batch_id);

    CREATE INDEX IF NOT EXISTS idx_refund_events_shop ON refund_events(shop_id);
    CREATE INDEX IF NOT EXISTS idx_refund_events_shop_success_at ON refund_events(shop_id, refund_success_at_utc);
    CREATE INDEX IF NOT EXISTS idx_refund_events_shop_sub_order ON refund_events(shop_id, sub_order_id);

    CREATE TABLE IF NOT EXISTS parse_issues (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      shop_id TEXT NOT NULL,
      data_type TEXT NOT NULL,
      source_row_no INTEGER NOT NULL,
      code TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      raw_snippet TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
      FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inspection_snapshots (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      data_origin TEXT NOT NULL,
      status TEXT NOT NULL,
      is_triggered INTEGER NOT NULL,
      t_cutoff_utc TEXT,
      prev_denom INTEGER NOT NULL,
      prev_numer INTEGER NOT NULL,
      curr_denom INTEGER NOT NULL,
      curr_numer INTEGER NOT NULL,
      delta_pct_points REAL,
      system_hint TEXT NOT NULL,
      revision_no INTEGER NOT NULL DEFAULT 1,
      is_latest INTEGER NOT NULL DEFAULT 1,
      is_revised INTEGER NOT NULL DEFAULT 0,
      previous_snapshot_id TEXT,
      fingerprint TEXT NOT NULL,
      result_json TEXT NOT NULL,
      computed_at TEXT NOT NULL,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_snapshots_shop_latest
      ON inspection_snapshots(shop_id, is_latest, computed_at);

    CREATE TABLE IF NOT EXISTS inspection_issues (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      rule_version TEXT NOT NULL,
      issue_kind TEXT NOT NULL,
      data_origin TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      title TEXT NOT NULL,
      assignee TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      latest_snapshot_id TEXT NOT NULL,
      trigger_count INTEGER NOT NULL DEFAULT 1,
      is_revised INTEGER NOT NULL DEFAULT 0,
      elapsed_minutes REAL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
      FOREIGN KEY (latest_snapshot_id) REFERENCES inspection_snapshots(id)
    );

    CREATE TABLE IF NOT EXISTS issue_logs (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      actor TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      message TEXT NOT NULL,
      snapshot_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (issue_id) REFERENCES inspection_issues(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS trial_timings (
      id TEXT PRIMARY KEY,
      work_date TEXT NOT NULL,
      operator_name TEXT NOT NULL,
      shop_scope TEXT NOT NULL,
      mode TEXT NOT NULL,
      export_minutes REAL NOT NULL,
      check_minutes REAL NOT NULL,
      record_minutes REAL NOT NULL,
      total_minutes REAL NOT NULL,
      baseline_minutes REAL,
      anomaly_verified INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_check_notes (
      platform_id TEXT PRIMARY KEY,
      company_in_use INTEGER NOT NULL DEFAULT 0,
      erp_covered TEXT NOT NULL DEFAULT '',
      owner_name TEXT NOT NULL DEFAULT '',
      live_verified_shops INTEGER NOT NULL DEFAULT 0,
      accessible TEXT NOT NULL DEFAULT 'NOT_VERIFIED',
      readable_orders TEXT NOT NULL DEFAULT 'NOT_VERIFIED',
      readable_after_sales TEXT NOT NULL DEFAULT 'NOT_VERIFIED',
      computable_168h_rate TEXT NOT NULL DEFAULT 'NOT_VERIFIED',
      sustainable_sync TEXT NOT NULL DEFAULT 'NOT_VERIFIED',
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shop_api_credentials (
      shop_id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      encrypted_payload TEXT NOT NULL,
      auth_status TEXT NOT NULL DEFAULT 'UNBOUND',
      expires_at_utc TEXT,
      refresh_expires_at_utc TEXT,
      external_subject_id TEXT NOT NULL DEFAULT '',
      external_subject_name TEXT NOT NULL DEFAULT '',
      scopes_json TEXT NOT NULL DEFAULT '[]',
      grant_mode TEXT NOT NULL DEFAULT 'authorization_code',
      last_test_status TEXT NOT NULL DEFAULT 'UNTESTED',
      last_test_message TEXT NOT NULL DEFAULT '',
      last_tested_at TEXT,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS platform_apps (
      platform TEXT PRIMARY KEY,
      app_key TEXT NOT NULL,
      encrypted_app_secret TEXT NOT NULL,
      redirect_uri TEXT NOT NULL DEFAULT '',
      scope TEXT NOT NULL DEFAULT '',
      service_id TEXT NOT NULL DEFAULT '',
      grant_mode TEXT NOT NULL DEFAULT 'authorization_code',
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL,
      platform TEXT NOT NULL,
      grant_mode TEXT NOT NULL,
      external_shop_id TEXT NOT NULL DEFAULT '',
      initiated_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at_utc TEXT NOT NULL,
      consumed_at_utc TEXT,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auto_collect_runs (
      id TEXT PRIMARY KEY,
      trigger_type TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at_utc TEXT NOT NULL,
      finished_at_utc TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      summary_message TEXT NOT NULL,
      cooldown_remaining_ms INTEGER NOT NULL DEFAULT 0,
      shop_results_json TEXT NOT NULL DEFAULT '[]',
      analysis_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_auto_collect_runs_finished
      ON auto_collect_runs(finished_at_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_import_batches_shop_coverage
      ON import_batches(shop_id, data_type, coverage_end_utc);

    CREATE TABLE IF NOT EXISTS shop_sync_states (
      shop_id TEXT PRIMARY KEY,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      next_retry_at_utc TEXT,
      retry_paused INTEGER NOT NULL DEFAULT 0,
      last_error TEXT NOT NULL DEFAULT '',
      last_token_refresh_at_utc TEXT,
      last_token_refresh_status TEXT NOT NULL DEFAULT '',
      last_success_at_utc TEXT,
      updated_at_utc TEXT NOT NULL,
      FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_ai_analyses (
      id TEXT PRIMARY KEY,
      created_at_utc TEXT NOT NULL,
      created_by_user_id TEXT NOT NULL DEFAULT 'admin',
      provider TEXT NOT NULL,
      base_url TEXT NOT NULL,
      model TEXT NOT NULL,
      skill_ids_json TEXT NOT NULL DEFAULT '[]',
      data_mode TEXT NOT NULL,
      focus_question TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      prompt_preview TEXT NOT NULL DEFAULT '',
      headline TEXT NOT NULL DEFAULT '',
      data_checks_summary TEXT NOT NULL DEFAULT '',
      findings_json TEXT NOT NULL DEFAULT '[]',
      next_actions_json TEXT NOT NULL DEFAULT '[]',
      raw_response TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_local_ai_analyses_created
      ON local_ai_analyses(created_at_utc DESC);
  `);

  // 兼容旧版本本地 SQLite 库：安全补齐 shop_api_credentials 新增的 OAuth 生命周期列
  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(shop_api_credentials)').all() as Array<{ name: string }>).map((c) => c.name),
  );
  const alterCols: Array<[string, string]> = [
    ['auth_status', "TEXT NOT NULL DEFAULT 'UNBOUND'"],
    ['expires_at_utc', 'TEXT'],
    ['refresh_expires_at_utc', 'TEXT'],
    ['external_subject_id', "TEXT NOT NULL DEFAULT ''"],
    ['external_subject_name', "TEXT NOT NULL DEFAULT ''"],
    ['scopes_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['grant_mode', "TEXT NOT NULL DEFAULT 'authorization_code'"],
  ];
  for (const [col, ddl] of alterCols) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE shop_api_credentials ADD COLUMN ${col} ${ddl};`);
    }
  }

  // 安全补齐订单与退款表的千牛非 PII 扩展元数据列
  const orderCols = new Set(
    (db.prepare('PRAGMA table_info(order_lines)').all() as Array<{ name: string }>).map((c) => c.name),
  );
  if (!orderCols.has('platform_meta_json')) {
    db.exec("ALTER TABLE order_lines ADD COLUMN platform_meta_json TEXT NOT NULL DEFAULT '{}';");
  }
  const refundCols = new Set(
    (db.prepare('PRAGMA table_info(refund_events)').all() as Array<{ name: string }>).map((c) => c.name),
  );
  if (!refundCols.has('platform_meta_json')) {
    db.exec("ALTER TABLE refund_events ADD COLUMN platform_meta_json TEXT NOT NULL DEFAULT '{}';");
  }
  const aiCols = new Set(
    (db.prepare('PRAGMA table_info(local_ai_analyses)').all() as Array<{ name: string }>).map((c) => c.name),
  );
  if (!aiCols.has('created_by_user_id')) {
    db.exec("ALTER TABLE local_ai_analyses ADD COLUMN created_by_user_id TEXT NOT NULL DEFAULT 'admin';");
  }

  return db;
}
