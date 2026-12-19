import { DateTime } from 'luxon';
import { DataOrigin, OrderLine, parseTimestampToUtc, RefundEvent, RefundOutcome, Shop } from '@inspector/core-engine';
import {
  canonicalizeSignValue,
  DomesticApiError,
  DomesticConfigError,
  DomesticCredentials,
  FetchLike,
  formatBeijingTime,
  md5Upper,
} from './common.js';
import { createResilientFetch, ResilientFetchOptions } from './resilience.js';
import {
  QIANNIU_GOOD_STATUS_LABEL,
  QIANNIU_REFUND_STATUS_META,
  QIANNIU_TRADE_STATUS_META,
  QianniuRefundStatus,
  QianniuTradeStatus,
} from './qianniu.js';

/**
 * 淘宝 / 天猫 TOP 开放平台只读客户端（对齐千牛工作台核心字段与状态口径）。
 *
 * 设计要点：
 * 1. 字段白名单严格剔除 receiver_name / receiver_mobile / receiver_phone / receiver_address / buyer_nick 等买家 PII。
 * 2. 补充拉取 consign_time、sku_properties_name、num、refund_status、has_good_return、good_status、refund_phase、cs_status
 *    等千牛工作台核心运营核查字段，用于区分“仅退款/退货退款”“售中/售后”“发货前/发货后”与“小二介入”。
 * 3. 提供自动翻页（getAllOrdersPaged / getAllRefundsPaged）及 1 天窗口切片增量拉取（getAllOrdersIncrementSliced）。
 */
export const TAOBAO_BASE_URL = 'https://eco.taobao.com/router/rest';

export const TAOBAO_ORDER_FIELDS = [
  'tid',
  'type',
  'status',
  'payment',
  'total_fee',
  'discount_fee',
  'pay_time',
  'created',
  'modified',
  'consign_time',
  'end_time',
  'seller_nick',
  'orders.oid',
  'orders.num_iid',
  'orders.sku_id',
  'orders.outer_sku_id',
  'orders.outer_iid',
  'orders.title',
  'orders.sku_properties_name',
  'orders.num',
  'orders.payment',
  'orders.total_fee',
  'orders.discount_fee',
  'orders.status',
  'orders.refund_status',
  'orders.refund_id',
].join(',');

export const TAOBAO_REFUND_FIELDS = [
  'refund_id',
  'tid',
  'oid',
  'status',
  'order_status',
  'refund_phase',
  'has_good_return',
  'good_status',
  'cs_status',
  'dispute_type',
  'refund_fee',
  'reason',
  'created',
  'modified',
  'good_return_time',
  'end_time',
  'company_name',
  'sid',
].join(',');

/** 严禁出现在请求 fields 中的买家隐私字段黑名单（防止误改配置泄露 PII） */
const FORBIDDEN_PII_FIELDS = [
  'receiver_name',
  'receiver_mobile',
  'receiver_phone',
  'receiver_address',
  'receiver_state',
  'receiver_city',
  'receiver_district',
  'receiver_zip',
  'buyer_nick',
  'buyer_email',
  'buyer_open_uid',
  'buyer_message',
];

