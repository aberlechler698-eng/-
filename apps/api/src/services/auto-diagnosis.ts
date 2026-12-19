import { Shop } from '@inspector/core-engine';
import { InspectorRepository } from '../storage/repository.js';
import {
  AnalysisRuleConfig,
  AutoCollectAnalysis,
  AutoCollectShopResult,
  DEFAULT_ANALYSIS_RULE_CONFIG,
  DiagnosisInsight,
  DiagnosisTaskSuggestion,
  MixRateSegment,
  RuleEvaluationTrace,
  ShopMixRateDecomposition,
  SnapshotRecord,
} from '../types.js';

const HOUR_MS = 3600 * 1000;

const PENDING_SHIP_STATES = new Set([
  'WAIT_SELLER_SEND_GOODS',
  '待发货',
  '等待卖家发货',
  '未发货',
  '待出库',
  'TO_SHIP',
]);

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function formatPct(numer: number, denom: number): string {
  if (!denom) return '—';
  return `${round1((numer / denom) * 100)}%`;
}

function dueAfterHours(now: Date, hours: number): string {
  return new Date(now.getTime() + hours * HOUR_MS).toISOString();
}

export function normalizeAnalysisRuleConfig(raw?: Partial<AnalysisRuleConfig> | null): AnalysisRuleConfig {
  const num = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  const d = DEFAULT_ANALYSIS_RULE_CONFIG;
  const warnPp = num(raw?.refundDeltaWarnPp, d.refundDeltaWarnPp, 0.1, 100);
  const critPp = Math.max(warnPp, num(raw?.refundDeltaCriticalPp, d.refundDeltaCriticalPp, 0.1, 100));
  const skuWarn = num(raw?.skuConcentrationWarnPct, d.skuConcentrationWarnPct, 1, 100);
  const skuCrit = Math.max(skuWarn, num(raw?.skuConcentrationCriticalPct, d.skuConcentrationCriticalPct, 1, 100));
  const shipWarn = num(raw?.pendingShipWarnHours, d.pendingShipWarnHours, 1, 720);
  const shipCrit = Math.max(shipWarn, num(raw?.pendingShipCriticalHours, d.pendingShipCriticalHours, 1, 720));

  return {
    refundDeltaWarnPp: round2(warnPp),
    refundDeltaCriticalPp: round2(critPp),
    minSampleDenom: Math.round(num(raw?.minSampleDenom, d.minSampleDenom, 1, 100000)),
    skuConcentrationWarnPct: round1(skuWarn),
    skuConcentrationCriticalPct: round1(skuCrit),
    skuConcentrationMinCount: Math.round(num(raw?.skuConcentrationMinCount, d.skuConcentrationMinCount, 1, 1000)),
    pendingShipWarnHours: round1(shipWarn),
    pendingShipCriticalHours: round1(shipCrit),
    shopRefundShareWarnPct: round1(num(raw?.shopRefundShareWarnPct, d.shopRefundShareWarnPct, 1, 100)),
    mixShiftShareThresholdPct: round1(num(raw?.mixShiftShareThresholdPct, d.mixShiftShareThresholdPct, 50, 100)),
    authExpireWarnHours: round1(num(raw?.authExpireWarnHours, d.authExpireWarnHours, 1, 720)),
    volumeGapRatio: round1(num(raw?.volumeGapRatio, d.volumeGapRatio, 1.1, 100)),
  };
}

/**
 * Kitagawa（北川）率/结构双因素分解（源自 metric-movement-explainer SKILL.md）：
 * 数学恒等式：rateEffect + mixEffect === currRate - prevRate（无残差）
 * - rateEffect：各 SKU 自身退款率变化引起的总体变化（真实质量/履约波动）
 * - mixEffect：各 SKU 订单占比变化引起的总体变化（结构切换 / 辛普森悖论）
 */
