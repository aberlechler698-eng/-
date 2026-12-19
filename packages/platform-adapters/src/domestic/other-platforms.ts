import { DataOrigin, OrderLine, parseTimestampToUtc, RefundEvent, RefundOutcome, Shop } from '@inspector/core-engine';
import {
  canonicalizeSignValue,
  DomesticApiError,
  DomesticConfigError,
  DomesticCredentials,
  FetchLike,
  md5Lower,
  md5Upper,
  toUnixMillis,
  toUnixSeconds,
} from './common.js';
import { createResilientFetch, ResilientFetchOptions } from './resilience.js';

/**
 * 拼多多（PDD）、小红书（XHS）、微信小店（WeChat Store）官方协议客户端与归一化器
 * 全部接入统一网络韧性层（超时 / QPS 限流 / 指数退避重试），并严格剔除买家 PII。
 */

// ─── 1. 拼多多 PDD ───────────────────────────────────────────────

export const PDD_BASE_URL = 'https://gw-api.pinduoduo.com/api/router';
const PDD_PROTECTED_KEYS = new Set([
  'type',
  'client_id',
  'client_secret',
  'access_token',
  'sign',
  'timestamp',
  'data_type',
  'version',
]);

export class PinduoduoClient {
  private readonly fetchImpl: FetchLike;
  public readonly baseUrl: string;

  constructor(
    private readonly creds: DomesticCredentials,
    options?: { fetchImpl?: FetchLike; baseUrl?: string; resilient?: Partial<ResilientFetchOptions> },
  ) {
    this.fetchImpl = createResilientFetch({
      platform: 'pinduoduo',
      fetchImpl: options?.fetchImpl,
      ...options?.resilient,
    });
    this.baseUrl = options?.baseUrl ?? PDD_BASE_URL;
  }

