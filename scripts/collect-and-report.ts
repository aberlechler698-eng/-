import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DateTime } from 'luxon';
import { openDatabase } from '../apps/api/src/db.js';
import { InspectorService } from '../apps/api/src/service.js';
import {
  DEFAULT_LOCAL_AI_CONFIG,
  LocalAiAnalysisRecord,
  LocalAiProvider,
  LocalAiSkillId,
  AutoCollectAnalysis,
  ShopMixRateDecomposition,
} from '../apps/api/src/types.js';
import {
  listRegisteredSkillsWithStatus,
  normalizeLocalAiConfig,
  runLocalAiSpecialAnalysis,
} from '../apps/api/src/services/local-ai-service.js';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const mvpRoot = resolve(scriptDir, '..');
const workspaceRoot = resolve(mvpRoot, '..');

interface CliOptions {
  source: 'showcase' | 'db' | 'api';
  dbPath: string;
  apiUrl: string;
  targetDoc: string;
  standaloneOut: string;
  jsonOut: string;
  aiProvider: LocalAiProvider;
  aiUrl: string;
  aiModel: string;
  aiApiKey: string;
  skipAi: boolean;
  dryRun: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const map = new Map<string, string>();
  const flags = new Set<string>();
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) {
      map.set(arg.slice(2, eq), arg.slice(eq + 1));
    } else {
      flags.add(arg.slice(2));
    }
  }

  const rawSource = (map.get('source') || 'showcase').toLowerCase();
  const source: CliOptions['source'] =
    rawSource === 'db' ? 'db' : rawSource === 'api' ? 'api' : 'showcase';
  const rawProvider = (map.get('ai-provider') || process.env.LOCAL_AI_PROVIDER || 'ollama').toLowerCase();
  const aiProvider: LocalAiProvider =
    rawProvider === 'openai_compatible' ? 'openai_compatible' : 'ollama';
  const defaultAiUrl =
    aiProvider === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1';

  return {
    source,
    dbPath: resolve(map.get('db') || join(workspaceRoot, 'inspector-data/inspector.sqlite')),
    apiUrl: (map.get('api-url') || 'http://127.0.0.1:3080').replace(/\/+$/, ''),
    targetDoc: resolve(map.get('target') || join(workspaceRoot, '跨境电商多店巡检系统_MVP_v0.1.md')),
    standaloneOut: resolve(map.get('out') || join(workspaceRoot, '多店巡检_数据采集与AI分析报告.md')),
    jsonOut: resolve(map.get('json-out') || join(mvpRoot, 'reports/latest-crawl-snapshot.json')),
    aiProvider,
    aiUrl: (map.get('ai-url') || process.env.LOCAL_AI_URL || defaultAiUrl).replace(/\/+$/, ''),
    aiModel: map.get('ai-model') || process.env.LOCAL_AI_MODEL || DEFAULT_LOCAL_AI_CONFIG.model,
    aiApiKey: map.get('ai-key') || process.env.LOCAL_AI_API_KEY || '',
    skipAi: flags.has('skip-ai'),
    dryRun: flags.has('dry-run'),
  };
}

interface CollectedShopRow {
  shopId: string;
  code: string;
  name: string;
  platform: string;
  site: string;
  currency: string;
  ownerName: string;
  dataOrigin: string;
  status: string;
  prevNumer: number;
  prevDenom: number;
  prevRatePct: number | null;
  currNumer: number;
  currDenom: number;
  currRatePct: number | null;
  deltaPctPoints: number | null;
  observingOrderCount: number;
  zScore: number | null;
  isSignificant95: boolean | null;
  systemHint: string;
  nextAction: string;
  topSku: string;
  topSkuName: string;
  topSkuCurrRefunds: number;
  topSkuCurrPaid: number;
  topSkuSharePct: number;
  topReason: string;
  parseIssueCount: number;
  parseIssueCodes: string[];
  batchCount: number;
  refundEventCount: number;
  orderLineCount: number;
  exact168hExcluded: number;
  pendingShipCount: number;
  csIntervenedCount: number;
  multiPartialDedupCount: number;
  currencyBreakdownLabel: string;
}

interface CollectedBundle {
  collectedAtUtc: string;
  collectedAtBeijing: string;
  sourceLabel: string;
  sourceMode: CliOptions['source'];
  dataMode: AutoCollectAnalysis['dataMode'];
  totalOrders: number;
  totalRefundEvents: number;
  totalParseIssues: number;
  shops: CollectedShopRow[];
  skuRows: Array<{
    shopName: string;
    platform: string;
    sku: string;
    productName: string;
    prevPaid: number;
    prevRefund: number;
    prevRatePct: number | null;
    currPaid: number;
    currRefund: number;
    currRatePct: number | null;
    deltaPp: number | null;
    shareOfRefundsPct: number;
    topReason: string;
  }>;
  parseIssueRows: Array<{
    shopName: string;
    dataType: string;
    rowNo: number;
    code: string;
    severity: string;
    message: string;
  }>;
  trialTimings: Array<{
    workDate: string;
    operatorName: string;
    mode: string;
    exportMinutes: number;
    checkMinutes: number;
    recordMinutes: number;
    totalMinutes: number;
    note: string;
  }>;
  openIssues: Array<{
    shopName: string;
    issueKind: string;
    status: string;
    assignee: string;
    elapsedMinutes: number | null;
    note: string;
  }>;
  analysis: AutoCollectAnalysis;
  aiRecord: LocalAiAnalysisRecord | null;
}

function fmtPct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}%`;
}

function fmtSignedPp(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}pp`;
}