function assertNoPiiFields(fieldsValue: unknown): void {
  const tokens = String(fieldsValue ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const hit = tokens.filter((t) => FORBIDDEN_PII_FIELDS.includes(t));
  if (hit.length > 0) {
    throw new Error(`千牛/淘宝 TOP 请求被隐私边界拦截，禁止拉取买家 PII 字段：${hit.join(', ')}`);
  }
}

export interface PagedFetchOptions {
  pageSize?: number;
  maxPages?: number;
}

export class TaobaoTopClient {
  private readonly fetchImpl: FetchLike;
  public readonly baseUrl: string;

  constructor(
    private readonly creds: DomesticCredentials,
    options?: { fetchImpl?: FetchLike; baseUrl?: string; resilient?: Partial<ResilientFetchOptions> },
  ) {
    this.fetchImpl = createResilientFetch({
      platform: 'taobao',
      fetchImpl: options?.fetchImpl,
      ...options?.resilient,
    });
    this.baseUrl = options?.baseUrl ?? TAOBAO_BASE_URL;
  }

  /**
   * TOP 官方 MD5 签名：对所有非空字段（不含 sign，包含 sign_method）按 ASCII 键排序拼接，首尾包 appSecret 后取大写 MD5。
   */
  signParams(params: Record<string, unknown>): string {
    const body = Object.entries(params)
      .filter(([k, v]) => k !== 'sign' && canonicalizeSignValue(v) !== '')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}${canonicalizeSignValue(v)}`)
      .join('');
    return md5Upper(`${this.creds.appSecret}${body}${this.creds.appSecret}`);
  }

  buildSignedQuery(
    apiMethod: string,
    bizParams: Record<string, unknown>,
    timestampOverride?: string,
  ): Record<string, string> {
    const missing: string[] = [];
    if (!this.creds.appKey) missing.push('appKey');
    if (!this.creds.appSecret) missing.push('appSecret');
    if (!this.creds.accessToken) missing.push('accessToken');
    if (missing.length > 0) {
      throw new DomesticConfigError('taobao', missing);
    }
    if (bizParams.fields !== undefined) {
      assertNoPiiFields(bizParams.fields);
    }

    const signed: Record<string, string> = {};
    const merged: Record<string, unknown> = {
      method: apiMethod,
      format: 'json',
      v: '2.0',
      app_key: this.creds.appKey,
      session: this.creds.accessToken,
      timestamp: timestampOverride ?? formatBeijingTime(),
      sign_method: 'md5',
      ...bizParams,
    };
    for (const [k, v] of Object.entries(merged)) {
      const str = canonicalizeSignValue(v);
      if (str !== '') signed[k] = str;
    }
    signed.sign = this.signParams(signed);
    return signed;
  }

  async call(apiMethod: string, bizParams: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    // 增量窗口强校验（官方限制单窗不超过 1 天）
    if (apiMethod === 'taobao.trades.sold.increment.get') {
      const s = String(bizParams.start_modified ?? '');
      const e = String(bizParams.end_modified ?? '');
      if (!s || !e) throw new Error('taobao.trades.sold.increment.get 必须同时提供 start_modified 与 end_modified');
      const diffMs = Date.parse(e.replace(' ', 'T') + '+08:00') - Date.parse(s.replace(' ', 'T') + '+08:00');
      if (!(diffMs > 0 && diffMs <= 86400 * 1000)) {
        throw new Error('淘宝增量订单窗口必须大于 0 且不超过 1 天');
      }
    }

    const query = this.buildSignedQuery(apiMethod, bizParams);
    const qs = new URLSearchParams(query).toString();
    const resp = await this.fetchImpl(`${this.baseUrl}?${qs}`, { method: 'POST' });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (!payload || typeof payload !== 'object') {
      throw new DomesticApiError('taobao', -1, 'TOP 响应非有效 JSON 对象');
    }
    if (payload.error_response && typeof payload.error_response === 'object') {
      const err = payload.error_response as Record<string, unknown>;
      throw new DomesticApiError(
        'taobao',
        String(err.code ?? -1),
        String(err.msg ?? 'TOP API 错误'),
        err.sub_code ? String(err.sub_code) : undefined,
        err.sub_msg ? String(err.sub_msg) : undefined,
      );
    }
    return payload;
  }

  async getOrderList(startBeijing: string, endBeijing: string, pageNo = 1, pageSize = 100) {
    if (pageNo < 1 || pageSize < 1 || pageSize > 100) {
      throw new Error('TOP page_no 必须 >= 1 且 page_size 在 1..100 之间');
    }
    return this.call('taobao.trades.sold.get', {
      fields: TAOBAO_ORDER_FIELDS,
      start_created: startBeijing,
      end_created: endBeijing,
      page_no: String(pageNo),
      page_size: String(pageSize),
      use_has_next: 'true',
    });
  }

  async getOrderIncrementList(startModifiedBj: string, endModifiedBj: string, pageNo = 1, pageSize = 100) {
    if (pageNo < 1 || pageSize < 1 || pageSize > 100) {
      throw new Error('TOP page_no 必须 >= 1 且 page_size 在 1..100 之间');
    }
    return this.call('taobao.trades.sold.increment.get', {
      fields: TAOBAO_ORDER_FIELDS,
      start_modified: startModifiedBj,
      end_modified: endModifiedBj,
      page_no: String(pageNo),
      page_size: String(pageSize),
      use_has_next: 'true',
    });
  }

  async getRefundList(startBeijing: string, endBeijing: string, pageNo = 1, pageSize = 100) {
    if (pageNo < 1 || pageSize < 1 || pageSize > 100) {
      throw new Error('TOP page_no 必须 >= 1 且 page_size 在 1..100 之间');
    }
    return this.call('taobao.refunds.receive.get', {
      fields: TAOBAO_REFUND_FIELDS,
      start_modified: startBeijing,
      end_modified: endBeijing,
      page_no: String(pageNo),
      page_size: String(pageSize),
      use_has_next: 'true',
    });
  }

  /**
   * 自动翻页拉取全部订单（带最大页数安全阀，防止异常店铺无限请求）。
   */
  async getAllOrdersPaged(
    startBeijing: string,
    endBeijing: string,
    options?: PagedFetchOptions,
  ): Promise<{ payload: Record<string, unknown>; pagesFetched: number; truncated: boolean }> {
    const pageSize = Math.min(100, Math.max(1, options?.pageSize ?? 100));
    const maxPages = Math.max(1, options?.maxPages ?? 30);
    const mergedTrades: Array<Record<string, unknown>> = [];
    let pagesFetched = 0;
    let truncated = false;

    for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
      const resp = await this.getOrderList(startBeijing, endBeijing, pageNo, pageSize);
      pagesFetched += 1;
      const wrap = resp.trades_sold_get_response as Record<string, unknown> | undefined;
      const tradesObj = wrap?.trades as Record<string, unknown> | undefined;
      const list = Array.isArray(tradesObj?.trade) ? (tradesObj!.trade as Array<Record<string, unknown>>) : [];
      mergedTrades.push(...list);

      const hasNext = wrap?.has_next === true || String(wrap?.has_next) === 'true';
      const totalResults = Number(wrap?.total_results ?? -1);
      const reachedEnd =
        list.length < pageSize ||
        (wrap?.has_next !== undefined ? !hasNext : totalResults >= 0 ? pageNo * pageSize >= totalResults : true);
      if (reachedEnd) break;
      if (pageNo === maxPages) truncated = true;
    }

    return {
      payload: {
        trades_sold_get_response: {
          total_results: mergedTrades.length,
          trades: { trade: mergedTrades },
        },
      },
      pagesFetched,
      truncated,
    };
  }

  /**
   * 按 1 天窗口切片自动增量拉取淘宝订单（规避 taobao.trades.sold.increment.get 单窗 ≤ 1 天官方限制），
   * 并按 tid 去重合并。
   */
  async getAllOrdersIncrementSliced(
    startBeijing: string,
    endBeijing: string,
    options?: PagedFetchOptions,
  ): Promise<{ payload: Record<string, unknown>; slices: number; pagesFetched: number; truncated: boolean }> {
    const startDt = DateTime.fromFormat(startBeijing, 'yyyy-MM-dd HH:mm:ss', { zone: 'Asia/Shanghai' });
    const endDt = DateTime.fromFormat(endBeijing, 'yyyy-MM-dd HH:mm:ss', { zone: 'Asia/Shanghai' });
    if (!startDt.isValid || !endDt.isValid || endDt <= startDt) {
      throw new Error('增量切片时间窗非法，需为有效的北京时间 yyyy-MM-dd HH:mm:ss 且 end > start');
    }

    const pageSize = Math.min(100, Math.max(1, options?.pageSize ?? 100));
    const maxPagesPerSlice = Math.max(1, options?.maxPages ?? 15);
    const dedupByTid = new Map<string, Record<string, unknown>>();
    let slices = 0;
    let pagesFetched = 0;
    let truncated = false;

    let cursor = startDt;
    while (cursor < endDt) {
      const sliceEnd = cursor.plus({ hours: 24 }) < endDt ? cursor.plus({ hours: 24 }) : endDt;
      const sStr = cursor.toFormat('yyyy-MM-dd HH:mm:ss');
      const eStr = sliceEnd.toFormat('yyyy-MM-dd HH:mm:ss');
      slices += 1;

      for (let pageNo = 1; pageNo <= maxPagesPerSlice; pageNo++) {
        const resp = await this.getOrderIncrementList(sStr, eStr, pageNo, pageSize);
        pagesFetched += 1;
        const wrap = resp.trades_sold_increment_get_response as Record<string, unknown> | undefined;
        const tradesObj = wrap?.trades as Record<string, unknown> | undefined;
        const list = Array.isArray(tradesObj?.trade) ? (tradesObj!.trade as Array<Record<string, unknown>>) : [];
        for (const t of list) {
          const tid = String(t.tid ?? '');
          if (tid) dedupByTid.set(tid, t);
        }
        const hasNext = wrap?.has_next === true || String(wrap?.has_next) === 'true';
        const totalResults = Number(wrap?.total_results ?? -1);
        const reachedEnd =
          list.length < pageSize ||
          (wrap?.has_next !== undefined ? !hasNext : totalResults >= 0 ? pageNo * pageSize >= totalResults : true);
        if (reachedEnd) break;
        if (pageNo === maxPagesPerSlice) truncated = true;
      }
      cursor = sliceEnd;
    }

    const trades = Array.from(dedupByTid.values());
    return {
      payload: {
        trades_sold_increment_get_response: {
          total_results: trades.length,
          trades: { trade: trades },
        },
      },
      slices,
      pagesFetched,
      truncated,
    };
  }

  /**
   * 自动翻页拉取全部退款单。
   */
  async getAllRefundsPaged(
    startBeijing: string,
    endBeijing: string,
    options?: PagedFetchOptions,
  ): Promise<{ payload: Record<string, unknown>; pagesFetched: number; truncated: boolean }> {
    const pageSize = Math.min(100, Math.max(1, options?.pageSize ?? 100));
    const maxPages = Math.max(1, options?.maxPages ?? 30);
    const mergedRefunds: Array<Record<string, unknown>> = [];
    let pagesFetched = 0;
    let truncated = false;

    for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
      const resp = await this.getRefundList(startBeijing, endBeijing, pageNo, pageSize);
      pagesFetched += 1;
      const wrap = resp.refunds_receive_get_response as Record<string, unknown> | undefined;
      const box = wrap?.refunds as Record<string, unknown> | undefined;
      const list = Array.isArray(box?.refund) ? (box!.refund as Array<Record<string, unknown>>) : [];
      mergedRefunds.push(...list);

      const hasNext = wrap?.has_next === true || String(wrap?.has_next) === 'true';
      const totalResults = Number(wrap?.total_results ?? -1);
      const reachedEnd =
        list.length < pageSize ||
        (wrap?.has_next !== undefined ? !hasNext : totalResults >= 0 ? pageNo * pageSize >= totalResults : true);
      if (reachedEnd) break;
      if (pageNo === maxPages) truncated = true;
    }

    return {
      payload: {
        refunds_receive_get_response: {
          total_results: mergedRefunds.length,
          refunds: { refund: mergedRefunds },
        },
      },
      pagesFetched,
      truncated,
    };
  }

  async getShopInfo() {
    return this.call('taobao.shop.seller.get', { fields: 'sid,cid,title,nick,created' });
  }
}

function resolveTradeStatus(raw: string): QianniuTradeStatus {
  const upper = raw.trim().toUpperCase();
  if (upper in QIANNIU_TRADE_STATUS_META) return upper as QianniuTradeStatus;
  return 'UNKNOWN';
}

function resolveRefundStatus(raw: string): QianniuRefundStatus {
  const upper = raw.trim().toUpperCase();
  if (upper in QIANNIU_REFUND_STATUS_META) return upper as QianniuRefundStatus;
  return 'UNKNOWN';
}

/**
 * 将淘宝 trades.sold.get / increment.get 原始响应归一化为标准子订单 OrderLine，
 * 并通过 platformMeta 完整保留千牛工作台业务字段（发货时间、规格属性、原始交易状态、数量、子单退款状态）。
 */
export function normalizeTaobaoOrders(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): OrderLine[] {
  const wrap = (payload.trades_sold_get_response ?? payload.trades_sold_increment_get_response) as
    | Record<string, unknown>
    | undefined;
  const tradesContainer = wrap?.trades as Record<string, unknown> | undefined;
  const trades = Array.isArray(tradesContainer?.trade)
    ? (tradesContainer!.trade as Array<Record<string, unknown>>)
    : [];

  const result: OrderLine[] = [];
  let rowNo = 1;

  for (const trade of trades) {
    const tid = String(trade.tid ?? '');
    const payTimeRaw = String(trade.pay_time ?? '');
    const tradeStatusRaw = String(trade.status ?? '');
    const tradeStatusKey = resolveTradeStatus(tradeStatusRaw);
    const tradeMeta = QIANNIU_TRADE_STATUS_META[tradeStatusKey];
    const consignTimeRaw = String(trade.consign_time ?? '').trim();
    const isTradePaid = Boolean(payTimeRaw) && tradeMeta.countsAsPaidWhenHasPayTime;
    const parsedPay = payTimeRaw ? parseTimestampToUtc(payTimeRaw, 'Asia/Shanghai', shop.reportTimezone) : null;

    const ordersContainer = trade.orders as Record<string, unknown> | undefined;
    const subOrders = Array.isArray(ordersContainer?.order)
      ? (ordersContainer!.order as Array<Record<string, unknown>>)
      : [trade];

    for (const sub of subOrders) {
      rowNo += 1;
      const oid = String(sub.oid ?? tid);
      if (!oid || !parsedPay || !parsedPay.ok) continue;

      const subStatusRaw = String(sub.status ?? tradeStatusRaw);
      const subStatusKey = resolveTradeStatus(subStatusRaw);
      const subMeta = QIANNIU_TRADE_STATUS_META[subStatusKey];
      const isPaid = isTradePaid && subMeta.countsAsPaidWhenHasPayTime;

      const amountNum = Number(sub.payment ?? trade.payment);
      const numQty = Number(sub.num ?? 1);

      result.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: tid,
        subOrderId: oid,
        sku: String(sub.outer_sku_id || sub.outer_iid || sub.sku_id || sub.num_iid || '(未填SKU)'),
        productName: String(sub.title || '(未填商品名称)'),
        paidAtRaw: payTimeRaw,
        paidAtUtc: parsedPay.utcIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: isPaid ? 'paid' : subStatusRaw,
        isPaid,
        amount: Number.isFinite(amountNum) ? amountNum : null,
        currency: 'CNY',
        batchId,
        sourceRowNo: rowNo,
        dataOrigin,
        platformMeta: {
          tradeStatus: tradeStatusKey !== 'UNKNOWN' ? tradeStatusKey : tradeStatusRaw,
          tradeStatusLabel: tradeMeta.label,
          subOrderStatus: subStatusRaw,
          consignTime: consignTimeRaw || null,
          isConsigned: Boolean(consignTimeRaw),
          skuProperties: sub.sku_properties_name ? String(sub.sku_properties_name) : null,
          quantity: Number.isFinite(numQty) && numQty > 0 ? numQty : 1,
          itemRefundStatus: sub.refund_status ? String(sub.refund_status) : null,
          itemRefundId: sub.refund_id ? String(sub.refund_id) : null,
          sellerNick: trade.seller_nick ? String(trade.seller_nick) : null,
        },
      });
    }
  }
  return result;
}

/**
 * 将淘宝 refunds.receive.get 原始响应归一化为标准 RefundEvent：
 * - 严格仅 status=SUCCESS 计为 SUCCEEDED（待卖家同意/待买家退货/待确认收货均归 PENDING，不进 168h 分子）。
 * - 仅使用 end_time 作为退款成功时间；若缺失，绝不冒用 modified，而是保留 null 并记录 warning。
 * - 完整保留千牛退款阶段、仅退款/退货退款、货物状态、小二介入状态与退货物流公司。
 */
export function normalizeTaobaoRefundsWithWarnings(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): { refunds: RefundEvent[]; warnings: string[] } {
  const wrap = payload.refunds_receive_get_response as Record<string, unknown> | undefined;
  const container = wrap?.refunds as Record<string, unknown> | undefined;
  const refunds = Array.isArray(container?.refund)
    ? (container!.refund as Array<Record<string, unknown>>)
    : [];

  const warnings: string[] = [];
  const result: RefundEvent[] = [];
  refunds.forEach((rf, idx) => {
    const statusRaw = String(rf.status ?? '').trim();
    const statusKey = resolveRefundStatus(statusRaw);
    const meta = QIANNIU_REFUND_STATUS_META[statusKey];
    const outcome: RefundOutcome = meta.outcome;

    const endTimeRaw = String(rf.end_time ?? '').trim();
    const parsedEnd = endTimeRaw ? parseTimestampToUtc(endTimeRaw, 'Asia/Shanghai', shop.reportTimezone) : null;
    if (outcome === 'SUCCEEDED' && (!endTimeRaw || !parsedEnd?.ok)) {
      warnings.push(
        `千牛退款单 ${String(rf.refund_id ?? idx + 1)} 状态为 SUCCESS 但缺少有效 end_time，未将其冒用 modified 计入 168h 窗口。`,
      );
    }

    const feeNum = Number(rf.refund_fee);
    const hasGoodReturn =
      rf.has_good_return === true ||
      String(rf.has_good_return ?? '').toLowerCase() === 'true';
    const goodStatusRaw = String(rf.good_status ?? '').toUpperCase();
    const refundPhaseRaw = String(rf.refund_phase ?? '').toLowerCase();
    const csStatusNum = Number(rf.cs_status ?? 0);

    result.push({
      shopId: shop.id,
      platform: shop.platform,
      site: shop.site,
      orderId: String(rf.tid ?? ''),
      subOrderId: String(rf.oid ?? rf.tid ?? ''),
      refundId: String(rf.refund_id ?? `TB-RF-${idx + 1}`),
      refundStatusRaw: statusRaw,
      refundOutcome: outcome,
      refundSuccessAtRaw: endTimeRaw,
      refundSuccessAtUtc: outcome === 'SUCCEEDED' && parsedEnd?.ok ? parsedEnd.utcIso : null,
      sourceTimezone: 'Asia/Shanghai',
      refundAmount: Number.isFinite(feeNum) ? feeNum : null,
      currency: 'CNY',
      refundReason: String(rf.reason ?? ''),
      isPartial: false,
      isShippingOnly: false,
      batchId,
      sourceRowNo: idx + 2,
      dataOrigin,
      platformMeta: {
        statusLabel: meta.label,
        needsSellerAction: meta.needsSellerAction,
        refundPhase: refundPhaseRaw || null,
        refundPhaseLabel:
          refundPhaseRaw === 'onsale' ? '售中退款' : refundPhaseRaw === 'aftersale' ? '售后退款' : null,
        hasGoodReturn: rf.has_good_return !== undefined ? hasGoodReturn : null,
        refundTypeLabel: rf.has_good_return !== undefined ? (hasGoodReturn ? '退货退款' : '仅退款') : null,
        goodStatus: goodStatusRaw || null,
        goodStatusLabel: QIANNIU_GOOD_STATUS_LABEL[goodStatusRaw] ?? null,
        csStatus: Number.isFinite(csStatusNum) ? csStatusNum : 0,
        disputeType: rf.dispute_type ? String(rf.dispute_type) : null,
        goodReturnTime: rf.good_return_time ? String(rf.good_return_time) : null,
        logisticsCompany: rf.company_name ? String(rf.company_name) : null,
        logisticsNo: rf.sid ? String(rf.sid) : null,
        orderStatus: rf.order_status ? String(rf.order_status) : null,
        modifiedAt: rf.modified ? String(rf.modified) : null,
      },
    });
  });

  return { refunds: result, warnings };
}

/**
 * 向后兼容的简化归一化函数（返回退款事件数组）。
 */
export function normalizeTaobaoRefunds(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): RefundEvent[] {
  return normalizeTaobaoRefundsWithWarnings(payload, shop, batchId, dataOrigin).refunds;
}