  signParams(params: Record<string, string>): string {
    const body = Object.entries(params)
      .filter(([k, v]) => k !== 'sign' && v !== '')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}${v}`)
      .join('');
    return md5Upper(`${this.creds.appSecret}${body}${this.creds.appSecret}`);
  }

  buildSignedForm(apiType: string, bizParams: Record<string, unknown> = {}, timestampOverride?: string): Record<string, string> {
    const missing: string[] = [];
    if (!this.creds.appKey) missing.push('appKey (client_id)');
    if (!this.creds.appSecret) missing.push('appSecret (client_secret)');
    if (missing.length > 0) {
      throw new DomesticConfigError('pinduoduo', missing);
    }

    for (const key of Object.keys(bizParams)) {
      if (PDD_PROTECTED_KEYS.has(key)) {
        throw new Error(`拼多多业务参数禁止覆盖协议字段：${key}`);
      }
    }

    const params: Record<string, string> = {
      type: apiType,
      client_id: this.creds.appKey,
      timestamp: timestampOverride ?? String(Math.floor(Date.now() / 1000)),
      data_type: 'JSON',
    };
    if (this.creds.accessToken) {
      params.access_token = this.creds.accessToken;
    }
    for (const [k, v] of Object.entries(bizParams)) {
      const val = canonicalizeSignValue(v);
      if (val !== '') params[k] = val;
    }
    params.sign = this.signParams(params);
    return params;
  }

  async call(apiType: string, bizParams: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const form = this.buildSignedForm(apiType, bizParams);
    const resp = await this.fetchImpl(this.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: new URLSearchParams(form).toString(),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (payload.error_response && typeof payload.error_response === 'object') {
      const err = payload.error_response as Record<string, unknown>;
      throw new DomesticApiError(
        'pinduoduo',
        String(err.error_code ?? err.code ?? -1),
        String(err.error_msg ?? err.msg ?? 'PDD API 错误'),
        err.sub_code ? String(err.sub_code) : undefined,
        err.sub_msg ? String(err.sub_msg) : undefined,
      );
    }
    return payload;
  }

  async getGoodsList(page = 1, pageSize = 20) {
    return this.call('pdd.goods.list.get', { page: String(page), page_size: String(pageSize) });
  }

  async getOrderList(startBeijing: string, endBeijing: string, page = 1, pageSize = 100) {
    const startSec = toUnixSeconds(startBeijing);
    const endSec = toUnixSeconds(endBeijing);
    if (endSec <= startSec || endSec - startSec > 86400) {
      throw new Error('拼多多增量/列表订单查询窗口建议不超过 24 小时，请分段拉取');
    }
    return this.call('pdd.order.list.get', {
      order_status: 5,
      refund_status: 5,
      start_confirm_at: startSec,
      end_confirm_at: endSec,
      page,
      page_size: pageSize,
    });
  }

  async getRefundList(startBeijing: string, endBeijing: string, page = 1, pageSize = 100) {
    const startSec = toUnixSeconds(startBeijing);
    const endSec = toUnixSeconds(endBeijing);
    if (endSec <= startSec || endSec - startSec > 30 * 60) {
      throw new Error('拼多多售后增量接口官方建议单窗 ≤ 30 分钟');
    }
    return this.call('pdd.refund.list.increment.get', {
      after_sales_type: 1,
      after_sales_status: 1,
      start_updated_at: startSec,
      end_updated_at: endSec,
      page,
      page_size: pageSize,
    });
  }
}

/** 拼多多订单状态（1 待发货 / 2 已发货待签收 / 3 已签收）归一化 */
export function normalizePddOrders(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): OrderLine[] {
  const wrap = (payload.order_list_get_response ?? payload) as Record<string, unknown>;
  const list = Array.isArray(wrap.order_list) ? (wrap.order_list as Array<Record<string, unknown>>) : [];
  const out: OrderLine[] = [];
  let rowNo = 1;

  for (const ord of list) {
    const orderSn = String(ord.order_sn ?? '');
    const confirmTimeRaw = String(ord.confirm_time ?? ord.created_time ?? '');
    const parsedPay = confirmTimeRaw ? parseTimestampToUtc(confirmTimeRaw, 'Asia/Shanghai', shop.reportTimezone) : null;
    const statusCode = Number(ord.order_status ?? 0);
    const isPaid = Boolean(ord.confirm_time) && statusCode !== 0;
    const refundStatus = Number(ord.refund_status ?? 1);
    const items = Array.isArray(ord.item_list) ? (ord.item_list as Array<Record<string, unknown>>) : [ord];

    for (let i = 0; i < items.length; i++) {
      rowNo += 1;
      const item = items[i];
      if (!orderSn || !parsedPay?.ok) continue;
      const skuId = String(item.outer_id || item.sku_id || item.goods_id || `PDD-ITEM-${i + 1}`);
      const subOrderId = `${orderSn}_${skuId}`;
      const payAmt = Number(ord.pay_amount ?? item.goods_price);
      out.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: orderSn,
        subOrderId,
        sku: skuId,
        productName: String(item.goods_name || '(未填商品名称)'),
        paidAtRaw: confirmTimeRaw,
        paidAtUtc: parsedPay.utcIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: isPaid ? 'paid' : String(statusCode),
        isPaid,
        amount: Number.isFinite(payAmt) ? payAmt : null,
        currency: 'CNY',
        batchId,
        sourceRowNo: rowNo,
        dataOrigin,
        platformMeta: {
          tradeStatus: String(statusCode),
          tradeStatusLabel:
            statusCode === 1 ? '待发货' : statusCode === 2 ? '已发货待签收' : statusCode === 3 ? '已签收' : `状态${statusCode}`,
          consignTime: ord.shipping_time ? String(ord.shipping_time) : null,
          isConsigned: Boolean(ord.shipping_time),
          skuProperties: item.goods_spec ? String(item.goods_spec) : null,
          itemRefundStatus: String(refundStatus),
        },
      });
    }
  }
  return out;
}

export function normalizePddRefunds(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): { refunds: RefundEvent[]; warnings: string[] } {
  const wrap = (payload.refund_increment_get_response ?? payload) as Record<string, unknown>;
  const list = Array.isArray(wrap.refund_list) ? (wrap.refund_list as Array<Record<string, unknown>>) : [];
  const warnings = [
    '拼多多订单/售后字段结构须在开放平台开发者登录后复核官方 Java SDK 文档，当前映射为基于公开文档的候选契约。',
  ];
  const refunds: RefundEvent[] = [];

  list.forEach((rf, idx) => {
    const orderSn = String(rf.order_sn ?? '');
    const skuId = String(rf.outer_id || rf.sku_id || rf.goods_id || '');
    const afterSalesStatus = Number(rf.after_sales_status ?? 0);
    const afterSalesType = Number(rf.after_sales_type ?? 2); // 2 仅退款 / 3 退货退款
    // 拼多多常见：10 已退款成功；9 已撤销；11/12 平台介入/待处理；4/5 拒绝
    let outcome: RefundOutcome = 'PENDING';
    if (afterSalesStatus === 10 || afterSalesStatus === 15) outcome = 'SUCCEEDED';
    else if (afterSalesStatus === 9 || afterSalesStatus === 24) outcome = 'CANCELLED';
    else if (afterSalesStatus === 4 || afterSalesStatus === 5) outcome = 'REJECTED';

    const finishRaw = String(rf.refund_finish_time ?? rf.updated_time ?? '');
    const parsedFinish = finishRaw ? parseTimestampToUtc(finishRaw, 'Asia/Shanghai', shop.reportTimezone) : null;
    if (outcome === 'SUCCEEDED' && (!rf.refund_finish_time || !parsedFinish?.ok)) {
      warnings.push(`拼多多售后单 ${String(rf.id ?? idx + 1)} 缺少明确退款成功时间，请用详情接口核验。`);
    }

    const fen = Number(rf.refund_amount);
    refunds.push({
      shopId: shop.id,
      platform: shop.platform,
      site: shop.site,
      orderId: orderSn,
      subOrderId: skuId ? `${orderSn}_${skuId}` : orderSn,
      refundId: String(rf.id ?? `PDD-RF-${idx + 1}`),
      refundStatusRaw: `after_sales_status=${afterSalesStatus}`,
      refundOutcome: outcome,
      refundSuccessAtRaw: String(rf.refund_finish_time ?? ''),
      refundSuccessAtUtc: outcome === 'SUCCEEDED' && rf.refund_finish_time && parsedFinish?.ok ? parsedFinish.utcIso : null,
      sourceTimezone: 'Asia/Shanghai',
      refundAmount: Number.isFinite(fen) ? Number((fen / 100).toFixed(2)) : null,
      currency: 'CNY',
      refundReason: String(rf.after_sales_reason ?? ''),
      isPartial: false,
      isShippingOnly: false,
      batchId,
      sourceRowNo: idx + 2,
      dataOrigin,
      platformMeta: {
        hasGoodReturn: afterSalesType === 3,
        refundTypeLabel: afterSalesType === 3 ? '退货退款' : '仅退款',
        refundPhase: afterSalesType === 3 ? 'aftersale' : 'onsale',
        needsSellerAction: afterSalesStatus === 2 || afterSalesStatus === 7,
        csStatus: afterSalesStatus === 11 || afterSalesStatus === 12 ? 2 : 1,
        goodStatus: rf.shipping_status === 1 ? 'BUYER_RECEIVED' : 'BUYER_NOT_RECEIVED',
      },
    });
  });

  return { refunds, warnings };
}

// ─── 2. 小红书 XHS ───────────────────────────────────────────────

export const XHS_BASE_URL = 'https://ark.xiaohongshu.com/ark/open_api/v3/common_controller';

export class XiaohongshuClient {
  private readonly fetchImpl: FetchLike;
  public readonly baseUrl: string;

  constructor(
    private readonly creds: DomesticCredentials,
    options?: { fetchImpl?: FetchLike; baseUrl?: string; resilient?: Partial<ResilientFetchOptions> },
  ) {
    this.fetchImpl = createResilientFetch({
      platform: 'xiaohongshu',
      fetchImpl: options?.fetchImpl,
      ...options?.resilient,
    });
    this.baseUrl = options?.baseUrl ?? XHS_BASE_URL;
  }

  /**
   * 小红书 OAuth v2 官方签名：仅签 method + appId + timestamp + version + appSecret，不含 accessToken 和业务字段，取小写 MD5。
   */
  signSystemFields(params: { method: string; appId: string; timestamp: string; version: string }): string {
    const raw = `${params.method}?appId=${params.appId}&timestamp=${params.timestamp}&version=${params.version}${this.creds.appSecret}`;
    return md5Lower(raw);
  }

  buildSignedBody(method: string, bizParams: Record<string, unknown> = {}, timestampOverride?: string) {
    const missing: string[] = [];
    if (!this.creds.appKey) missing.push('appKey (appId)');
    if (!this.creds.appSecret) missing.push('appSecret');
    if (!this.creds.accessToken) missing.push('accessToken');
    if (missing.length > 0) {
      throw new DomesticConfigError('xiaohongshu', missing);
    }

    const timestamp = timestampOverride ?? String(Math.floor(Date.now() / 1000));
    const version = '2.0';
    const sign = this.signSystemFields({ method, appId: this.creds.appKey, timestamp, version });
    return {
      ...bizParams,
      method,
      appId: this.creds.appKey,
      timestamp,
      version,
      accessToken: this.creds.accessToken,
      sign,
    };
  }

  async call(method: string, bizParams: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const body = this.buildSignedBody(method, bizParams);
    const resp = await this.fetchImpl(this.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (payload.success === false || (payload.error_code !== undefined && Number(payload.error_code) !== 0)) {
      throw new DomesticApiError(
        'xiaohongshu',
        String(payload.error_code ?? -1),
        String(payload.error_msg ?? payload.msg ?? '小红书接口错误'),
      );
    }
    return payload;
  }

  async getOrderList(startIso: string, endIso: string, timeType: 1 | 2 = 1, pageNo = 1, pageSize = 50) {
    const startSec = toUnixSeconds(startIso);
    const endSec = toUnixSeconds(endIso);
    if (!(endSec > startSec && endSec - startSec <= 86400)) {
      throw new Error('小红书订单查询时间窗单次不得超过 24 小时');
    }
    return this.call('order.getOrderList', {
      startTime: startSec,
      endTime: endSec,
      timeType,
      pageNo,
      pageSize,
    });
  }

  async getAfterSaleList(startIso: string, endIso: string, timeType: 1 | 2 = 1, pageNo = 1, pageSize = 50) {
    const startMs = toUnixMillis(startIso);
    const endMs = toUnixMillis(endIso);
    const diff = endMs - startMs;
    const maxWindow = timeType === 1 ? 86_400_000 : 1_800_000;
    if (!(diff > 0 && diff <= maxWindow)) {
      throw new Error(`小红书售后时间窗超限：timeType=${timeType} 最多允许 ${timeType === 1 ? '24 小时' : '30 分钟'}`);
    }
    return this.call('afterSale.listAfterSaleInfos', {
      startTime: startMs,
      endTime: endMs,
      timeType,
      pageNo,
      pageSize,
    });
  }
}

function msToUtcIso(ms: unknown): string | null {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n).toISOString();
}

export function normalizeXhsOrders(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): OrderLine[] {
  const data = (payload.data ?? payload) as Record<string, unknown>;
  const list = Array.isArray(data.orderList) ? (data.orderList as Array<Record<string, unknown>>) : [];
  const out: OrderLine[] = [];
  let rowNo = 1;

  for (const ord of list) {
    const orderId = String(ord.orderId ?? '');
    const paidIso = msToUtcIso(ord.paidTime ?? ord.createdTime);
    const status = Number(ord.orderStatus ?? 0); // 1 已下单待付 / 4 待发货 / 6 已发货 / 7 已完成 / 8 已关闭
    const isPaid = Boolean(ord.paidTime) && status !== 1;
    const skus = Array.isArray(ord.skuList) ? (ord.skuList as Array<Record<string, unknown>>) : [ord];

    for (let i = 0; i < skus.length; i++) {
      rowNo += 1;
      const skuItem = skus[i];
      if (!orderId || !paidIso) continue;
      const skuId = String(skuItem.scSkuCode || skuItem.skuId || `XHS-SKU-${i + 1}`);
      const fen = Number(skuItem.totalPaidAmount ?? ord.totalPayAmount);
      out.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId,
        subOrderId: `${orderId}_${skuId}`,
        sku: skuId,
        productName: String(skuItem.skuName ?? '(未填商品名称)'),
        paidAtRaw: String(ord.paidTime ?? ''),
        paidAtUtc: paidIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: isPaid ? 'paid' : String(status),
        isPaid,
        amount: Number.isFinite(fen) ? Number((fen / 100).toFixed(2)) : null,
        currency: 'CNY',
        batchId,
        sourceRowNo: rowNo,
        dataOrigin,
        platformMeta: {
          tradeStatus: String(status),
          tradeStatusLabel:
            status === 4 ? '待发货' : status === 6 ? '已发货' : status === 7 ? '已完成' : status === 8 ? '已关闭' : `状态${status}`,
          consignTime: ord.deliveryTime ? msToUtcIso(ord.deliveryTime) : null,
          isConsigned: Boolean(ord.deliveryTime),
          skuProperties: skuItem.skuSpec ? String(skuItem.skuSpec) : null,
        },
      });
    }
  }
  return out;
}

export function normalizeXhsRefunds(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): { refunds: RefundEvent[]; warnings: string[] } {
  const data = (payload.data ?? payload) as Record<string, unknown>;
  const list = Array.isArray(data.simpleAfterSaleList)
    ? (data.simpleAfterSaleList as Array<Record<string, unknown>>)
    : [];
  const warnings = [
    '小红书 afterSale.listAfterSaleInfos 仅返回 expectedRefundAmountYuan 与 updatedAt，正式核算实际退款成功时刻须调用 afterSale.getAfterSaleInfo 核验。',
  ];
  const refunds: RefundEvent[] = [];

  list.forEach((rf, idx) => {
    const orderId = String(rf.orderId ?? '');
    const status = Number(rf.status ?? 0); // 1 待审核 / 2 待寄回 / 3 待收货 / 4 已完成 / 5 已取消 / 6 已拒绝
    const returnsType = Number(rf.returnsType ?? 1); // 1 退货退款 / 2 换货 / 5 仅退款
    let outcome: RefundOutcome = 'PENDING';
    if (status === 4) outcome = 'SUCCEEDED';
    else if (status === 5) outcome = 'CANCELLED';
    else if (status === 6) outcome = 'REJECTED';

    const successIso = msToUtcIso(rf.refundCompleteTime ?? rf.updatedAt);
    const amountYuan = Number(rf.expectedRefundAmountYuan ?? rf.refundAmountYuan);
    refunds.push({
      shopId: shop.id,
      platform: shop.platform,
      site: shop.site,
      orderId,
      subOrderId: rf.skuId ? `${orderId}_${String(rf.skuId)}` : orderId,
      refundId: String(rf.returnsId ?? `XHS-RF-${idx + 1}`),
      refundStatusRaw: `status=${status}`,
      refundOutcome: outcome,
      refundSuccessAtRaw: String(rf.refundCompleteTime ?? rf.updatedAt ?? ''),
      refundSuccessAtUtc: outcome === 'SUCCEEDED' ? successIso : null,
      sourceTimezone: 'Asia/Shanghai',
      refundAmount: Number.isFinite(amountYuan) ? amountYuan : null,
      currency: 'CNY',
      refundReason: String(rf.reasonName ?? rf.reason ?? ''),
      isPartial: false,
      isShippingOnly: false,
      batchId,
      sourceRowNo: idx + 2,
      dataOrigin,
      platformMeta: {
        hasGoodReturn: returnsType === 1,
        refundTypeLabel: returnsType === 1 ? '退货退款' : returnsType === 5 ? '仅退款' : '换货',
        refundPhase: status === 4 && returnsType === 1 ? 'aftersale' : 'onsale',
        needsSellerAction: status === 1 || status === 3,
        csStatus: rf.subStatus === 'PLATFORM_INTERVENED' ? 2 : 1,
        goodStatus: returnsType === 1 ? 'BUYER_RETURNED_GOODS' : 'BUYER_NOT_RECEIVED',
      },
    });
  });

  return { refunds, warnings };
}

// ─── 3. 微信小店 WeChat Store ────────────────────────────────────

export const WEIXIN_STORE_BASE_URL = 'https://api.weixin.qq.com';

export class WeixinStoreClient {
  private readonly fetchImpl: FetchLike;
  public readonly baseUrl: string;
  private cachedToken = '';
  private tokenExpiresAtMs = 0;

  constructor(
    private readonly creds: DomesticCredentials,
    options?: { fetchImpl?: FetchLike; baseUrl?: string; resilient?: Partial<ResilientFetchOptions> },
  ) {
    this.fetchImpl = createResilientFetch({
      platform: 'weixin_store',
      fetchImpl: options?.fetchImpl,
      ...options?.resilient,
    });
    this.baseUrl = options?.baseUrl ?? WEIXIN_STORE_BASE_URL;
    if ((creds.tokenMode ?? (creds.accessToken ? 'static' : 'managed')) === 'static') {
      this.cachedToken = creds.accessToken;
    }
  }

  private get tokenMode(): 'static' | 'managed' {
    return this.creds.tokenMode ?? (this.creds.accessToken ? 'static' : 'managed');
  }

  async ensureAccessToken(forceRefresh = false): Promise<string> {
    if (this.tokenMode === 'static') {
      if (!this.creds.accessToken) throw new DomesticConfigError('weixin_store', ['accessToken']);
      return this.creds.accessToken;
    }
    if (!forceRefresh && this.cachedToken && Date.now() < this.tokenExpiresAtMs) {
      return this.cachedToken;
    }
    const missing: string[] = [];
    if (!this.creds.appKey) missing.push('appKey (appid)');
    if (!this.creds.appSecret) missing.push('appSecret');
    if (missing.length > 0) throw new DomesticConfigError('weixin_store', missing);

    const qs = new URLSearchParams({
      grant_type: 'client_credential',
      appid: this.creds.appKey,
      secret: this.creds.appSecret,
    }).toString();
    const resp = await this.fetchImpl(`${this.baseUrl}/cgi-bin/token?${qs}`, { method: 'GET' });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (payload.errcode && Number(payload.errcode) !== 0) {
      throw new DomesticApiError('weixin_store', String(payload.errcode), String(payload.errmsg ?? '获取令牌失败'));
    }
    const token = String(payload.access_token ?? '');
    const expiresIn = Number(payload.expires_in ?? 7200);
    if (!token) throw new DomesticApiError('weixin_store', -1, '响应缺少 access_token');
    this.cachedToken = token;
    this.tokenExpiresAtMs = Date.now() + Math.max(60, expiresIn - 300) * 1000;
    return token;
  }

  async request(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const exec = async (token: string) => {
      const url = `${this.baseUrl}${path}?access_token=${encodeURIComponent(token)}`;
      const resp = await this.fetchImpl(url, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      });
      const payload = (await resp.json()) as Record<string, unknown>;
      if (payload.errcode && Number(payload.errcode) !== 0) {
        throw new DomesticApiError('weixin_store', String(payload.errcode), String(payload.errmsg ?? '微信小店接口错误'));
      }
      return payload;
    };

    const token = await this.ensureAccessToken(false);
    try {
      return await exec(token);
    } catch (err) {
      // managed 模式下令牌过期错误码 40001/40014/42001 自动刷新重试一次
      if (
        this.tokenMode === 'managed' &&
        err instanceof DomesticApiError &&
        ['40001', '40014', '42001'].includes(String(err.code))
      ) {
        const refreshed = await this.ensureAccessToken(true);
        return await exec(refreshed);
      }
      throw err;
    }
  }

  async getShopInfo() {
    return this.request('GET', '/channels/ec/basics/info/get');
  }

  async getOrderList(startIso: string, endIso: string, nextKey = '', pageSize = 100) {
    const startSec = toUnixSeconds(startIso);
    const endSec = toUnixSeconds(endIso);
    if (endSec < startSec || endSec - startSec > 7 * 86400) {
      throw new Error('微信小店订单列表查询窗口不得超过 7 天');
    }
    return this.request('POST', '/channels/ec/order/list/get', {
      create_time_range: { start_time: startSec, end_time: endSec },
      page_size: pageSize,
      next_key: nextKey,
    });
  }

  async getOrderDetail(orderId: string) {
    return this.request('POST', '/channels/ec/order/get', { order_id: orderId });
  }

  async getAfterSaleList(startIso: string, endIso: string, nextKey = '') {
    const startSec = toUnixSeconds(startIso);
    const endSec = toUnixSeconds(endIso);
    if (endSec < startSec || endSec - startSec > 86400) {
      throw new Error('微信小店售后列表查询窗口不得超过 24 小时');
    }
    return this.request('POST', '/channels/ec/aftersale/getaftersalelist', {
      begin_create_time: startSec,
      end_create_time: endSec,
      next_key: nextKey,
    });
  }

  async getAfterSaleDetail(afterSaleOrderId: string) {
    return this.request('POST', '/channels/ec/aftersale/getaftersaleorder', { after_sale_order_id: afterSaleOrderId });
  }
}

function secToUtcIso(sec: unknown): string | null {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

export function normalizeWeixinOrders(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): OrderLine[] {
  const orders = Array.isArray(payload.orders) ? (payload.orders as Array<Record<string, unknown>>) : [];
  const out: OrderLine[] = [];
  let rowNo = 1;

  for (const ord of orders) {
    const orderId = String(ord.order_id ?? '');
    const status = Number(ord.status ?? 0); // 10 待付款 / 20 待发货 / 30 待收货 / 100 已完成 / 200 全部售后取消
    const detail = (ord.order_detail ?? {}) as Record<string, unknown>;
    const payInfo = (detail.pay_info ?? {}) as Record<string, unknown>;
    const paidIso = secToUtcIso(payInfo.pay_time ?? ord.create_time);
    const isPaid = Boolean(payInfo.pay_time) && status !== 10;
    const products = Array.isArray(detail.product_infos)
      ? (detail.product_infos as Array<Record<string, unknown>>)
      : [];

    const items = products.length > 0 ? products : [{}];
    items.forEach((p, idx) => {
      rowNo += 1;
      if (!orderId || !paidIso) return;
      const skuId = String(p.sku_id ?? p.product_id ?? `WX-SKU-${idx + 1}`);
      const fen = Number(p.real_price ?? (detail.price_info as Record<string, unknown> | undefined)?.order_price);
      out.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId,
        subOrderId: `${orderId}_${skuId}`,
        sku: skuId,
        productName: String(p.title ?? '(未填商品名称)'),
        paidAtRaw: String(payInfo.pay_time ?? ''),
        paidAtUtc: paidIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: isPaid ? 'paid' : String(status),
        isPaid,
        amount: Number.isFinite(fen) ? Number((fen / 100).toFixed(2)) : null,
        currency: 'CNY',
        batchId,
        sourceRowNo: rowNo,
        dataOrigin,
        platformMeta: {
          tradeStatus: String(status),
          tradeStatusLabel:
            status === 20 ? '待发货' : status === 30 ? '待收货' : status === 100 ? '已完成' : status === 200 ? '取消/全退' : `状态${status}`,
          consignTime: (detail.delivery_info as Record<string, unknown> | undefined)?.delivery_time
            ? secToUtcIso((detail.delivery_info as Record<string, unknown>).delivery_time)
            : null,
          isConsigned: Boolean((detail.delivery_info as Record<string, unknown> | undefined)?.delivery_time),
        },
      });
    });
  }
  return out;
}

export function normalizeWeixinRefunds(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): { refunds: RefundEvent[]; warnings: string[] } {
  const list = Array.isArray(payload.after_sale_orders)
    ? (payload.after_sale_orders as Array<Record<string, unknown>>)
    : [];
  const warnings = [
    '微信小店订单/售后列表仅返回 ID 与 next_key 游标，正式全量同步须逐单调用详情接口补全（受 7 天 / 24 小时查询窗约束）。',
  ];
  const refunds: RefundEvent[] = [];

  list.forEach((rf, idx) => {
    const orderId = String(rf.order_id ?? '');
    const prod = (rf.product_info ?? {}) as Record<string, unknown>;
    const status = String(rf.status ?? '');
    const type = String(rf.type ?? 'REFUND'); // REFUND / RETURN
    const refundInfo = (rf.refund_info ?? {}) as Record<string, unknown>;
    let outcome: RefundOutcome = 'PENDING';
    if (status === 'MERCHANT_REFUND_SUCCESS' || status === 'USER_WAIT_CONFIRM_EXTRA_SERVICE') outcome = 'SUCCEEDED';
    else if (status === 'USER_CANCELD' || status === 'MERCHANT_TIMEOUT_CANCELD') outcome = 'CANCELLED';
    else if (status === 'MERCHANT_REJECT_REFUND' || status === 'MERCHANT_REJECT_RETURN') outcome = 'REJECTED';

    const finishIso = secToUtcIso(rf.update_time ?? rf.finish_time);
    const fen = Number(refundInfo.amount);
    refunds.push({
      shopId: shop.id,
      platform: shop.platform,
      site: shop.site,
      orderId,
      subOrderId: prod.sku_id ? `${orderId}_${String(prod.sku_id)}` : orderId,
      refundId: String(rf.after_sale_order_id ?? `WX-AF-${idx + 1}`),
      refundStatusRaw: status,
      refundOutcome: outcome,
      refundSuccessAtRaw: String(rf.finish_time ?? rf.update_time ?? ''),
      refundSuccessAtUtc: outcome === 'SUCCEEDED' ? finishIso : null,
      sourceTimezone: 'Asia/Shanghai',
      refundAmount: Number.isFinite(fen) ? Number((fen / 100).toFixed(2)) : null,
      currency: 'CNY',
      refundReason: String(rf.reason_text ?? rf.reason ?? ''),
      isPartial: false,
      isShippingOnly: false,
      batchId,
      sourceRowNo: idx + 2,
      dataOrigin,
      platformMeta: {
        hasGoodReturn: type === 'RETURN',
        refundTypeLabel: type === 'RETURN' ? '退货退款' : '仅退款',
        refundPhase: type === 'RETURN' ? 'aftersale' : 'onsale',
        needsSellerAction: status === 'MERCHANT_PROCESSING' || status === 'MERCHANT_WAIT_RECEIPT',
        csStatus: rf.complaint_id ? 2 : 1,
        goodStatus: type === 'RETURN' ? 'BUYER_RETURNED_GOODS' : 'BUYER_NOT_RECEIVED',
      },
    });
  });

  return { refunds, warnings };
}