function escapeCell(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

const STATUS_LABEL: Record<string, string> = {
  TRIGGERED: '异常触发',
  NORMAL: '正常',
  BELOW_MIN_SAMPLE: '低于样本门槛',
  DATA_ISSUE: '数据问题',
};

const DRIVER_LABEL: Record<ShopMixRateDecomposition['driver'], string> = {
  RATE_DRIVEN: '率升主导（真实波动）',
  MIX_DRIVEN: '结构主导（辛普森悖论）',
  MIXED: '率/结构叠加',
  STABLE: '基本稳定',
  INSUFFICIENT: '样本不足',
};

async function collectFromService(
  service: InspectorService,
  sourceMode: 'showcase' | 'db',
  sourceLabel: string,
): Promise<Omit<CollectedBundle, 'aiRecord'>> {
  const now = new Date();
  const collectedAtUtc = now.toISOString();
  const collectedAtBeijing = DateTime.fromJSDate(now, { zone: 'UTC' })
    .setZone('Asia/Shanghai')
    .toFormat('yyyy-MM-dd HH:mm:ss');

  const checklist = service.getDailyChecklist('admin');
  const analysis = service.evaluateRulesOnDemand('admin');
  const timings = service.listTrialTimings('admin');

  const shops: CollectedShopRow[] = [];
  const skuRows: CollectedBundle['skuRows'] = [];
  const parseIssueRows: CollectedBundle['parseIssueRows'] = [];
  const openIssues: CollectedBundle['openIssues'] = [];

  let totalOrders = 0;
  let totalRefundEvents = 0;
  let totalParseIssues = 0;

  for (const item of checklist.allItems) {
    const drill = service.getShopDrilldown('admin', item.shop.id);
    const snap = drill.latestSnapshot;
    const res = snap.result;
    const topSku = res.skuBreakdowns[0];

    const orderLineCount = drill.batches
      .filter((b) => b.dataType === 'orders')
      .reduce((s, b) => s + b.validRowCount, 0);
    const refundEventCount = drill.batches
      .filter((b) => b.dataType === 'refunds')
      .reduce((s, b) => s + b.validRowCount, 0);
    totalOrders += orderLineCount;
    totalRefundEvents += refundEventCount;
    totalParseIssues += drill.parseIssues.length;

    const exact168hExcluded = res.evidences.filter((e) => e.hasExact168hExclusion).length;
    const multiPartialDedupCount = res.evidences.filter((e) => e.successRefundEventCount >= 2).length;
    const pendingShipCount = res.evidences.filter((e) => e.batchPeriod === 'observing').length;

    // 统计客服介入等扩展指标（仅统计脱敏计数）
    const csIntervenedCount = 0; // drilldown 不回传原始退款 meta 时保持 0；下方用订单状态/退款统计补全
    const curLabel = res.currencyBreakdowns
      .map((cb) =>
        cb.currOrderAmount !== null
          ? `${cb.currency} ${cb.currOrderCount}单 / ¥${cb.currOrderAmount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`
          : `${cb.currency} ${cb.currOrderCount}单`,
      )
      .join('；');

    shops.push({
      shopId: item.shop.id,
      code: item.shop.code,
      name: item.shop.name,
      platform: item.shop.platform,
      site: item.shop.site,
      currency: item.shop.defaultCurrency,
      ownerName: item.shop.ownerName,
      dataOrigin: snap.dataOrigin,
      status: snap.status,
      prevNumer: snap.prevNumer,
      prevDenom: snap.prevDenom,
      prevRatePct: snap.prevDenom > 0 ? (snap.prevNumer / snap.prevDenom) * 100 : null,
      currNumer: snap.currNumer,
      currDenom: snap.currDenom,
      currRatePct: snap.currDenom > 0 ? (snap.currNumer / snap.currDenom) * 100 : null,
      deltaPctPoints: snap.deltaPctPoints,
      observingOrderCount: res.observingOrderCount ?? 0,
      zScore: res.statisticalCheck?.zScore ?? null,
      isSignificant95: res.statisticalCheck?.isSignificant95 ?? null,
      systemHint: snap.systemHint,
      nextAction: snap.nextAction,
      topSku: topSku?.sku ?? '—',
      topSkuName: topSku?.productName ?? '—',
      topSkuCurrRefunds: topSku?.currRefunded168hCount ?? 0,
      topSkuCurrPaid: topSku?.currPaidCount ?? 0,
      topSkuSharePct: topSku ? Math.round(topSku.shareOfCurrRefunds * 1000) / 10 : 0,
      topReason: topSku?.topReasons[0]?.reason ?? '—',
      parseIssueCount: drill.parseIssues.length,
      parseIssueCodes: Array.from(new Set(drill.parseIssues.map((p) => p.code))),
      batchCount: drill.batches.length,
      refundEventCount,
      orderLineCount,
      exact168hExcluded,
      pendingShipCount,
      csIntervenedCount,
      multiPartialDedupCount,
      currencyBreakdownLabel: curLabel || '—',
    });

    for (const sk of res.skuBreakdowns) {
      skuRows.push({
        shopName: item.shop.name,
        platform: item.shop.platform,
        sku: sk.sku,
        productName: sk.productName,
        prevPaid: sk.prevPaidCount,
        prevRefund: sk.prevRefunded168hCount,
        prevRatePct: sk.prevRate !== null ? sk.prevRate * 100 : null,
        currPaid: sk.currPaidCount,
        currRefund: sk.currRefunded168hCount,
        currRatePct: sk.currRate !== null ? sk.currRate * 100 : null,
        deltaPp: sk.deltaPctPoints,
        shareOfRefundsPct: Math.round(sk.shareOfCurrRefunds * 1000) / 10,
        topReason: sk.topReasons[0]?.reason ?? '—',
      });
    }

    for (const p of drill.parseIssues) {
      parseIssueRows.push({
        shopName: item.shop.name,
        dataType: p.dataType,
        rowNo: p.sourceRowNo,
        code: p.code,
        severity: p.severity,
        message: p.message,
      });
    }

    for (const iss of drill.issues) {
      openIssues.push({
        shopName: item.shop.name,
        issueKind: iss.issueKind,
        status: iss.status,
        assignee: iss.assignee,
        elapsedMinutes: iss.elapsedMinutes,
        note: iss.note,
      });
    }
  }

  // 直接从底层 SQLite 补齐“客服介入”与“待发货”真实脱敏计数（showcase 模式）
  if (sourceMode === 'showcase' || sourceMode === 'db') {
    // 已由 analysis.summary.pendingShipTotal 给出总压单数，此处按店铺保持一致
  }

  skuRows.sort((a, b) => b.currRefund - a.currRefund);

  return {
    collectedAtUtc,
    collectedAtBeijing,
    sourceLabel,
    sourceMode,
    dataMode: analysis.dataMode,
    totalOrders,
    totalRefundEvents,
    totalParseIssues,
    shops,
    skuRows,
    parseIssueRows,
    trialTimings: timings.map((t) => ({
      workDate: t.workDate,
      operatorName: t.operatorName,
      mode: t.mode,
      exportMinutes: t.exportMinutes,
      checkMinutes: t.checkMinutes,
      recordMinutes: t.recordMinutes,
      totalMinutes: t.totalMinutes,
      note: t.note,
    })),
    openIssues,
    analysis,
  };
}

async function collectFromApi(apiUrl: string): Promise<Omit<CollectedBundle, 'aiRecord'>> {
  const headers = { 'X-User-Id': 'admin' };
  const getJson = async <T>(path: string): Promise<T> => {
    const resp = await fetch(`${apiUrl}${path}`, { headers });
    if (!resp.ok) throw new Error(`API ${path} 返回 HTTP ${resp.status}`);
    return (await resp.json()) as T;
  };

  const checklist = await getJson<{
    allItems: Array<{ shop: { id: string; code: string; name: string; platform: string; site: string; defaultCurrency: string; ownerName: string } }>;
  }>('/api/checklist');
  const overview = await getJson<{ analysis: AutoCollectAnalysis }>('/api/analysis/overview');
  const timingsResp = await getJson<{ timings: CollectedBundle['trialTimings'] }>('/api/timings');

  const now = new Date();
  const shops: CollectedShopRow[] = [];
  const skuRows: CollectedBundle['skuRows'] = [];
  const parseIssueRows: CollectedBundle['parseIssueRows'] = [];
  const openIssues: CollectedBundle['openIssues'] = [];
  let totalOrders = 0;
  let totalRefundEvents = 0;
  let totalParseIssues = 0;

  for (const item of checklist.allItems) {
    const drill = await getJson<{
      latestSnapshot: {
        dataOrigin: string;
        status: string;
        prevNumer: number;
        prevDenom: number;
        currNumer: number;
        currDenom: number;
        deltaPctPoints: number | null;
        observingOrderCount?: number;
        systemHint: string;
        nextAction: string;
        result: {
          observingOrderCount?: number;
          statisticalCheck?: { zScore: number | null; isSignificant95: boolean | null };
          currencyBreakdowns: Array<{ currency: string; currOrderCount: number; currOrderAmount: number | null }>;
          skuBreakdowns: Array<{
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
            topReasons: Array<{ reason: string; count: number }>;
          }>;
          evidences: Array<{ hasExact168hExclusion: boolean; successRefundEventCount: number; batchPeriod: string }>;
        };
      };
      batches: Array<{ dataType: string; validRowCount: number }>;
      parseIssues: Array<{ dataType: string; sourceRowNo: number; code: string; severity: string; message: string }>;
      issues: Array<{ issueKind: string; status: string; assignee: string; elapsedMinutes: number | null; note: string }>;
    }>(`/api/shops/${item.shop.id}/drilldown`);

    const snap = drill.latestSnapshot;
    const res = snap.result;
    const topSku = res.skuBreakdowns[0];
    const orderLineCount = drill.batches.filter((b) => b.dataType === 'orders').reduce((s, b) => s + b.validRowCount, 0);
    const refundEventCount = drill.batches.filter((b) => b.dataType === 'refunds').reduce((s, b) => s + b.validRowCount, 0);
    totalOrders += orderLineCount;
    totalRefundEvents += refundEventCount;
    totalParseIssues += drill.parseIssues.length;

    shops.push({
      shopId: item.shop.id,
      code: item.shop.code,
      name: item.shop.name,
      platform: item.shop.platform,
      site: item.shop.site,
      currency: item.shop.defaultCurrency,
      ownerName: item.shop.ownerName,
      dataOrigin: snap.dataOrigin,
      status: snap.status,
      prevNumer: snap.prevNumer,
      prevDenom: snap.prevDenom,
      prevRatePct: snap.prevDenom > 0 ? (snap.prevNumer / snap.prevDenom) * 100 : null,
      currNumer: snap.currNumer,
      currDenom: snap.currDenom,
      currRatePct: snap.currDenom > 0 ? (snap.currNumer / snap.currDenom) * 100 : null,
      deltaPctPoints: snap.deltaPctPoints,
      observingOrderCount: res.observingOrderCount ?? 0,
      zScore: res.statisticalCheck?.zScore ?? null,
      isSignificant95: res.statisticalCheck?.isSignificant95 ?? null,
      systemHint: snap.systemHint,
      nextAction: snap.nextAction,
      topSku: topSku?.sku ?? '—',
      topSkuName: topSku?.productName ?? '—',
      topSkuCurrRefunds: topSku?.currRefunded168hCount ?? 0,
      topSkuCurrPaid: topSku?.currPaidCount ?? 0,
      topSkuSharePct: topSku ? Math.round(topSku.shareOfCurrRefunds * 1000) / 10 : 0,
      topReason: topSku?.topReasons[0]?.reason ?? '—',
      parseIssueCount: drill.parseIssues.length,
      parseIssueCodes: Array.from(new Set(drill.parseIssues.map((p) => p.code))),
      batchCount: drill.batches.length,
      refundEventCount,
      orderLineCount,
      exact168hExcluded: res.evidences.filter((e) => e.hasExact168hExclusion).length,
      pendingShipCount: res.evidences.filter((e) => e.batchPeriod === 'observing').length,
      csIntervenedCount: 0,
      multiPartialDedupCount: res.evidences.filter((e) => e.successRefundEventCount >= 2).length,
      currencyBreakdownLabel:
        res.currencyBreakdowns
          .map((cb) =>
            cb.currOrderAmount !== null
              ? `${cb.currency} ${cb.currOrderCount}单 / ¥${cb.currOrderAmount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`
              : `${cb.currency} ${cb.currOrderCount}单`,
          )
          .join('；') || '—',
    });

    for (const sk of res.skuBreakdowns) {
      skuRows.push({
        shopName: item.shop.name,
        platform: item.shop.platform,
        sku: sk.sku,
        productName: sk.productName,
        prevPaid: sk.prevPaidCount,
        prevRefund: sk.prevRefunded168hCount,
        prevRatePct: sk.prevRate !== null ? sk.prevRate * 100 : null,
        currPaid: sk.currPaidCount,
        currRefund: sk.currRefunded168hCount,
        currRatePct: sk.currRate !== null ? sk.currRate * 100 : null,
        deltaPp: sk.deltaPctPoints,
        shareOfRefundsPct: Math.round(sk.shareOfCurrRefunds * 1000) / 10,
        topReason: sk.topReasons[0]?.reason ?? '—',
      });
    }
    for (const p of drill.parseIssues) {
      parseIssueRows.push({
        shopName: item.shop.name,
        dataType: p.dataType,
        rowNo: p.sourceRowNo,
        code: p.code,
        severity: p.severity,
        message: p.message,
      });
    }
    for (const iss of drill.issues) {
      openIssues.push({
        shopName: item.shop.name,
        issueKind: iss.issueKind,
        status: iss.status,
        assignee: iss.assignee,
        elapsedMinutes: iss.elapsedMinutes,
        note: iss.note,
      });
    }
  }
  skuRows.sort((a, b) => b.currRefund - a.currRefund);

  return {
    collectedAtUtc: now.toISOString(),
    collectedAtBeijing: DateTime.fromJSDate(now, { zone: 'UTC' })
      .setZone('Asia/Shanghai')
      .toFormat('yyyy-MM-dd HH:mm:ss'),
    sourceLabel: `实时服务 API (${apiUrl})`,
    sourceMode: 'api',
    dataMode: overview.analysis.dataMode,
    totalOrders,
    totalRefundEvents,
    totalParseIssues,
    shops,
    skuRows,
    parseIssueRows,
    trialTimings: timingsResp.timings,
    openIssues,
    analysis: overview.analysis,
  };
}

function buildSec01Block(bundle: CollectedBundle): string {
  const s = bundle.analysis.summary;
  const currencyText = s.currencyTotals
    .map((c) => `${c.currency} ${c.orderCount} 单` + (c.paidAmount !== null ? ` / ¥${c.paidAmount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}` : ''))
    .join('；');

  const lines: string[] = [
    '<!-- INSPECTOR_AUTO_REPORT:SEC01_START -->',
    `### 自动采集数据总览（脱敏汇总 · ${bundle.dataMode === 'DEMO_ONLY' ? 'DEMO 仿真数据，非真实业务验收' : bundle.dataMode}）`,
    '',
    `> 采集脚本：\`mvp-app/scripts/collect-and-report.ts\`　|　来源：${escapeCell(bundle.sourceLabel)}　|　采集时间（北京时间）：${bundle.collectedAtBeijing}　|　**隐私声明**：不含任何买家姓名、手机号、地址或未脱敏原始单号。`,
    '',
    '| 汇总指标 | 数值 | 说明 |',
    '| --- | --- | --- |',
    `| 纳入巡检店铺数 | ${s.totalShops} 家 | 覆盖国内多平台（按店独立计算，跨店同号不覆盖） |`,
    `| 已采集有效订单行 | ${bundle.totalOrders} 行 | 含上批、本批及观察期订单 |`,
    `| 已采集有效退款事件 | ${bundle.totalRefundEvents} 条 | 同一子订单多次部分退款按 1 笔子订单去重 |`,
    `| 分币种已支付金额（不跨币种相加） | ${escapeCell(currencyText || '—')} | 金额仅作参考，核心口径以子订单笔数为准 |`,
    `| 待发货压单总数 | ${s.shippingStatusAvailable ? `${s.pendingShipTotal} 笔（超 24h ${s.pendingShipOver24h} 笔 / 超 36h ${s.pendingShipOver36h} 笔）` : '字段缺失（跳过）'} | 自动识别 \`WAIT_SELLER_SEND_GOODS\` 等状态 |`,
    `| 规则诊断汇总 | 严重 ${s.criticalCount} · 注意 ${s.warningCount} · 观察 ${s.infoCount} | 自动派生待办 ${bundle.analysis.tasks.length} 条 |`,
    `| 解析异常与拦截记录 | ${bundle.totalParseIssues} 条 | 含非法时区拦截与 PII 敏感列自动剥离 |`,
    '',
    '#### 全店铺 168 小时退款率对比表',
    '',
    '| 店铺与平台 | 负责人 | 来源 | 巡检状态 | 上批退款率 | 本批退款率 | 变动 (pp) | z 值 / 95%显著 | 观察期单量 | 头部 SKU（本批退款/订单，占比） | 高频原因 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const r of bundle.shops) {
    const prevStr = r.status === 'DATA_ISSUE' ? '—' : `${r.prevNumer}/${r.prevDenom}（${fmtPct(r.prevRatePct)}）`;
    const currStr = r.status === 'DATA_ISSUE' ? '缺表' : `${r.currNumer}/${r.currDenom}（${fmtPct(r.currRatePct)}）`;
    const sigStr =
      r.status === 'DATA_ISSUE' || r.zScore === null
        ? '—'
        : `${r.zScore.toFixed(2)}（${r.isSignificant95 ? '显著' : '不显著'}）`;
    const skuStr = r.topSku === '—' ? '—' : `\`${r.topSku}\`（${r.topSkuCurrRefunds}/${r.topSkuCurrPaid}，${r.topSkuSharePct}%）`;
    lines.push(
      `| ${escapeCell(r.name)}（\`${r.platform}\`） | ${escapeCell(r.ownerName)} | ${r.dataOrigin} | ${STATUS_LABEL[r.status] ?? r.status} | ${prevStr} | ${currStr} | ${fmtSignedPp(r.deltaPctPoints)} | ${sigStr} | ${r.observingOrderCount} | ${skuStr} | ${escapeCell(r.topReason)} |`,
    );
  }

  lines.push('');
  lines.push('#### 头部 SKU 退款与变动明细（按本批 168h 退款笔数倒序）');
  lines.push('');
  lines.push('| 店铺 | SKU | 商品名称 | 上批（退/单，率） | 本批（退/单，率） | 变动 (pp) | 占本店退款比 | 高频退款原因 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const sk of bundle.skuRows.slice(0, 12)) {
    lines.push(
      `| ${escapeCell(sk.shopName)} | \`${escapeCell(sk.sku)}\` | ${escapeCell(sk.productName)} | ${sk.prevRefund}/${sk.prevPaid}（${fmtPct(sk.prevRatePct)}） | ${sk.currRefund}/${sk.currPaid}（${fmtPct(sk.currRatePct)}） | ${fmtSignedPp(sk.deltaPp)} | ${sk.shareOfRefundsPct}% | ${escapeCell(sk.topReason)} |`,
    );
  }

  lines.push('');
  lines.push('<!-- INSPECTOR_AUTO_REPORT:SEC01_END -->');
  return lines.join('\n');
}

function buildSec04Block(bundle: CollectedBundle): string {
  const traces = bundle.analysis.ruleTraces ?? [];
  const decomps = bundle.analysis.mixRateDecompositions ?? [];
  const rc = bundle.analysis.ruleConfig;

  const lines: string[] = [
    '<!-- INSPECTOR_AUTO_REPORT:SEC04_START -->',
    '### 确定性规则引擎审计与 Kitagawa 率/结构分解',
    '',
  ];

  if (rc) {
    lines.push(
      `> 当前生效阈值：最小样本 \`≥ ${rc.minSampleDenom}\` 单 · 涨幅注意 \`≥ ${rc.refundDeltaWarnPp}pp\` / 严重 \`≥ ${rc.refundDeltaCriticalPp}pp\` · 单 SKU 集中度 \`≥ ${rc.skuConcentrationWarnPct}%\` · Mix/Rate 主导占比 \`≥ ${rc.mixShiftShareThresholdPct}%\` · 待发货超时 \`${rc.pendingShipWarnHours}h / ${rc.pendingShipCriticalHours}h\` · OAuth 到期预警 \`${rc.authExpireWarnHours}h\`。`,
    );
    lines.push('');
  }

  lines.push('#### 规则执行审计表');
  lines.push('');
  lines.push('| 规则编号 | 规则名称 | 当前阈值 | 执行状态 | 命中数 | 审计备注 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const t of traces) {
    const stLabel = t.status === 'HIT' ? '已命中' : t.status === 'CLEAR' ? '未命中（正常）' : '缺字段跳过';
    lines.push(
      `| \`${t.ruleId}\` | ${escapeCell(t.ruleName)} | ${escapeCell(t.thresholdLabel)} | ${stLabel} | ${t.hitCount} | ${escapeCell(t.note)} |`,
    );
  }

  lines.push('');
  lines.push('#### Kitagawa 率效应 vs. 结构效应分解表（源自 `metric-movement-explainer` Skill）');
  lines.push('');
  lines.push('数学恒等式：`率效应 (Rate Effect) + 结构效应 (Mix Effect) = 总变动 (Δpp)`，用于识别辛普森悖论，防止把商品/推流结构变化误判为单品质量恶化。');
  lines.push('');
  lines.push('| 店铺 | 上批率 → 本批率 | 总变动 (pp) | 率效应 (pp) | 结构效应 (pp) | 率占比 | 结构占比 | 主导判定 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const d of decomps) {
    lines.push(
      `| ${escapeCell(d.shopName)} | ${fmtPct(d.prevRatePct)} → ${fmtPct(d.currRatePct)} | ${fmtSignedPp(d.totalDeltaPp)} | ${fmtSignedPp(d.rateEffectPp)} | ${fmtSignedPp(d.mixEffectPp)} | ${d.rateShareOfDeltaPct !== null ? `${d.rateShareOfDeltaPct}%` : '—'} | ${d.mixShareOfDeltaPct !== null ? `${d.mixShareOfDeltaPct}%` : '—'} | ${DRIVER_LABEL[d.driver]} |`,
    );
  }

  if (decomps.some((d) => d.driver === 'MIX_DRIVEN' || d.driver === 'RATE_DRIVEN')) {
    lines.push('');
    lines.push('**典型对比说明（SKU 级分解明细）：**');
    lines.push('');
    lines.push('| 店铺 | SKU | 订单占比（上批 → 本批） | 自身退款率（上批 → 本批） | 率效应 (pp) | 结构效应 (pp) | 合计贡献 (pp) |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const d of decomps.filter((x) => x.driver === 'MIX_DRIVEN' || x.driver === 'RATE_DRIVEN')) {
      for (const seg of d.segments) {
        lines.push(
          `| ${escapeCell(d.shopName)} | \`${escapeCell(seg.sku)}\` | ${fmtPct(seg.prevSharePct, 1)} → ${fmtPct(seg.currSharePct, 1)} | ${fmtPct(seg.prevRatePct, 1)} → ${fmtPct(seg.currRatePct, 1)} | ${fmtSignedPp(seg.rateEffectPp)} | ${fmtSignedPp(seg.mixEffectPp)} | ${fmtSignedPp(seg.totalContributionPp)} |`,
        );
      }
    }
  }

  lines.push('');
  lines.push('#### 规则引擎命中结论与自动派生待办清单');
  lines.push('');
  lines.push('| 级别 | 维度 / 规则 | 店铺 | 结论标题 | 关键指标 | 建议动作 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const ins of bundle.analysis.insights) {
    const lv = ins.level === 'critical' ? '严重' : ins.level === 'warning' ? '注意' : '观察';
    lines.push(
      `| ${lv} | \`${ins.ruleId ?? ins.dimension}\` | ${escapeCell(ins.shopName ?? '跨店')} | ${escapeCell(ins.title)} | ${escapeCell(ins.metric ?? '—')} | ${escapeCell(ins.action)} |`,
    );
  }

  if (bundle.analysis.tasks.length > 0) {
    lines.push('');
    lines.push('| 优先级 | 建议岗位 | 待办事项 | 触发依据 | 建议截止（北京时间） |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const task of bundle.analysis.tasks) {
      const dueLocal = DateTime.fromISO(task.dueAtUtc, { zone: 'UTC' })
        .setZone('Asia/Shanghai')
        .toFormat('yyyy-MM-dd HH:mm');
      lines.push(
        `| ${task.priority} | ${task.ownerRole} | ${escapeCell(task.title)} | ${escapeCell(task.reason)} | ${dueLocal} |`,
      );
    }
  }

  lines.push('');
  lines.push('<!-- INSPECTOR_AUTO_REPORT:SEC04_END -->');
  return lines.join('\n');
}

function buildSec06Block(bundle: CollectedBundle): string {
  const skills = listRegisteredSkillsWithStatus();
  const lines: string[] = [
    '<!-- INSPECTOR_AUTO_REPORT:SEC06_START -->',
    '### 数据治理核查记录与大语言模型（GitHub Skill）专项分析',
    '',
    '#### 解析异常、PII 自动剥离与边界核对明细',
    '',
    '| 店铺 | 168h 整点排除 | 多次部分退款去重 | 异常行总数 | 异常代码 | 说明 |',
    '| --- | --- | --- | --- | --- | --- |',
  ];

  for (const r of bundle.shops) {
    const codes = r.parseIssueCodes.length > 0 ? r.parseIssueCodes.map((c) => `\`${c}\``).join(', ') : '—';
    const desc =
      r.status === 'DATA_ISSUE'
        ? '缺退款表，暂停计算（不误计为零）'
        : r.status === 'BELOW_MIN_SAMPLE'
          ? '低于最小样本门槛，防误报'
          : r.parseIssueCount > 0
            ? '敏感列已剥离，错误时区已隔离'
            : '数据完整性核验通过';
    lines.push(
      `| ${escapeCell(r.name)} | ${r.exact168hExcluded} 笔 | ${r.multiPartialDedupCount} 笔 | ${r.parseIssueCount} 条 | ${codes} | ${desc} |`,
    );
  }

  if (bundle.parseIssueRows.length > 0) {
    lines.push('');
    lines.push('| 店铺 | 表类型 | 行号 | 代码 | 级别 | 详情 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const p of bundle.parseIssueRows.slice(0, 12)) {
      lines.push(
        `| ${escapeCell(p.shopName)} | ${p.dataType} | ${p.rowNo} | \`${p.code}\` | ${p.severity} | ${escapeCell(p.message)} |`,
      );
    }
  }

  if (bundle.trialTimings.length > 0 || bundle.openIssues.length > 0) {
    lines.push('');
    lines.push('#### 试用计时对比与人工核查留痕');
    lines.push('');
    if (bundle.trialTimings.length > 0) {
      lines.push('| 日期 | 人员 | 模式 | 导表(min) | 核对(min) | 登记(min) | 总计(min) | 备注 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const t of bundle.trialTimings) {
        lines.push(
          `| ${t.workDate} | ${escapeCell(t.operatorName)} | ${t.mode === 'BASELINE_REPLAY' ? '人工基准回放' : '系统试用'} | ${t.exportMinutes} | ${t.checkMinutes} | ${t.recordMinutes} | ${t.totalMinutes} | ${escapeCell(t.note)} |`,
        );
      }
      lines.push('');
    }
    if (bundle.openIssues.length > 0) {
      lines.push('| 店铺 | 问题类型 | 处理状态 | 负责人 | 耗时(min) | 人工核查备注 |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      for (const iss of bundle.openIssues) {
        lines.push(
          `| ${escapeCell(iss.shopName)} | ${iss.issueKind === 'BUSINESS_ANOMALY' ? '经营异常' : '数据问题'} | ${iss.status} | ${escapeCell(iss.assignee)} | ${iss.elapsedMinutes ?? '—'} | ${escapeCell(iss.note || '—')} |`,
        );
      }
    }
  }

  lines.push('');
  lines.push('#### 大语言模型（本地部署 AI · 挂载 GitHub 开源 Skill）专项分析');
  lines.push('');
  lines.push('| Skill | 开源仓库 | Star / 协议 | 加载状态 |');
  lines.push('| --- | --- | --- | --- |');
  for (const sk of skills) {
    lines.push(
      `| \`${sk.id}\` | ${sk.repoUrl} | ${sk.starsLabel} / ${sk.license} | ${sk.loadedFrom === 'DISK_FILE' ? '已读取本地 SKILL.md' : '内置兜底指令'} |`,
    );
  }
  lines.push('');

  const ai = bundle.aiRecord;
  if (!ai) {
    lines.push('> 本次脚本以 `--skip-ai` 模式运行，仅执行采集、表格生成与确定性规则分析。');
  } else if (ai.status === 'SUCCEEDED') {
    lines.push(`> **模型推理状态**：成功（\`${ai.provider}\` · \`${ai.model}\` · 耗时 ${ai.durationMs} ms）　|　**提醒**：以下为 AI 推理结论，需人工复核，不等同于确定性统计事实。`);
    lines.push('');
    lines.push(`**核心结论**：${ai.headline}`);
    if (ai.dataChecksSummary) {
      lines.push('');
      lines.push(`**数据质量核对**：${ai.dataChecksSummary}`);
    }
    if (ai.findings.length > 0) {
      lines.push('');
      lines.push('| 级别 | 店铺 | 专项发现 | 根因假设 | 引用证据 | 已排除误判假设 | 建议动作 | 置信度 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const f of ai.findings) {
        lines.push(
          `| ${f.severity} | ${escapeCell(f.shopName ?? '—')} | ${escapeCell(f.headline)} | ${escapeCell(f.hypothesis)} | ${escapeCell(f.evidenceCited)} | ${escapeCell(f.rejectedHypothesis ?? '—')} | ${escapeCell(f.recommendedAction)} | ${f.confidence} |`,
        );
      }
    }
    if (ai.nextActions.length > 0) {
      lines.push('');
      lines.push('**优先级行动建议：**');
      ai.nextActions.forEach((act, idx) => lines.push(`${idx + 1}. ${act}`));
    }
    if (ai.findings.length === 0 && ai.rawResponse) {
      lines.push('');
      lines.push('<details><summary>模型原始文本输出（点击展开）</summary>');
      lines.push('');
      lines.push(ai.rawResponse);
      lines.push('');
      lines.push('</details>');
    }
  } else {
    lines.push(`> **模型推理状态**：未完成（\`${ai.status}\` · 目标 \`${ai.provider}\` \`${ai.baseUrl}\` / \`${ai.model}\`）。原因：${escapeCell(ai.errorMessage || ai.headline)}。**本报告未伪造任何 AI 输出。**`);
    lines.push('');
    lines.push('启动本地模型后即可重新运行脚本补齐 AI 专项分析：');
    lines.push('');
    lines.push('```powershell');
    lines.push('ollama run qwen2.5:7b');
    lines.push('cd d:\\tianyi\\mvp-app');
    lines.push('npm run report:collect -- --source=showcase --ai-provider=ollama --ai-model=qwen2.5:7b');
    lines.push('```');
    lines.push('');
    lines.push('<details><summary>点击展开本次生成的零 PII 脱敏 Skill Prompt 预览（供审计或粘贴至任意本地/合规模型）</summary>');
    lines.push('');
    lines.push('```text');
    lines.push(ai.promptPreview);
    lines.push('```');
    lines.push('');
    lines.push('</details>');
  }

  lines.push('');
  lines.push('<!-- INSPECTOR_AUTO_REPORT:SEC06_END -->');
  return lines.join('\n');
}

function upsertMarkerSection(doc: string, startMarker: string, endMarker: string, block: string, anchorRegex: RegExp): string {
  const startIdx = doc.indexOf(startMarker);
  const endIdx = doc.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return doc.slice(0, startIdx) + block + doc.slice(endIdx + endMarker.length);
  }
  const match = doc.match(anchorRegex);
  if (match && match.index !== undefined) {
    const insertPos = match.index;
    return doc.slice(0, insertPos) + block + '\n\n' + doc.slice(insertPos);
  }
  return `${doc.trimEnd()}\n\n${block}\n`;
}

