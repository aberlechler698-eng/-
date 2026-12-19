import { DataOrigin, OrderLine, parseTimestampToUtc, RefundEvent, RefundOutcome, Shop } from '@inspector/core-engine';
import {
  canonicalizeSignValue,
  DomesticApiError,
  DomesticConfigError,
  DomesticCredentials,
  FetchLike,
  formatBeijingTime,
  md5Upper,
  stableJsonStringify,
} from './common.js';
import { createResilientFetch, ResilientFetchOptions } from './resilience.js';

/**
 * 京东 JOS / POP 开放平台只读客户端（移植自 MIT 开源项目 TonyWang-hub/mcp-cn-commerce）
 */
export const JD_BASE_URL = 'https://api.jd.com/routerjson';

export class JdJosClient {
  private readonly fetchImpl: FetchLike;
  public readonly baseUrl: string;

  constructor(
    private readonly creds: DomesticCredentials,
    options?: { fetchImpl?: FetchLike; baseUrl?: string; resilient?: Partial<ResilientFetchOptions> },
  ) {
    this.fetchImpl = createResilientFetch({
      platform: 'jd',
      fetchImpl: options?.fetchImpl,
      ...options?.resilient,
    });
    this.baseUrl = options?.baseUrl ?? JD_BASE_URL;
  }