export function computeShopMixRateDecomposition(
  shop: Shop,
  snap: SnapshotRecord,
  ruleConfig: AnalysisRuleConfig,
): ShopMixRateDecomposition | null {
  if (snap.status === 'DATA_ISSUE' || snap.prevDenom <= 0 || snap.currDenom <= 0) {
    return null;
  }
  const skus = snap.result.skuBreakdowns ?? [];
  if (skus.length === 0) return null;

  const prevTotal = skus.reduce((s, x) => s + x.prevPaidCount, 0) || snap.prevDenom;
  const currTotal = skus.reduce((s, x) => s + x.currPaidCount, 0) || snap.currDenom;
  if (prevTotal <= 0 || currTotal <= 0) return null;

  const segments: MixRateSegment[] = [];
  let sumRatePp = 0;
  let sumMixPp = 0;

  for (const sku of skus) {
    const w0 = sku.prevPaidCount / prevTotal;
    const w1 = sku.currPaidCount / currTotal;
    const rawR0 = sku.prevPaidCount > 0 ? sku.prevRefunded168hCount / sku.prevPaidCount : null;
    const rawR1 = sku.currPaidCount > 0 ? sku.currRefunded168hCount / sku.currPaidCount : null;
    // 若某期完全无该 SKU，将缺失期率对齐到存在期率，使全部增量归入结构效应（保证恒等式成立）
    const r0 = rawR0 ?? rawR1 ?? 0;
    const r1 = rawR1 ?? rawR0 ?? 0;

    const rateEffect = ((w0 + w1) / 2) * (r1 - r0) * 100;
    const mixEffect = (w1 - w0) * ((r0 + r1) / 2) * 100;
    sumRatePp += rateEffect;
    sumMixPp += mixEffect;

    segments.push({
      sku: sku.sku,
      productName: sku.productName,
      prevSharePct: round2(w0 * 100),
      currSharePct: round2(w1 * 100),
      prevRatePct: round2(r0 * 100),
      currRatePct: round2(r1 * 100),
      rateEffectPp: round2(rateEffect),
      mixEffectPp: round2(mixEffect),
      totalContributionPp: round2(rateEffect + mixEffect),
    });
  }

  segments.sort((a, b) => Math.abs(b.totalContributionPp) - Math.abs(a.totalContributionPp));

  const prevRatePct = (snap.prevNumer / snap.prevDenom) * 100;
  const currRatePct = (snap.currNumer / snap.currDenom) * 100;
  const totalDeltaPp = currRatePct - prevRatePct;

  let driver: ShopMixRateDecomposition['driver'] = 'STABLE';
  let rateShareOfDeltaPct: number | null = null;
  let mixShareOfDeltaPct: number | null = null;

  if (Math.min(snap.prevDenom, snap.currDenom) < ruleConfig.minSampleDenom) {
    driver = 'INSUFFICIENT';
  } else if (Math.abs(totalDeltaPp) < 0.5) {
    driver = 'STABLE';
  } else {
    const rateShare = (sumRatePp / totalDeltaPp) * 100;
    const mixShare = (sumMixPp / totalDeltaPp) * 100;
    rateShareOfDeltaPct = round1(rateShare);
    mixShareOfDeltaPct = round1(mixShare);
    const thr = ruleConfig.mixShiftShareThresholdPct;
    if (mixShare >= thr && rateShare < thr) {
      driver = 'MIX_DRIVEN';
    } else if (rateShare >= thr && mixShare < thr) {
      driver = 'RATE_DRIVEN';
    } else {
      driver = 'MIXED';
    }
  }

  const topSeg = segments[0];
  let summary = '';
  if (driver === 'INSUFFICIENT') {
    summary = `样本量不足（${snap.prevDenom}/${snap.currDenom} < ${ruleConfig.minSampleDenom}），不做率/结构归因。`;
  } else if (driver === 'STABLE') {
    summary = `总体波动 ${round2(totalDeltaPp)}pp（< 0.5pp），整体稳定。`;
  } else if (driver === 'MIX_DRIVEN') {
    summary = `总体变化 ${round2(totalDeltaPp)}pp 中，结构效应占 ${mixShareOfDeltaPct}%（${round2(sumMixPp)}pp），率效应仅 ${round2(sumRatePp)}pp；疑似辛普森悖论，主驱动为 ${topSeg?.sku ?? '主力 SKU'} 占比切换。`;
  } else if (driver === 'RATE_DRIVEN') {
    summary = `总体变化 ${round2(totalDeltaPp)}pp 中，率效应占 ${rateShareOfDeltaPct}%（${round2(sumRatePp)}pp），结构效应仅 ${round2(sumMixPp)}pp；属真实单品退款率恶化，主驱动为 ${topSeg?.sku ?? '核心 SKU'}。`;
  } else {
    summary = `总体变化 ${round2(totalDeltaPp)}pp 由率效应（${round2(sumRatePp)}pp）与结构效应（${round2(sumMixPp)}pp）共同推动。`;
  }

  return {
    shopId: shop.id,
    shopName: shop.name,
    platform: shop.platform,
    dataOrigin: snap.dataOrigin,
    prevRatePct: round2(prevRatePct),
    currRatePct: round2(currRatePct),
    totalDeltaPp: round2(totalDeltaPp),
    rateEffectPp: round2(sumRatePp),
    mixEffectPp: round2(sumMixPp),
    rateShareOfDeltaPct,
    mixShareOfDeltaPct,
    driver,
    summary,
    segments,
  };
}

export interface BuildDiagnosisInput {
  repo: InspectorRepository;
  shops: Shop[];
  shopResults: AutoCollectShopResult[];
  snapshotsByShop: Map<string, SnapshotRecord>;
  now: Date;
  ruleConfig?: Partial<AnalysisRuleConfig>;
}