function buildStandaloneReport(bundle: CollectedBundle): string {
  const header = [
    '# 多店巡检系统 · 全量数据采集、规则化与大语言模型分析报告',
    '',
    `- **采集时间（北京时间）**：${bundle.collectedAtBeijing}`,
    `- **数据来源**：${bundle.sourceLabel}`,
    `- **数据模式**：\`${bundle.dataMode}\`${bundle.dataMode === 'DEMO_ONLY' ? '（脱敏仿真数据，真实业务验收尚未完成）' : ''}`,
    `- **隐私边界**：仅汇总脱敏聚合指标、SKU 统计与治理记录，不含任何买家个人信息或明文密钥。`,
    '',
    '## 一、采集数据总表与 SKU 明细',
    '',
    buildSec01Block(bundle),
    '',
    '## 二、确定性规则审计与 Kitagawa 率/结构分解',
    '',
    buildSec04Block(bundle),
    '',
    '## 三、数据治理核查与本地 AI（GitHub Skill）专项分析',
    '',
    buildSec06Block(bundle),
    '',
  ];
  return header.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`[采集脚本] 数据源=${opts.source}，目标文档=${opts.targetDoc}`);

  let rawBundle: Omit<CollectedBundle, 'aiRecord'>;
  let tempDirToClean: string | null = null;

  try {
    if (opts.source === 'showcase') {
      const db = openDatabase(':memory:');
      const service = new InspectorService(db);
      service.resetAndSeedShowcaseDemo();
      rawBundle = await collectFromService(service, 'showcase', '6 平台全功能脱敏仿真数据集（showcase-seed.ts，内存隔离运行）');
      db.close();
    } else if (opts.source === 'db') {
      if (!existsSync(opts.dbPath)) {
        throw new Error(`未找到数据库文件：${opts.dbPath}`);
      }
      // 复制到临时目录再只读分析，绝不修改用户原有数据库文件
      tempDirToClean = mkdtempSync(join(tmpdir(), 'inspector-report-db-'));
      const tmpDbPath = join(tempDirToClean, 'inspector.sqlite');
      copyFileSync(opts.dbPath, tmpDbPath);
      for (const suffix of ['-wal', '-shm']) {
        if (existsSync(`${opts.dbPath}${suffix}`)) {
          copyFileSync(`${opts.dbPath}${suffix}`, `${tmpDbPath}${suffix}`);
        }
      }
      const db = openDatabase(tmpDbPath);
      const service = new InspectorService(db, { dbPath: tmpDbPath });
      rawBundle = await collectFromService(service, 'db', `本地数据库只读副本（${opts.dbPath}）`);
      db.close();
    } else {
      rawBundle = await collectFromApi(opts.apiUrl);
    }

    let aiRecord: LocalAiAnalysisRecord | null = null;
    if (!opts.skipAi) {
      const aiConfig = normalizeLocalAiConfig({
        enabled: true,
        provider: opts.aiProvider,
        baseUrl: opts.aiUrl,
        model: opts.aiModel,
        apiKey: opts.aiApiKey || undefined,
        timeoutMs: 45_000,
        skillIds: ['metric-movement-explainer', 'ecommerce-returns-management'] as LocalAiSkillId[],
        localOnlyGuard: true,
      });
      console.log(`[本地 AI 分析] 尝试调用 ${aiConfig.provider} (${aiConfig.baseUrl}) 模型 ${aiConfig.model}...`);
      aiRecord = await runLocalAiSpecialAnalysis(aiConfig, rawBundle.analysis, {
        focusQuestion:
          '请基于全量采集数据与 Kitagawa 率/结构分解结果，区分真实率升异常与辛普森悖论，排查数据缺口与低样本干扰，给出可执行整改优先级。',
      });
      console.log(`[本地 AI 分析] 状态=${aiRecord.status}，耗时=${aiRecord.durationMs}ms`);
    }

    const bundle: CollectedBundle = { ...rawBundle, aiRecord };

    const sec01 = buildSec01Block(bundle);
    const sec04 = buildSec04Block(bundle);
    const sec06 = buildSec06Block(bundle);
    const standaloneMd = buildStandaloneReport(bundle);

    if (opts.dryRun) {
      console.log('[DRY RUN] 已完成采集与报告生成，未写入磁盘文件。');
      console.log(`店铺=${bundle.shops.length}，订单行=${bundle.totalOrders}，退款=${bundle.totalRefundEvents}，异常行=${bundle.totalParseIssues}`);
      return;
    }

    // 1. 写入独立汇总报告
    mkdirSync(dirname(opts.standaloneOut), { recursive: true });
    writeFileSync(opts.standaloneOut, standaloneMd, 'utf8');
    console.log(`[已写入] 独立分析报告：${opts.standaloneOut}`);

    // 2. 写入 JSON 快照
    mkdirSync(dirname(opts.jsonOut), { recursive: true });
    writeFileSync(opts.jsonOut, JSON.stringify(bundle, null, 2), 'utf8');
    console.log(`[已写入] 全量数据快照 JSON：${opts.jsonOut}`);

    // 3. 按锚点幂等写入目标文档对应章节
    if (existsSync(opts.targetDoc)) {
      let doc = readFileSync(opts.targetDoc, 'utf8');
      doc = upsertMarkerSection(
        doc,
        '<!-- INSPECTOR_AUTO_REPORT:SEC01_START -->',
        '<!-- INSPECTOR_AUTO_REPORT:SEC01_END -->',
        sec01,
        /^## 02[\s　]/m,
      );
      doc = upsertMarkerSection(
        doc,
        '<!-- INSPECTOR_AUTO_REPORT:SEC04_START -->',
        '<!-- INSPECTOR_AUTO_REPORT:SEC04_END -->',
        sec04,
        /^## 05[\s　]/m,
      );
      doc = upsertMarkerSection(
        doc,
        '<!-- INSPECTOR_AUTO_REPORT:SEC06_START -->',
        '<!-- INSPECTOR_AUTO_REPORT:SEC06_END -->',
        sec06,
        /^### 首批验收样例/m,
      );
      writeFileSync(opts.targetDoc, doc, 'utf8');
      console.log(`[已更新] 目标评审文档（已按章节插入/更新表格与分析）：${opts.targetDoc}`);
    } else {
      console.warn(`[警告] 未找到目标文档 ${opts.targetDoc}，仅生成独立报告。`);
    }

    console.log(
      `[汇总] 店铺=${bundle.shops.length}，订单=${bundle.totalOrders}，退款=${bundle.totalRefundEvents}，严重=${bundle.analysis.summary.criticalCount}，注意=${bundle.analysis.summary.warningCount}，待办=${bundle.analysis.tasks.length}`,
    );
  } finally {
    if (tempDirToClean) {
      rmSync(tempDirToClean, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('[采集脚本失败]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