  /**
   * JOS MD5 签名：除 sign 外全部参数按 key 排序拼接，首尾加 app_secret，取大写 MD5。
   */
  signParams(params: Record<string, unknown>): string {
    const body = Object.entries(params)
      .filter(([k]) => k !== 'sign')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}${canonicalizeSignValue(v)}`)
      .join('');
    return md5Upper(`${this.creds.appSecret}${body}${this.creds.appSecret}`);
  }

  buildSignedForm(apiMethod: string, bizParams: Record<string, unknown>, timestampOverride?: string): Record<string, string> {
    const missing: string[] = [];
    if (!this.creds.appKey) missing.push('appKey');
    if (!this.creds.appSecret) missing.push('appSecret');
    if (!this.creds.accessToken) missing.push('accessToken');
    if (missing.length > 0) {
      throw new DomesticConfigError('jd', missing);
    }

    const form: Record<string, string> = {
      method: apiMethod,
      app_key: this.creds.appKey,
      access_token: this.creds.accessToken,
      timestamp: timestampOverride ?? formatBeijingTime(),
      v: '2.0',
      '360buy_param_json': stableJsonStringify(bizParams),
    };
    form.sign = this.signParams(form);
    return form;
  }

  async call(apiMethod: string, bizParams: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (apiMethod === 'jingdong.pop.order.search') {
      const s = String(bizParams.start_date ?? '');
      const e = String(bizParams.end_date ?? '');
      const diffMs = Date.parse(e.replace(' ', 'T') + '+08:00') - Date.parse(s.replace(' ', 'T') + '+08:00');
      if (!(diffMs > 0 && diffMs <= 31 * 86400 * 1000)) {
        throw new Error('京东 POP 订单查询窗口必须大于 0 且不超过 1 个自然月');
      }
    }

    const form = this.buildSignedForm(apiMethod, bizParams);
    const resp = await this.fetchImpl(this.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: new URLSearchParams(form).toString(),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (payload.error_response && typeof payload.error_response === 'object') {
      const err = payload.error_response as Record<string, unknown>;
      throw new DomesticApiError('jd', String(err.code ?? -1), String(err.zh_desc ?? err.msg ?? 'JD API 错误'));
    }
    if (payload.code && String(payload.code) !== '0') {
      throw new DomesticApiError('jd', String(payload.code), String(payload.errorMessage ?? payload.msg ?? 'JD 错误'));
    }
    return payload;
  }

  async getShopInfo() {
    return this.call('jingdong.vender.shop.query', {});
  }

  async getOrderList(startBeijing: string, endBeijing: string, page = 1, pageSize = 100) {
    return this.call('jingdong.pop.order.search', {
      start_date: startBeijing,
      end_date: endBeijing,
      page: String(page),
      page_size: String(pageSize),
      order_state: 'ALL',
      source_id: this.creds.sourceId || 'JOS',
      optional_fields: 'orderId,orderState,orderPayment,paymentConfirmTime,orderStartTime,itemInfoList',
      dateType: 1,
      sortType: 1,
    });
  }

  async getAfterSaleList(applyBegin: string, applyEnd: string, pageNumber = 1, pageSize = 50) {
    return this.call('jingdong.asc.serviceAndRefund.view', {
      applyTimeBegin: applyBegin,
      applyTimeEnd: applyEnd,
      pageNumber,
      pageSize,
    });
  }
}

export function normalizeJdOrders(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): OrderLine[] {
  const wrap = payload.jingdong_pop_order_search_responce as Record<string, unknown> | undefined;
  const searchResult = (wrap?.searchorderinfo_result ?? wrap) as Record<string, unknown> | undefined;
  const list = Array.isArray(searchResult?.orderInfoList)
    ? (searchResult!.orderInfoList as Array<Record<string, unknown>>)
    : [];

  const out: OrderLine[] = [];
  let rowNo = 1;

  for (const ord of list) {
    const orderId = String(ord.orderId ?? '');
    const payRaw = String(ord.paymentConfirmTime ?? ord.orderStartTime ?? '');
    const state = String(ord.orderState ?? '');
    const isPaid = Boolean(ord.paymentConfirmTime) && state !== 'NOT_PAY';
    const parsedPay = payRaw ? parseTimestampToUtc(payRaw, 'Asia/Shanghai', shop.reportTimezone) : null;

    const items = Array.isArray(ord.itemInfoList) ? (ord.itemInfoList as Array<Record<string, unknown>>) : [ord];
    for (let i = 0; i < items.length; i++) {
      rowNo += 1;
      const item = items[i];
      if (!orderId || !parsedPay?.ok) continue;
      const skuId = String(item.skuId ?? item.outerSkuId ?? `ITEM-${i + 1}`);
      const subOrderId = `${orderId}_${skuId}`;
      const amountNum = Number(item.jdPrice ?? ord.orderPayment);
      out.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId,
        subOrderId,
        sku: skuId,
        productName: String(item.skuName ?? '(未填商品名称)'),
        paidAtRaw: payRaw,
        paidAtUtc: parsedPay.utcIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: isPaid ? 'paid' : state,
        isPaid,
        amount: Number.isFinite(amountNum) ? amountNum : null,
        currency: 'CNY',
        batchId,
        sourceRowNo: rowNo,
        dataOrigin,
      });
    }
  }
  return out;
}

export function normalizeJdAfterSales(
  payload: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): { refunds: RefundEvent[]; warnings: string[] } {
  const wrap = payload.jingdong_asc_serviceAndRefund_view_responce as Record<string, unknown> | undefined;
  const pageResult = (wrap?.pageResult ?? wrap) as Record<string, unknown> | undefined;
  const rows = Array.isArray(pageResult?.data) ? (pageResult!.data as Array<Record<string, unknown>>) : [];

  const warnings = [
    '京东 jingdong.asc.serviceAndRefund.view 不包含未发货取消订单的退款，正式核对需补充取消退款对账。',
  ];
  const refunds: RefundEvent[] = [];

  rows.forEach((row, idx) => {
    const bill = (row.sameOrderServiceBill ?? {}) as Record<string, unknown>;
    const orderId = String(bill.orderId ?? '');
    const skuId = String(bill.skuId ?? row.skuId ?? '');
    const statusNum = Number(row.status ?? 0);
    const completeTimeRaw = String(row.completeTime ?? '');
    const parsedComplete = completeTimeRaw
      ? parseTimestampToUtc(completeTimeRaw, 'Asia/Shanghai', shop.reportTimezone)
      : null;

    let outcome: RefundOutcome = 'PENDING';
    if (completeTimeRaw && parsedComplete?.ok && (statusNum === 10 || statusNum === 60 || row.afsRefundId)) {
      outcome = 'SUCCEEDED';
    } else if (statusNum === 40 || statusNum === 50) {
      outcome = 'CANCELLED';
    }

    const amountNum = Number(row.refundAmount ?? row.actualRefundAmount);
    refunds.push({
      shopId: shop.id,
      platform: shop.platform,
      site: shop.site,
      orderId,
      subOrderId: skuId ? `${orderId}_${skuId}` : orderId,
      refundId: String(row.afsRefundId ?? bill.serviceId ?? `JD-AFS-${idx + 1}`),
      refundStatusRaw: `status=${statusNum}`,
      refundOutcome: outcome,
      refundSuccessAtRaw: completeTimeRaw,
      refundSuccessAtUtc: outcome === 'SUCCEEDED' && parsedComplete?.ok ? parsedComplete.utcIso : null,
      sourceTimezone: 'Asia/Shanghai',
      refundAmount: Number.isFinite(amountNum) ? amountNum : null,
      currency: 'CNY',
      refundReason: String(row.questionDesc ?? bill.customerExpect ?? ''),
      isPartial: false,
      isShippingOnly: false,
      batchId,
      sourceRowNo: idx + 2,
      dataOrigin,
    });
  });

  return { refunds, warnings };
}