/**
 * 本地确定性多维经营诊断引擎（支持可配置规则阈值 + Kitagawa Mix vs. Rate 分解）：
 * - 严禁把演示数据混称真实业务结论
 * - 严禁跨币种直接求和金额
 * - 对缺失的物流状态字段如实标记不可用，不捏造压单数
 */
export function buildAutoCollectDiagnosis(input: BuildDiagnosisInput): AutoCollectAnalysis {
  const { repo, shops, shopResults, snapshotsByShop, now } = input;
  const ruleConfig = normalizeAnalysisRuleConfig(input.ruleConfig);
  const insights: DiagnosisInsight[] = [];
  const mixRateDecompositions: ShopMixRateDecomposition[] = [];

  const realCount = shops.filter((s) => snapshotsByShop.get(s.id)?.dataOrigin === 'REAL').length;
  const demoCount = shops.filter((s) => snapshotsByShop.get(s.id)?.dataOrigin === 'DEMO').length;
  const dataMode: AutoCollectAnalysis['dataMode'] =
    realCount > 0 && demoCount > 0 ? 'MIXED' : realCount > 0 ? 'REAL_ONLY' : 'DEMO_ONLY';

  const credMap = new Map(repo.listShopApiCredentials().map((c) => [c.shopId, c]));

  let pendingShipTotal = 0;
  let pendingShipOverWarn = 0;
  let pendingShipOverCrit = 0;
  let shippingStatusAvailable = false;
  let oldestPendingShop: { shop: Shop; hours: number; count: number } | null = null;

  const currencyMap = new Map<string, { orderCount: number; amountSum: number; hasMissingAmount: boolean }>();
  const shopRefundCounts: Array<{ shop: Shop; count: number; totalOrders: number; dataOrigin: 'DEMO' | 'REAL' }> = [];
  const shopOrderCounts: Array<{ shop: Shop; orderCount: number; dataOrigin: 'DEMO' | 'REAL' }> = [];

  for (const shop of shops) {
    const snap = snapshotsByShop.get(shop.id);
    const origin = snap?.dataOrigin === 'REAL' ? 'REAL' : 'DEMO';
    const orders = repo.listOrderLinesByShop(shop.id);
    const refunds = repo.listRefundEventsByShop(shop.id);
    const parseIssues = repo.listParseIssuesByShop(shop.id, true);

    shopOrderCounts.push({ shop, orderCount: orders.length, dataOrigin: origin });
    shopRefundCounts.push({ shop, count: refunds.length, totalOrders: orders.length, dataOrigin: origin });

    // DEMO 演示数据以固定日期批次生成，按“最晚待发货付款时间 + 30h（上限不超过覆盖截止时间）”作为基准，
    // 防止跨日期或不同系统时钟的演示机出现 0 小时漏报或上千小时漂移；真实店铺（REAL）始终按当前时间实时计算。
    let pendingRefMs = now.getTime();
    if (origin === 'DEMO') {
      let latestPendingPaidMs = -Infinity;
      for (const o of orders) {
        if (!o.isPaid) continue;
        const ts = String(o.platformMeta?.tradeStatus ?? o.platformMeta?.tradeStatusLabel ?? '').trim();
        if (PENDING_SHIP_STATES.has(ts)) {
          const ms = Date.parse(o.paidAtUtc);
          if (Number.isFinite(ms) && ms > latestPendingPaidMs) {
            latestPendingPaidMs = ms;
          }
        }
      }
      if (Number.isFinite(latestPendingPaidMs)) {
        const cutoffMs = snap?.tCutoffUtc ? Date.parse(snap.tCutoffUtc) : NaN;
        const anchorMs = latestPendingPaidMs + 30 * HOUR_MS;
        pendingRefMs = Number.isFinite(cutoffMs) ? Math.min(cutoffMs, anchorMs) : anchorMs;
      }
    }

    // 按币种独立累计订单数与实付金额（绝不跨币种相加）
    for (const o of orders) {
      if (!o.isPaid) continue;
      const cur = o.currency || shop.defaultCurrency || 'CNY';
      const entry = currencyMap.get(cur) ?? { orderCount: 0, amountSum: 0, hasMissingAmount: false };
      entry.orderCount += 1;
      if (typeof o.amount === 'number' && Number.isFinite(o.amount)) {
        entry.amountSum += o.amount;
      } else {
        entry.hasMissingAmount = true;
      }
      currencyMap.set(cur, entry);

      // 维度：待发货压单检测（兼容 OAuth tradeStatus 与 CSV 导入的 tradeStatusLabel/paymentStatus）
      const tradeStatus = String(
        o.platformMeta?.tradeStatus ?? o.platformMeta?.tradeStatusLabel ?? '',
      ).trim();
      if (tradeStatus && tradeStatus !== 'paid' && tradeStatus !== 'refunded') {
        shippingStatusAvailable = true;
        if (PENDING_SHIP_STATES.has(tradeStatus)) {
          pendingShipTotal += 1;
          const paidMs = Date.parse(o.paidAtUtc);
          if (Number.isFinite(paidMs)) {
            const ageHours = Math.max(0, (pendingRefMs - paidMs) / HOUR_MS);
            if (ageHours >= ruleConfig.pendingShipWarnHours) pendingShipOverWarn += 1;
            if (ageHours >= ruleConfig.pendingShipCriticalHours) pendingShipOverCrit += 1;
            if (!oldestPendingShop || ageHours > oldestPendingShop.hours) {
              oldestPendingShop = { shop, hours: round1(ageHours), count: 0 };
            }
          }
        }
      }
    }

    // 计算 Kitagawa Mix vs. Rate 分解
    const decomp = snap ? computeShopMixRateDecomposition(shop, snap, ruleConfig) : null;
    if (decomp) {
      mixRateDecompositions.push(decomp);
    }

    // 维度 1：168h 早期退款异常（采用可配置阈值）
    const hasEnoughSample =
      snap &&
      snap.status !== 'DATA_ISSUE' &&
      snap.prevDenom >= ruleConfig.minSampleDenom &&
      snap.currDenom >= ruleConfig.minSampleDenom;
    const deltaVal = snap?.deltaPctPoints ?? null;
    // 严格按当前生效的规则配置判定，不再被旧快照状态短路绕过最小样本门槛
    const hitRefundRule = Boolean(
      hasEnoughSample && deltaVal !== null && deltaVal >= ruleConfig.refundDeltaWarnPp - 1e-9,
    );

    if (snap && hitRefundRule) {
      const topSku = snap.result.skuBreakdowns[0];
      const deltaText = deltaVal !== null ? `+${deltaVal}pp` : '上升';
      const isCrit = deltaVal !== null && deltaVal >= ruleConfig.refundDeltaCriticalPp;
      const sigNote = snap.result.statisticalCheck?.isSignificant95
        ? 'z 检验在 95% 置信度下显著'
        : '样本量尚小，需结合业务复核';
      const skuDetail = topSku
        ? `；头部异常 SKU 为 ${topSku.sku}（${topSku.currRefunded168hCount}/${topSku.currPaidCount}，占本批退款 ${round1(topSku.shareOfCurrRefunds * 100)}%）`
        : '';
      insights.push({
        id: `ins_refund168_${shop.id}`,
        dimension: 'REFUND_168H',
        level: decomp?.driver === 'MIX_DRIVEN' ? 'warning' : isCrit ? 'critical' : 'warning',
        title: `${shop.name} 168h 退款率升高（${deltaText}）`,
        detail: `本批 ${snap.currNumer}/${snap.currDenom}（${formatPct(snap.currNumer, snap.currDenom)}），对比上批 ${snap.prevNumer}/${snap.prevDenom}（${formatPct(snap.prevNumer, snap.prevDenom)}），${sigNote}${skuDetail}。`,
        metric: `${formatPct(snap.currNumer, snap.currDenom)} (${deltaText})`,
        action:
          decomp?.driver === 'MIX_DRIVEN'
            ? `先复核 ${shop.name} 推流与商品结构变化，勿盲目按质量故障下架 SKU`
            : topSku
              ? `优先排查 ${shop.name} 的 ${topSku.sku} 近 7 天发货批次、质检与售后原因`
              : `打开 ${shop.name} 证据下钻，逐单核查本批 168h 退款原因`,
        ruleId: 'R-REFUND-168H',
        thresholdLabel: `分母≥${ruleConfig.minSampleDenom}，涨幅≥${ruleConfig.refundDeltaWarnPp}pp（严重≥${ruleConfig.refundDeltaCriticalPp}pp）`,
        shopId: shop.id,
        shopName: shop.name,
        platform: shop.platform,
        sku: topSku?.sku,
        dataOrigin: origin,
      });

      // 维度 7：Mix vs. Rate 结构/率分解（源于 metric-movement-explainer Skill）
      if (decomp && (decomp.driver === 'MIX_DRIVEN' || decomp.driver === 'RATE_DRIVEN')) {
        const isMix = decomp.driver === 'MIX_DRIVEN';
        insights.push({
          id: `ins_mixrate_${shop.id}`,
          dimension: 'MIX_RATE_SHIFT',
          level: isMix ? 'warning' : 'critical',
          title: isMix
            ? `${shop.name} 疑似辛普森悖论：结构变化贡献 ${decomp.mixShareOfDeltaPct}%`
            : `${shop.name} 确认率升主导：单品自身退款率贡献 ${decomp.rateShareOfDeltaPct}%`,
          detail: `${decomp.summary}（率效应 ${decomp.rateEffectPp >= 0 ? '+' : ''}${decomp.rateEffectPp}pp + 结构效应 ${decomp.mixEffectPp >= 0 ? '+' : ''}${decomp.mixEffectPp}pp = ${decomp.totalDeltaPp >= 0 ? '+' : ''}${decomp.totalDeltaPp}pp）`,
          metric: isMix ? `结构占比 ${decomp.mixShareOfDeltaPct}%` : `率效应占比 ${decomp.rateShareOfDeltaPct}%`,
          action: isMix
            ? `核对直播/投放结构变化，按单品独立监控退款率并评估退货成本`
            : `锁定率效应最高的 ${decomp.segments[0]?.sku ?? '头部 SKU'}，抽检对应仓库批次与品控`,
          ruleId: 'R-MIX-RATE',
          thresholdLabel: `主导占比≥${ruleConfig.mixShiftShareThresholdPct}%（Kitagawa 精确分解）`,
          shopId: shop.id,
          shopName: shop.name,
          platform: shop.platform,
          sku: decomp.segments[0]?.sku,
          dataOrigin: origin,
        });
      }

      // 维度 6：单 SKU 退款集中度预警
      if (
        topSku &&
        topSku.currRefunded168hCount >= ruleConfig.skuConcentrationMinCount &&
        topSku.shareOfCurrRefunds * 100 >= ruleConfig.skuConcentrationWarnPct
      ) {
        const sharePct = Math.round(topSku.shareOfCurrRefunds * 100);
        insights.push({
          id: `ins_sku_conc_${shop.id}_${topSku.sku}`,
          dimension: 'SKU_CONCENTRATION',
          level: sharePct >= ruleConfig.skuConcentrationCriticalPct ? 'critical' : 'warning',
          title: `${shop.name} 单品 ${topSku.sku} 贡献了 ${sharePct}% 的 168h 退款`,
          detail: `${topSku.sku}（${topSku.productName}）占本批订单 ${Math.round(topSku.shareOfCurrOrders * 100)}%，却集中了 ${topSku.currRefunded168hCount} 笔退款（占总退款 ${sharePct}%）。高频原因：${topSku.topReasons[0]?.reason ?? '待进一步归类'}。`,
          metric: `退款占比 ${sharePct}%`,
          action: `立即复查 ${topSku.sku} 问题库存批次，核对商品详情描述、尺码表与实物差异`,
          ruleId: 'R-SKU-CONC',
          thresholdLabel: `单品≥${ruleConfig.skuConcentrationMinCount}单且占比≥${ruleConfig.skuConcentrationWarnPct}%（严重≥${ruleConfig.skuConcentrationCriticalPct}%）`,
          shopId: shop.id,
          shopName: shop.name,
          platform: shop.platform,
          sku: topSku.sku,
          dataOrigin: origin,
        });
      }
    }

    // 维度 2：数据完整性与解析异常
    const errParseCount = parseIssues.filter((p) => p.severity === 'error').length;
    if ((snap && snap.status === 'DATA_ISSUE') || errParseCount > 0) {
      const reasons: string[] = [];
      if (snap?.status === 'DATA_ISSUE') {
        reasons.push(snap.systemHint || '缺少对比所需报表');
      }
      if (errParseCount > 0) {
        reasons.push(`存在 ${errParseCount} 条未处理解析错误行`);
      }
      insights.push({
        id: `ins_data_${shop.id}`,
        dimension: 'DATA_QUALITY',
        level: 'warning',
        title: `${shop.name} 存在数据缺口，影响巡检结论`,
        detail: `${reasons.join('；')}。数据未补齐前，该店无法参与跨店同比排查。`,
        metric: errParseCount > 0 ? `${errParseCount} 条异常行` : '缺关键报表',
        action: `前往「报表导入」或 OAuth 同步中心补齐 ${shop.name} 缺失的订单/退款表并核对异常行`,
        ruleId: 'R-DATA-QUAL',
        thresholdLabel: '零缺表 & 零错误解析行',
        shopId: shop.id,
        shopName: shop.name,
        platform: shop.platform,
        dataOrigin: origin,
      });
    }

    // 维度 5：OAuth 凭据健康度检查
    const cred = credMap.get(shop.id);
    if (cred && cred.authStatus !== 'REVOKED' && cred.expiresAtUtc) {
      const remMs = Date.parse(cred.expiresAtUtc) - now.getTime();
      if (remMs <= 0) {
        insights.push({
          id: `ins_auth_exp_${shop.id}`,
          dimension: 'AUTH_HEALTH',
          level: 'warning',
          title: `${shop.name} 授权令牌已过期，无法自动拉单`,
          detail: `该店平台（${shop.platform}）访问令牌已于 ${cred.expiresAtUtc} 过期，本轮自动采集已跳过实连同步。`,
          metric: '令牌已过期',
          action: `前往「中国区平台 OAuth」刷新或重新授权 ${shop.name}`,
          ruleId: 'R-AUTH-HEALTH',
          thresholdLabel: `提前 ${ruleConfig.authExpireWarnHours}h 预警`,
          shopId: shop.id,
          shopName: shop.name,
          platform: shop.platform,
          dataOrigin: origin,
        });
      } else if (remMs <= ruleConfig.authExpireWarnHours * HOUR_MS) {
        const remHours = Math.max(1, Math.round(remMs / HOUR_MS));
        insights.push({
          id: `ins_auth_soon_${shop.id}`,
          dimension: 'AUTH_HEALTH',
          level: 'info',
          title: `${shop.name} 授权令牌将在 ${remHours} 小时内到期`,
          detail: `到期时间 ${cred.expiresAtUtc}。提前刷新可避免明日早 8 点定时采集被跳过。`,
          metric: `剩 ${remHours}h`,
          action: `在「中国区平台 OAuth」提前执行一次令牌刷新`,
          ruleId: 'R-AUTH-HEALTH',
          thresholdLabel: `提前 ${ruleConfig.authExpireWarnHours}h 预警`,
          shopId: shop.id,
          shopName: shop.name,
          platform: shop.platform,
          dataOrigin: origin,
        });
      }
    }
  }

  // 维度 3 汇总：待发货压单提醒
  if (shippingStatusAvailable && pendingShipTotal > 0) {
    insights.push({
      id: 'ins_pending_ship_all',
      dimension: 'PENDING_SHIP',
      level: pendingShipOverCrit > 0 ? 'critical' : pendingShipOverWarn > 0 ? 'warning' : 'info',
      title: `检测到 ${pendingShipTotal} 笔待发货订单（超 ${ruleConfig.pendingShipWarnHours}h ${pendingShipOverWarn} 笔）`,
      detail: oldestPendingShop
        ? `最久一笔待发货订单位于 ${oldestPendingShop.shop.name}，距付款已约 ${oldestPendingShop.hours} 小时，其中超 ${ruleConfig.pendingShipCriticalHours} 小时 ${pendingShipOverCrit} 笔。`
        : `待发货总数 ${pendingShipTotal} 笔，超 ${ruleConfig.pendingShipCriticalHours} 小时 ${pendingShipOverCrit} 笔。`,
      metric: `压单 ${pendingShipTotal}`,
      action: `按付款时间倒序优先催办超 ${ruleConfig.pendingShipWarnHours}h 订单，避免超时赔付与体验分下滑`,
      ruleId: 'R-PENDING-SHIP',
      thresholdLabel: `超 ${ruleConfig.pendingShipWarnHours}h 注意 / 超 ${ruleConfig.pendingShipCriticalHours}h 严重`,
      shopId: oldestPendingShop?.shop.id,
      shopName: oldestPendingShop?.shop.name,
      platform: oldestPendingShop?.shop.platform,
      dataOrigin: dataMode === 'REAL_ONLY' ? 'REAL' : dataMode === 'DEMO_ONLY' ? 'DEMO' : 'MIXED',
    });
  } else if (!shippingStatusAvailable) {
    insights.push({
      id: 'ins_pending_ship_unavailable',
      dimension: 'PENDING_SHIP',
      level: 'info',
      title: '当前数据未包含物流/发货状态字段，已跳过压单检测',
      detail: '现有已入库订单行未携带明确的待发货/交易状态字段。接入千牛/OAuth 实连同步或含“订单状态”列的报表后会自动启用压单预警。',
      metric: '待补字段',
      action: '实连 OAuth 同步或导入含订单状态列的报表以解锁发货超时巡检',
      ruleId: 'R-PENDING-SHIP',
      thresholdLabel: `超 ${ruleConfig.pendingShipWarnHours}h 注意 / 超 ${ruleConfig.pendingShipCriticalHours}h 严重`,
      dataOrigin: dataMode === 'REAL_ONLY' ? 'REAL' : dataMode === 'DEMO_ONLY' ? 'DEMO' : 'MIXED',
    });
  }

  // 维度 4：跨店退款集中度与单量分布
  const totalRefundEvents = shopRefundCounts.reduce((s, x) => s + x.count, 0);
  const topRefundShop = shopRefundCounts
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)[0];
  let refundConcentrationTopShop: AutoCollectAnalysis['summary']['refundConcentrationTopShop'] = null;
  if (topRefundShop && totalRefundEvents > 0) {
    const sharePct = Math.round((topRefundShop.count / totalRefundEvents) * 100);
    refundConcentrationTopShop = {
      shopId: topRefundShop.shop.id,
      shopName: topRefundShop.shop.name,
      count: topRefundShop.count,
      sharePct,
    };
    if (shops.length > 1 && sharePct >= ruleConfig.shopRefundShareWarnPct && topRefundShop.count >= 5) {
      insights.push({
        id: `ins_refund_conc_${topRefundShop.shop.id}`,
        dimension: 'SHOP_IMBALANCE',
        level: 'warning',
        title: `全部店铺退款中，${topRefundShop.shop.name} 占 ${sharePct}%`,
        detail: `跨店共 ${totalRefundEvents} 条退款记录，${topRefundShop.shop.name} 占 ${topRefundShop.count} 条（订单 ${topRefundShop.totalOrders} 笔）。注意：未补齐退款表的店铺不计入该分布。`,
        metric: `占总退款 ${sharePct}%`,
        action: `将 ${topRefundShop.shop.name} 列为今日优先复盘对象，对比正常店铺排查履约/货品差异`,
        ruleId: 'R-SHOP-SHARE',
        thresholdLabel: `跨店退款占比≥${ruleConfig.shopRefundShareWarnPct}%且≥5条`,
        shopId: topRefundShop.shop.id,
        shopName: topRefundShop.shop.name,
        platform: topRefundShop.shop.platform,
        dataOrigin: topRefundShop.dataOrigin,
      });
    }
  }

  // 跨店订单量失衡提示
  const activeOrders = shopOrderCounts.filter((x) => x.orderCount > 0).sort((a, b) => b.orderCount - a.orderCount);
  if (activeOrders.length >= 2) {
    const maxShop = activeOrders[0];
    const minShop = activeOrders[activeOrders.length - 1];
    if (maxShop.orderCount >= minShop.orderCount * ruleConfig.volumeGapRatio) {
      insights.push({
        id: 'ins_shop_volume_gap',
        dimension: 'SHOP_IMBALANCE',
        level: 'info',
        title: `店铺单量差距明显：${maxShop.shop.name} 为 ${minShop.shop.name} 的 ${round1(maxShop.orderCount / minShop.orderCount)} 倍`,
        detail: `${maxShop.shop.name} 订单 ${maxShop.orderCount} 笔，${minShop.shop.name} 订单 ${minShop.orderCount} 笔。若为主力平台结构差异属正常，否则需检查低量店铺流量与转化。`,
        metric: `${maxShop.orderCount} vs ${minShop.orderCount}`,
        action: `对比两店同款 SKU 转化率与客单价，评估是否需要补充活动或素材`,
        ruleId: 'R-VOL-GAP',
        thresholdLabel: `单量比值≥${ruleConfig.volumeGapRatio}x`,
        shopId: minShop.shop.id,
        shopName: minShop.shop.name,
        platform: minShop.shop.platform,
        dataOrigin: dataMode === 'REAL_ONLY' ? 'REAL' : dataMode === 'DEMO_ONLY' ? 'DEMO' : 'MIXED',
      });
    }
  }

  // 按严重级别排序（critical -> warning -> info）
  const levelRank = { critical: 0, warning: 1, info: 2 };
  insights.sort((a, b) => levelRank[a.level] - levelRank[b.level]);

  // 构造可审计的规则执行追踪表
  const countByRule = (ruleId: string) => insights.filter((i) => i.ruleId === ruleId).length;
  const ruleTraces: RuleEvaluationTrace[] = [
    {
      ruleId: 'R-REFUND-168H',
      ruleName: '168h 早期退款率异常升高',
      dimension: 'REFUND_168H',
      thresholdLabel: `分母≥${ruleConfig.minSampleDenom}，涨幅≥${ruleConfig.refundDeltaWarnPp}pp（严重≥${ruleConfig.refundDeltaCriticalPp}pp）`,
      hitCount: countByRule('R-REFUND-168H'),
      status: countByRule('R-REFUND-168H') > 0 ? 'HIT' : 'CLEAR',
      note: `覆盖 ${shops.length} 家店铺`,
    },
    {
      ruleId: 'R-MIX-RATE',
      ruleName: 'Kitagawa 结构/率双因素分解',
      dimension: 'MIX_RATE_SHIFT',
      thresholdLabel: `主导占比≥${ruleConfig.mixShiftShareThresholdPct}%`,
      hitCount: countByRule('R-MIX-RATE'),
      status: countByRule('R-MIX-RATE') > 0 ? 'HIT' : mixRateDecompositions.length > 0 ? 'CLEAR' : 'SKIPPED',
      note: `已完成 ${mixRateDecompositions.length} 家店铺分解`,
    },
    {
      ruleId: 'R-SKU-CONC',
      ruleName: '单 SKU 退款集中度预警',
      dimension: 'SKU_CONCENTRATION',
      thresholdLabel: `≥${ruleConfig.skuConcentrationMinCount}单且占比≥${ruleConfig.skuConcentrationWarnPct}%`,
      hitCount: countByRule('R-SKU-CONC'),
      status: countByRule('R-SKU-CONC') > 0 ? 'HIT' : 'CLEAR',
      note: '防止头部爆款异常被整店均值稀释',
    },
    {
      ruleId: 'R-PENDING-SHIP',
      ruleName: '待发货压单超时预警',
      dimension: 'PENDING_SHIP',
      thresholdLabel: `超${ruleConfig.pendingShipWarnHours}h注意 / 超${ruleConfig.pendingShipCriticalHours}h严重`,
      hitCount: shippingStatusAvailable && pendingShipTotal > 0 ? 1 : 0,
      status: !shippingStatusAvailable ? 'SKIPPED' : pendingShipTotal > 0 ? 'HIT' : 'CLEAR',
      note: shippingStatusAvailable ? `待发货 ${pendingShipTotal} 笔` : '缺少明确交易状态字段',
    },
    {
      ruleId: 'R-DATA-QUAL',
      ruleName: '数据完整性与解析异常闸门',
      dimension: 'DATA_QUALITY',
      thresholdLabel: '零缺表 & 零错误解析行',
      hitCount: countByRule('R-DATA-QUAL'),
      status: countByRule('R-DATA-QUAL') > 0 ? 'HIT' : 'CLEAR',
      note: '缺失报表绝不误计为零退款率',
    },
    {
      ruleId: 'R-AUTH-HEALTH',
      ruleName: 'OAuth 令牌健康度巡检',
      dimension: 'AUTH_HEALTH',
      thresholdLabel: `提前 ${ruleConfig.authExpireWarnHours}h 预警`,
      hitCount: countByRule('R-AUTH-HEALTH'),
      status: countByRule('R-AUTH-HEALTH') > 0 ? 'HIT' : 'CLEAR',
      note: '防止次日早 8 点定时采集失效',
    },
    {
      ruleId: 'R-SHOP-SHARE',
      ruleName: '跨店退款集中度分布',
      dimension: 'SHOP_IMBALANCE',
      thresholdLabel: `占比≥${ruleConfig.shopRefundShareWarnPct}%且≥5条`,
      hitCount: countByRule('R-SHOP-SHARE'),
      status: countByRule('R-SHOP-SHARE') > 0 ? 'HIT' : 'CLEAR',
      note: `总退款事件 ${totalRefundEvents} 条`,
    },
  ];

  // 自动派生带岗位归属与截止时间的行动任务（跳过纯粹“字段未提供”提示类 info）
  const tasks: DiagnosisTaskSuggestion[] = insights
    .filter((ins) => ins.id !== 'ins_pending_ship_unavailable' && ins.dimension !== 'SHOP_IMBALANCE')
    .map((ins) => {
      const ownerRole: DiagnosisTaskSuggestion['ownerRole'] =
        ins.dimension === 'REFUND_168H'
          ? '客服'
          : ins.dimension === 'PENDING_SHIP'
            ? '仓储'
            : ins.dimension === 'DATA_QUALITY' || ins.dimension === 'AUTH_HEALTH'
              ? '数据'
              : '运营';
      const priority: DiagnosisTaskSuggestion['priority'] =
        ins.level === 'critical' ? 'P0' : ins.level === 'warning' ? 'P1' : 'P2';
      const hours = priority === 'P0' ? 4 : priority === 'P1' ? 12 : 48;
      return {
        id: `task_${ins.id}`,
        insightId: ins.id,
        title: ins.action,
        ownerRole,
        priority,
        dueAtUtc: dueAfterHours(now, hours),
        reason: ins.title,
        shopId: ins.shopId,
        shopName: ins.shopName,
        platform: ins.platform,
      };
    });

  const currencyTotals = [...currencyMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, v]) => ({
      currency,
      orderCount: v.orderCount,
      paidAmount: v.hasMissingAmount ? null : Math.round(v.amountSum * 100) / 100,
    }));

  const liveSyncedShops = shopResults.filter((r) => r.collectStatus === 'SYNCED_LIVE').length;
  const localAnalyzedShops = shopResults.length - liveSyncedShops;

  return {
    generatedAtUtc: now.toISOString(),
    dataMode,
    summary: {
      totalShops: shops.length,
      liveSyncedShops,
      localAnalyzedShops,
      criticalCount: insights.filter((i) => i.level === 'critical').length,
      warningCount: insights.filter((i) => i.level === 'warning').length,
      infoCount: insights.filter((i) => i.level === 'info').length,
      pendingShipTotal,
      pendingShipOver24h: pendingShipOverWarn,
      pendingShipOver36h: pendingShipOverCrit,
      shippingStatusAvailable,
      refundConcentrationTopShop,
      currencyTotals,
    },
    ruleConfig,
    ruleTraces,
    mixRateDecompositions,
    insights,
    tasks,
  };
}
