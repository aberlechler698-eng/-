import { DateTime } from 'luxon';
import {
  buildSubOrderCompositeKey,
  CurrencyBreakdown,
  DataIssueDetail,
  DataOrigin,
  DEFAULT_RULE_CONFIG,
  ImportBatch,
  maskSubOrderId,
  OrderLine,
  ParseIssue,
  RefundEvent,
  RuleConfig,
  Shop,
  ShopInspectionResult,
  SkuBreakdown,
  StatisticalCheck,
  SubOrderEvidence,
} from './types.js';
import { formatRangeLabel, formatUtcInSiteTimezone } from './timezone.js';

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * 标准正态分布误差函数近似，用于计算两比例差值的双尾 p 值（供运营判断小样本噪声）
 */
function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    t *
    (0.254829592 +
      t *
        (-0.284496736 +
          t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erfc = poly * Math.exp(-x * x);
  const cdfPos = 1 - 0.5 * erfc;
  return z >= 0 ? cdfPos : 1 - cdfPos;
}

function computeStatisticalCheck(
  prevNumer: number,
  prevDenom: number,
  currNumer: number,
  currDenom: number,
): StatisticalCheck {
  if (prevDenom <= 0 || currDenom <= 0) {
    return {
      standardErrorPctPoints: null,
      zScore: null,
      pValueApprox: null,
      isSignificant95: null,
      note: '分母为零，无法计算统计参考。',
    };
  }
  const p1 = prevNumer / prevDenom;
  const p2 = currNumer / currDenom;
  const se = Math.sqrt((p1 * (1 - p1)) / prevDenom + (p2 * (1 - p2)) / currDenom);
  if (se === 0) {
    return {
      standardErrorPctPoints: 0,
      zScore: null,
      pValueApprox: null,
      isSignificant95: null,
      note: '两批退款率方差为零，请直接查看原始笔数。',
    };
  }
  const z = (p2 - p1) / se;
  const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))));
  const sePp = Number((se * 100).toFixed(2));
  const isSig = pValue < 0.05;
  return {
    standardErrorPctPoints: sePp,
    zScore: Number(z.toFixed(2)),
    pValueApprox: Number(pValue.toFixed(4)),
    isSignificant95: isSig,
    note: isSig
      ? `两批差值标准误约 ${sePp} 个百分点（z=${z.toFixed(2)}，p≈${pValue.toFixed(4)}），差异在 95% 置信度下显著。`
      : `两批差值标准误约 ${sePp} 个百分点（z=${z.toFixed(2)}，p≈${pValue.toFixed(4)}），波动可能受样本量影响，请结合明细谨慎核查。`,
  };
}

export interface EvaluateShopInput {
  shop: Shop;
  batches: ImportBatch[];
  orders: OrderLine[];
  refunds: RefundEvent[];
  parseIssues: ParseIssue[];
  ruleConfig?: Partial<RuleConfig>;
}

/**
 * 第一条核心巡检规则：支付后 168 小时内成功退款的子订单占比
 * 严格遵循《跨境电商多店巡检系统 MVP v0.1》第 04 节口径：
 * - T 为同店订单表和退款表均已完整覆盖的最晚共同截止时刻
 * - 区间采用左闭右开 [start, end)，按 24 小时/天折算：
 *   - 上批：[T-21d, T-14d)
 *   - 本批：[T-14d, T-7d)
 *   - 最近 7 天 [T-7d, T) 处于观察期，不纳入比较
 * - 分母：该批已支付子订单去重数（已退款订单必须留在分母内）
 * - 分子：从支付时刻起严格未满 168 小时（delta < 168h，恰好 168h 整不计入）发生至少一次成功退款的子订单数（同一子订单多次部分退款只计 1 次）
 * - 多币种分开列示，不折汇、不跨币种求和
 * - 缺表、覆盖不足或存在无法归属退款时归入数据问题，绝不误判为 0 退款
 */
export function evaluateShopRefund168h(input: EvaluateShopInput): ShopInspectionResult {
  const config: RuleConfig = { ...DEFAULT_RULE_CONFIG, ...(input.ruleConfig ?? {}) };
  const { shop, batches, orders, refunds, parseIssues } = input;

  const shopBatches = batches.filter((b) => b.shopId === shop.id);
  const orderBatches = shopBatches.filter((b) => b.dataType === 'orders');
  const refundBatches = shopBatches.filter((b) => b.dataType === 'refunds');
  const shopParseIssues = parseIssues.filter((i) => i.shopId === shop.id);

  // 只要包含任意非 DEMO 批次，标记为 REAL，否则 DEMO（但真实验收需在业务层单独核验）
  const hasRealBatch = shopBatches.some((b) => b.dataOrigin === 'REAL');
  const dataOrigin: DataOrigin = hasRealBatch ? 'REAL' : 'DEMO';

  const sourceBatchIds = shopBatches.map((b) => b.id);
  const dataIssues: DataIssueDetail[] = [];

  if (orderBatches.length === 0) {
    dataIssues.push({ code: 'MISSING_ORDER_BATCH', message: '订单表缺失，无法计算分母' });
  }
  if (refundBatches.length === 0) {
    dataIssues.push({ code: 'MISSING_REFUND_BATCH', message: '退款表缺失，无法比较（不计为零退款）' });
  }

  const unverifiedBatches = shopBatches.filter((b) => !b.isCoverageVerified);
  if (unverifiedBatches.length > 0) {
    dataIssues.push({
      code: 'COVERAGE_UNVERIFIED',
      message: `存在 ${unverifiedBatches.length} 个批次尚未确认数据覆盖完整，暂停告警`,
    });
  }

  const blockingParseErrors = shopParseIssues.filter((i) => i.severity === 'error');
  if (blockingParseErrors.length > 0) {
    const tzErrors = blockingParseErrors.filter((i) => i.code === 'UNKNOWN_TIMEZONE').length;
    dataIssues.push({
      code: 'PARSE_ERRORS_PRESENT',
      message:
        tzErrors > 0
          ? `存在 ${blockingParseErrors.length} 条待核对异常行（其中 ${tzErrors} 条时区无法解析）`
          : `存在 ${blockingParseErrors.length} 条待核对异常行`,
    });
  }

  // 若缺订单表或退款表，直接返回数据问题快照
  if (orderBatches.length === 0 || refundBatches.length === 0) {
    const hint =
      orderBatches.length === 0 && refundBatches.length === 0
        ? '订单表与退款表均缺失'
        : refundBatches.length === 0
          ? '退款表缺失，无法比较'
          : '订单表缺失，无法比较';
    return {
      shopId: shop.id,
      ruleVersion: config.ruleVersion,
      dataOrigin,
      status: 'DATA_ISSUE',
      isTriggered: false,
      systemHint: hint,
      nextAction: '联系数据负责人补表后重算',
      tCutoffUtc: null,
      prevRangeUtc: null,
      currRangeUtc: null,
      observingRangeUtc: null,
      prevRangeLocalLabel: null,
      currRangeLocalLabel: null,
      observingRangeLocalLabel: null,
      prevDenom: 0,
      prevNumer: 0,
      prevRate: null,
      currDenom: 0,
      currNumer: 0,
      currRate: null,
      observingOrderCount: 0,
      deltaPctPoints: null,
      statisticalCheck: computeStatisticalCheck(0, 0, 0, 0),
      dataIssues,
      parseIssueCount: shopParseIssues.length,
      shippingOnlyRefundCount: 0,
      unattributableRefundCount: 0,
      sourceBatchIds,
      currencyBreakdowns: [],
      skuBreakdowns: [],
      evidences: [],
    };
  }

  // 计算订单表与退款表的共同完整覆盖区间
  const orderStartMs = Math.min(...orderBatches.map((b) => Date.parse(b.coverageStartUtc)));
  const orderEndMs = Math.max(...orderBatches.map((b) => Date.parse(b.coverageEndUtc)));
  const refundStartMs = Math.min(...refundBatches.map((b) => Date.parse(b.coverageStartUtc)));
  const refundEndMs = Math.max(...refundBatches.map((b) => Date.parse(b.coverageEndUtc)));

  const commonStartMs = Math.max(orderStartMs, refundStartMs);
  const tCutoffMs = Math.min(orderEndMs, refundEndMs);

  const windowMs = config.windowHours * HOUR_MS;
  const batchMs = config.batchDays * DAY_MS;

  // T-7d（观察期起点）、T-14d（本批起点）、T-21d（上批起点）
  const observingStartMs = tCutoffMs - windowMs;
  const currStartMs = observingStartMs - batchMs;
  const prevStartMs = currStartMs - batchMs;

  const tCutoffUtc = DateTime.fromMillis(tCutoffMs, { zone: 'UTC' }).toISO()!;
  const prevRangeUtc = {
    start: DateTime.fromMillis(prevStartMs, { zone: 'UTC' }).toISO()!,
    end: DateTime.fromMillis(currStartMs, { zone: 'UTC' }).toISO()!,
  };
  const currRangeUtc = {
    start: DateTime.fromMillis(currStartMs, { zone: 'UTC' }).toISO()!,
    end: DateTime.fromMillis(observingStartMs, { zone: 'UTC' }).toISO()!,
  };
  const observingRangeUtc = {
    start: DateTime.fromMillis(observingStartMs, { zone: 'UTC' }).toISO()!,
    end: tCutoffUtc,
  };

  const prevRangeLocalLabel = formatRangeLabel(prevRangeUtc.start, prevRangeUtc.end, shop.reportTimezone);
  const currRangeLocalLabel = formatRangeLabel(currRangeUtc.start, currRangeUtc.end, shop.reportTimezone);
  const observingRangeLocalLabel = formatRangeLabel(
    observingRangeUtc.start,
    observingRangeUtc.end,
    shop.reportTimezone,
  );

  if (commonStartMs > prevStartMs) {
    const coveredDays = Math.max(0, (tCutoffMs - commonStartMs) / DAY_MS);
    dataIssues.push({
      code: 'INSUFFICIENT_COVERAGE_RANGE',
      message: `订单与退款共同覆盖仅 ${coveredDays.toFixed(1)} 天，不足所需的 ${config.batchDays * 2 + config.windowHours / 24} 天`,
    });
  }

  // 按复合键对本店已支付子订单去重（后导入的补传批次覆盖同键记录，但不增加分母）
  const batchOrderMap = new Map<string, number>();
  shopBatches
    .slice()
    .sort((a, b) => Date.parse(a.importedAt) - Date.parse(b.importedAt))
    .forEach((b, idx) => batchOrderMap.set(b.id, idx));

  const dedupOrders = new Map<string, OrderLine>();
  for (const row of orders) {
    if (row.shopId !== shop.id) continue;
    const key = buildSubOrderCompositeKey(row.platform, row.shopId, row.site, row.subOrderId);
    const existing = dedupOrders.get(key);
    if (!existing) {
      dedupOrders.set(key, row);
    } else {
      const prevRank = batchOrderMap.get(existing.batchId) ?? 0;
      const curRank = batchOrderMap.get(row.batchId) ?? 0;
      if (curRank >= prevRank) {
        dedupOrders.set(key, row);
      }
    }
  }

  // 聚合本店退款事件（按复合键分组），并识别仅退运费与无法归属的成功退款
  const refundsByKey = new Map<string, RefundEvent[]>();
  let shippingOnlyRefundCount = 0;
  let unattributableRefundCount = 0;

  for (const ref of refunds) {
    if (ref.shopId !== shop.id) continue;
    if (ref.isShippingOnly || ref.refundOutcome === 'SHIPPING_ONLY') {
      shippingOnlyRefundCount += 1;
      continue;
    }
    if (!ref.subOrderId || ref.subOrderId.trim() === '') {
      if (ref.refundOutcome === 'SUCCEEDED') {
        unattributableRefundCount += 1;
      }
      continue;
    }
    const key = buildSubOrderCompositeKey(ref.platform, ref.shopId, ref.site, ref.subOrderId);
    // 如果是一条在共同覆盖期内的成功退款，却找不到对应子订单，记为无法归属退款（防止漏算分母/分子）
    if (!dedupOrders.has(key)) {
      const refMs = ref.refundSuccessAtUtc ? Date.parse(ref.refundSuccessAtUtc) : NaN;
      if (
        ref.refundOutcome === 'SUCCEEDED' &&
        Number.isFinite(refMs) &&
        refMs >= prevStartMs &&
        refMs < tCutoffMs
      ) {
        unattributableRefundCount += 1;
      }
      continue;
    }
    const list = refundsByKey.get(key) ?? [];
    list.push(ref);
    refundsByKey.set(key, list);
  }

  if (unattributableRefundCount > config.maxUnattributableRefunds) {
    dataIssues.push({
      code: 'UNATTRIBUTABLE_REFUNDS',
      message: `存在 ${unattributableRefundCount} 笔无法归属到已支付子订单行的成功退款，暂停比较以避免低估`,
    });
  }

  // 遍历去重后的已支付子订单，按 [start, end) 归入上批 / 本批 / 观察期
  let prevDenom = 0;
  let prevNumer = 0;
  let currDenom = 0;
  let currNumer = 0;
  let observingOrderCount = 0;

  const evidences: SubOrderEvidence[] = [];
  const currencyMap = new Map<
    string,
    {
      prevOrderCount: number;
      prevOrderAmount: number;
      prevRefundAmount: number;
      currOrderCount: number;
      currRefunded168hCount: number;
      currOrderAmount: number;
      currRefundAmount: number;
      hasReliableAmount: boolean;
    }
  >();

  const skuMap = new Map<
    string,
    {
      sku: string;
      productName: string;
      prevPaidCount: number;
      prevRefunded168hCount: number;
      currPaidCount: number;
      currRefunded168hCount: number;
      currencies: Set<string>;
      reasonCounts: Map<string, number>;
    }
  >();

  const ensureCurrency = (curr: string) => {
    const code = (curr || shop.defaultCurrency || 'UNKNOWN').toUpperCase();
    let rec = currencyMap.get(code);
    if (!rec) {
      rec = {
        prevOrderCount: 0,
        prevOrderAmount: 0,
        prevRefundAmount: 0,
        currOrderCount: 0,
        currRefunded168hCount: 0,
        currOrderAmount: 0,
        currRefundAmount: 0,
        hasReliableAmount: true,
      };
      currencyMap.set(code, rec);
    }
    return { code, rec };
  };

  for (const [key, order] of dedupOrders.entries()) {
    if (!order.isPaid) continue;

    const paidMs = Date.parse(order.paidAtUtc);
    if (!Number.isFinite(paidMs)) continue;

    let period: 'prev' | 'curr' | 'observing' | null = null;
    if (paidMs >= prevStartMs && paidMs < currStartMs) {
      period = 'prev';
    } else if (paidMs >= currStartMs && paidMs < observingStartMs) {
      period = 'curr';
    } else if (paidMs >= observingStartMs && paidMs < tCutoffMs) {
      period = 'observing';
    } else {
      continue;
    }

    if (period === 'observing') {
      observingOrderCount += 1;
      continue;
    }

    const matchedRefunds = refundsByKey.get(key) ?? [];
    const successWithinWindow: Array<{ ref: RefundEvent; ms: number; deltaMs: number }> = [];
    let hasExact168hExclusion = false;

    for (const ref of matchedRefunds) {
      if (ref.refundOutcome !== 'SUCCEEDED' || !ref.refundSuccessAtUtc) continue;
      const refMs = Date.parse(ref.refundSuccessAtUtc);
      if (!Number.isFinite(refMs)) continue;
      const deltaMs = refMs - paidMs;
      if (deltaMs === windowMs) {
        hasExact168hExclusion = true;
      }
      // 严格未满 168 小时：0 <= deltaMs < 168h（恰好第 168 小时整不计入）
      if (deltaMs >= 0 && deltaMs < windowMs) {
        successWithinWindow.push({ ref, ms: refMs, deltaMs });
      }
    }

    successWithinWindow.sort((a, b) => a.ms - b.ms);
    // 同一子订单多次成功退款只占 1 个分子名额
    const isRefunded168h = successWithinWindow.length > 0;
    const firstHit = successWithinWindow[0] ?? null;

    // 同一子订单内按 refundId 去重统计退款金额（避免同一笔退款文件重复统计）
    const dedupSuccessRefunds = new Map<string, RefundEvent>();
    for (const hit of successWithinWindow) {
      const rKey = hit.ref.refundId || `${hit.ref.batchId}:${hit.ref.sourceRowNo}`;
      if (!dedupSuccessRefunds.has(rKey)) {
        dedupSuccessRefunds.set(rKey, hit.ref);
      }
    }

    const { code: currCode, rec: currRec } = ensureCurrency(order.currency);
    if (order.amount === null) {
      currRec.hasReliableAmount = false;
    }

    const skuKey = order.sku && order.sku.trim() !== '' ? order.sku.trim() : '(未填SKU)';
    let skuRec = skuMap.get(skuKey);
    if (!skuRec) {
      skuRec = {
        sku: skuKey,
        productName: order.productName || skuKey,
        prevPaidCount: 0,
        prevRefunded168hCount: 0,
        currPaidCount: 0,
        currRefunded168hCount: 0,
        currencies: new Set<string>(),
        reasonCounts: new Map<string, number>(),
      };
      skuMap.set(skuKey, skuRec);
    }
    skuRec.currencies.add(currCode);

    let subOrderRefundAmountSum = 0;
    let refundAmountReliable = true;
    for (const r of dedupSuccessRefunds.values()) {
      if (r.refundAmount === null || !r.refundId) {
        refundAmountReliable = false;
      } else {
        subOrderRefundAmountSum += r.refundAmount;
      }
    }
    if (dedupSuccessRefunds.size > 0 && !refundAmountReliable) {
      currRec.hasReliableAmount = false;
    }

    if (period === 'prev') {
      prevDenom += 1;
      currRec.prevOrderCount += 1;
      if (order.amount !== null) currRec.prevOrderAmount += order.amount;
      skuRec.prevPaidCount += 1;
      if (isRefunded168h) {
        prevNumer += 1;
        skuRec.prevRefunded168hCount += 1;
        currRec.prevRefundAmount += subOrderRefundAmountSum;
      }
    } else {
      currDenom += 1;
      currRec.currOrderCount += 1;
      if (order.amount !== null) currRec.currOrderAmount += order.amount;
      skuRec.currPaidCount += 1;
      if (isRefunded168h) {
        currNumer += 1;
        currRec.currRefunded168hCount += 1;
        skuRec.currRefunded168hCount += 1;
        currRec.currRefundAmount += subOrderRefundAmountSum;
        for (const r of dedupSuccessRefunds.values()) {
          const reason = r.refundReason?.trim() || '未填写退款原因';
          skuRec.reasonCounts.set(reason, (skuRec.reasonCounts.get(reason) ?? 0) + 1);
        }
      }
    }

    evidences.push({
      compositeKey: key,
      subOrderIdMasked: maskSubOrderId(order.subOrderId),
      subOrderIdRef: order.subOrderId,
      orderIdRef: order.orderId,
      sku: skuKey,
      productName: order.productName || skuKey,
      batchPeriod: period,
      paidAtUtc: order.paidAtUtc,
      paidAtLocal: formatUtcInSiteTimezone(order.paidAtUtc, shop.reportTimezone),
      amount: order.amount,
      currency: currCode,
      isRefunded168h,
      firstSuccessRefundAtUtc: firstHit?.ref.refundSuccessAtUtc ?? null,
      firstSuccessRefundAtLocal: firstHit?.ref.refundSuccessAtUtc
        ? formatUtcInSiteTimezone(firstHit.ref.refundSuccessAtUtc, shop.reportTimezone)
        : null,
      hoursToFirstSuccessRefund: firstHit ? Number((firstHit.deltaMs / HOUR_MS).toFixed(2)) : null,
      successRefundEventCount: dedupSuccessRefunds.size,
      hasExact168hExclusion,
      refundReasons: Array.from(
        new Set(
          Array.from(dedupSuccessRefunds.values())
            .map((r) => r.refundReason?.trim())
            .filter((x): x is string => Boolean(x)),
        ),
      ),
      orderBatchId: order.batchId,
      orderRowNo: order.sourceRowNo,
      refundBatchIds: Array.from(new Set(Array.from(dedupSuccessRefunds.values()).map((r) => r.batchId))),
      refundRowNos: Array.from(dedupSuccessRefunds.values()).map((r) => r.sourceRowNo),
    });
  }

  // 构建多币种分列结果（绝不跨币种汇总）
  const currencyBreakdowns: CurrencyBreakdown[] = Array.from(currencyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, rec]) => ({
      currency,
      prevOrderCount: rec.prevOrderCount,
      prevOrderAmount: rec.hasReliableAmount ? Number(rec.prevOrderAmount.toFixed(2)) : null,
      prevRefundAmount: rec.hasReliableAmount ? Number(rec.prevRefundAmount.toFixed(2)) : null,
      currOrderCount: rec.currOrderCount,
      currRefunded168hCount: rec.currRefunded168hCount,
      currOrderAmount: rec.hasReliableAmount ? Number(rec.currOrderAmount.toFixed(2)) : null,
      currRefundAmount: rec.hasReliableAmount ? Number(rec.currRefundAmount.toFixed(2)) : null,
      hasReliableAmount: rec.hasReliableAmount,
    }));

  // 构建分店 SKU 归因明细（按本批退款笔数降序，再按本批退款率降序）
  const skuBreakdowns: SkuBreakdown[] = Array.from(skuMap.values())
    .map((s) => {
      const pRate = s.prevPaidCount > 0 ? s.prevRefunded168hCount / s.prevPaidCount : null;
      const cRate = s.currPaidCount > 0 ? s.currRefunded168hCount / s.currPaidCount : null;
      const delta = pRate !== null && cRate !== null ? Number(((cRate - pRate) * 100).toFixed(2)) : null;
      const topReasons = Array.from(s.reasonCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([reason, count]) => ({ reason, count }));
      return {
        sku: s.sku,
        productName: s.productName,
        prevPaidCount: s.prevPaidCount,
        prevRefunded168hCount: s.prevRefunded168hCount,
        prevRate: pRate !== null ? Number(pRate.toFixed(4)) : null,
        currPaidCount: s.currPaidCount,
        currRefunded168hCount: s.currRefunded168hCount,
        currRate: cRate !== null ? Number(cRate.toFixed(4)) : null,
        deltaPctPoints: delta,
        shareOfCurrRefunds: currNumer > 0 ? Number((s.currRefunded168hCount / currNumer).toFixed(4)) : 0,
        shareOfCurrOrders: currDenom > 0 ? Number((s.currPaidCount / currDenom).toFixed(4)) : 0,
        currencies: Array.from(s.currencies).sort(),
        topReasons,
      };
    })
    .sort((a, b) => {
      if (b.currRefunded168hCount !== a.currRefunded168hCount) {
        return b.currRefunded168hCount - a.currRefunded168hCount;
      }
      return (b.currRate ?? 0) - (a.currRate ?? 0);
    });

  // 判断是否存在阻塞比较的数据问题
  const hasBlockingDataIssue = dataIssues.some(
    (d) =>
      d.code === 'COVERAGE_UNVERIFIED' ||
      d.code === 'INSUFFICIENT_COVERAGE_RANGE' ||
      d.code === 'UNATTRIBUTABLE_REFUNDS',
  );

  if (prevDenom === 0 || currDenom === 0) {
    dataIssues.push({
      code: 'ZERO_DENOMINATOR',
      message: `分母为零（上批 ${prevDenom} 笔，本批 ${currDenom} 笔），无法计算退款率对比`,
    });
  }

  const prevRate = prevDenom > 0 ? prevNumer / prevDenom : null;
  const currRate = currDenom > 0 ? currNumer / currDenom : null;
  const deltaPctPoints =
    prevRate !== null && currRate !== null ? Number(((currRate - prevRate) * 100).toFixed(2)) : null;

  const statisticalCheck = computeStatisticalCheck(prevNumer, prevDenom, currNumer, currDenom);

  let status: ShopInspectionResult['status'];
  let isTriggered = false;
  let systemHint: string;
  let nextAction: string;

  if (hasBlockingDataIssue || prevDenom === 0 || currDenom === 0) {
    status = 'DATA_ISSUE';
    systemHint = dataIssues[0]?.message ?? '数据不完整，无法比较';
    nextAction = '先核对数据覆盖期、缺失明细或异常行后再重算';
  } else if (prevDenom < config.minDenominator || currDenom < config.minDenominator) {
    status = 'BELOW_MIN_SAMPLE';
    const pStr = `${(prevRate! * 100).toFixed(2)}%`;
    const cStr = `${(currRate! * 100).toFixed(2)}%`;
    systemHint = `样本低于门槛（上批 ${prevDenom} / 本批 ${currDenom} < ${config.minDenominator}），${pStr} → ${cStr}，仅展示数值`;
    nextAction = '积累样本或沿用日常抽查';
  } else if (deltaPctPoints! >= config.minDeltaPctPoints - 1e-9) {
    status = 'TRIGGERED';
    isTriggered = true;
    const pStr = `${(prevRate! * 100).toFixed(2)}%`;
    const cStr = `${(currRate! * 100).toFixed(2)}%`;
    systemHint = `${pStr} 升至 ${cStr}，增加 ${deltaPctPoints!.toFixed(2)} 个百分点`;
    nextAction = '打开商品明细，核对退款原因、规格、仓库或取消情形';
  } else {
    status = 'NORMAL';
    const pStr = `${(prevRate! * 100).toFixed(2)}%`;
    const cStr = `${(currRate! * 100).toFixed(2)}%`;
    systemHint = `未触发本条规则（${pStr} → ${cStr}，变化 ${deltaPctPoints! >= 0 ? '+' : ''}${deltaPctPoints!.toFixed(2)} 个百分点）`;
    nextAction = '沿用日常抽查';
  }

  return {
    shopId: shop.id,
    ruleVersion: config.ruleVersion,
    dataOrigin,
    status,
    isTriggered,
    systemHint,
    nextAction,
    tCutoffUtc,
    prevRangeUtc,
    currRangeUtc,
    observingRangeUtc,
    prevRangeLocalLabel,
    currRangeLocalLabel,
    observingRangeLocalLabel,
    prevDenom,
    prevNumer,
    prevRate: prevRate !== null ? Number(prevRate.toFixed(6)) : null,
    currDenom,
    currNumer,
    currRate: currRate !== null ? Number(currRate.toFixed(6)) : null,
    observingOrderCount,
    deltaPctPoints,
    statisticalCheck,
    dataIssues,
    parseIssueCount: shopParseIssues.length,
    shippingOnlyRefundCount,
    unattributableRefundCount,
    sourceBatchIds,
    currencyBreakdowns,
    skuBreakdowns,
    evidences: evidences.sort((a, b) => {
      if (a.batchPeriod !== b.batchPeriod) {
        return a.batchPeriod === 'curr' ? -1 : 1;
      }
      if (a.isRefunded168h !== b.isRefunded168h) {
        return a.isRefunded168h ? -1 : 1;
      }
      return Date.parse(b.paidAtUtc) - Date.parse(a.paidAtUtc);
    }),
  };
}
