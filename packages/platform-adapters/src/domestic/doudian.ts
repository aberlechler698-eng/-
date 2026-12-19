import { DataOrigin, OrderLine, RefundEvent, RefundOutcome, Shop } from '@inspector/core-engine';
import { DateTime } from 'luxon';
import {
  DomesticApiError,
  DomesticConfigError,
  DomesticCredentials,
  FetchLike,
  hmacSha256Hex,
  stableJsonStringify,
  toUnixSeconds,
} from './common.js';
import { createResilientFetch, ResilientFetchOptions } from './resilience.js';

/**
 * 抖店（抖音电商）HMAC-SHA256 客户端（移植自 MIT 开源项目 TonyWang-hub/mcp-cn-commerce）
 * 官方协议：https://op.jinritemai.com/docs/guide-docs/10/23
 */
export const DOUDIAN_BASE_URL = 'https://openapi-fxg.jinritemai.com/';

export class DoudianClient {
  private readonly fetchImpl: FetchLike;
  public readonly baseUrl: string;

  constructor(
    private readonly creds: DomesticCredentials,
    options?: { fetchImpl?: FetchLike; baseUrl?: string; resilient?: Partial<ResilientFetchOptions> },
  ) {
    this.fetchImpl = createResilientFetch({
      platform: 'doudian',
      fetchImpl: options?.fetchImpl,
      ...options?.resilient,
    });
    this.baseUrl = options?.baseUrl ?? DOUDIAN_BASE_URL;
  }

  /**
   * 递归按 key 排序并保持紧凑 JSON，用于抖店 param_json 签名与请求体一致。
   */
  static serializeBusiness(params: Record<string, unknown>): string {
    return stableJsonStringify(params);
  }

  /**
   * 抖店固定五字段签名：app_secret + app_key + method + param_json + timestamp + v + app_secret，HMAC-SHA256 十六进制小写。
   */
  signParams(params: {
    app_key: string;
    method: string;
    param_json: string;
    timestamp: string;
    v: string;
  }): string {
    const raw =
      this.creds.appSecret +
      `app_key${params.app_key}` +
      `method${params.method}` +
      `param_json${params.param_json}` +
      `timestamp${params.timestamp}` +
      `v${params.v}` +
      this.creds.appSecret;
    return hmacSha256Hex(this.creds.appSecret, raw);
  }

  buildSignedRequest(path: string, bizParams: Record<string, unknown>, timestampOverride?: string) {
    const missing: string[] = [];
    if (!this.creds.appKey) missing.push('appKey');
    if (!this.creds.appSecret) missing.push('appSecret');
    if (!this.creds.accessToken) missing.push('accessToken');
    if (!this.creds.shopId) missing.push('shopId');
    if (missing.length > 0) {
      throw new DomesticConfigError('doudian', missing);
    }

    const cleanPath = path.replace(/^\/+/, '');
    const apiMethod = cleanPath.replace(/\//g, '.');
    const paramJson = DoudianClient.serializeBusiness(bizParams);
    const timestamp = timestampOverride ?? String(Math.floor(Date.now() / 1000));
    const v = '2';
    const sign = this.signParams({
      app_key: this.creds.appKey,
      method: apiMethod,
      param_json: paramJson,
      timestamp,
      v,
    });

    const query: Record<string, string> = {
      app_key: this.creds.appKey,
      method: apiMethod,
      timestamp,
      v,
      sign_method: 'hmac-sha256',
      access_token: this.creds.accessToken,
      sign,
    };

    return {
      url: `${this.baseUrl.replace(/\/+$/, '')}/${cleanPath}?${new URLSearchParams(query).toString()}`,
      query,
      paramJson,
    };
  }

  async request(path: string, bizParams: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const cleanPath = path.replace(/^\/+/, '');
    if (cleanPath === 'afterSale/List') {
      const page = Number(bizParams.page ?? 0);
      const size = Number(bizParams.size ?? 10);
      if (page < 0 || size < 1 || size > 100) {
        throw new Error('抖店 afterSale/List 要求 page >= 0 且 size 在 1..100 之间');
      }
      if (page * size > 50000) {
        throw new Error('抖店 afterSale/List 上限为 page * size <= 50000，请拆分时间窗口');
      }
    }

    const { url, paramJson } = this.buildSignedRequest(cleanPath, bizParams);
    const resp = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: paramJson,
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    const code = payload.code ?? 10000;
    if (String(code) !== '10000') {
      throw new DomesticApiError(
        'doudian',
        String(code),
        String(payload.msg ?? '抖店接口错误'),
        payload.sub_code ? String(payload.sub_code) : undefined,
        payload.sub_msg ? String(payload.sub_msg) : undefined,
      );
    }
    return (payload.data as Record<string, unknown>) ?? payload;
  }

  async getOrderList(startIso: string, endIso: string, page = 0, size = 100) {
    if (page < 0 || size < 1 || size > 100) {
      throw new Error('抖店 order/searchList 要求 page >= 0 且 size 在 1..100');
    }
    return this.request('order/searchList', {
      create_time_start: toUnixSeconds(startIso),
      create_time_end: toUnixSeconds(endIso),
      page,
      size,
    });
  }

  async getRefundList(startIso: string, endIso: string, page = 0, size = 100) {
    return this.request('afterSale/List', {
      start_time: toUnixSeconds(startIso),
      end_time: toUnixSeconds(endIso),
      page,
      size,
    });
  }

  async getRefundDetail(afterSaleId: string) {
    return this.request('afterSale/Detail', { after_sale_id: afterSaleId });
  }
}

function secondsToUtcIso(sec: unknown): string | null {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  return DateTime.fromSeconds(n, { zone: 'UTC' }).toISO();
}

export function normalizeDoudianOrders(
  data: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): OrderLine[] {
  const list = Array.isArray(data.shop_order_list) ? (data.shop_order_list as Array<Record<string, unknown>>) : [];
  const out: OrderLine[] = [];
  let rowNo = 1;

  for (const ord of list) {
    const orderId = String(ord.order_id ?? '');
    const payTimeSec = Number(ord.pay_time ?? 0);
    const paidIso = secondsToUtcIso(payTimeSec);
    const statusCode = Number(ord.order_status ?? 0);
    // 抖店状态：1 待支付；105/2/101/3/5/4(若已支付后取消) 以 pay_time > 0 为已支付依据
    const isPaid = payTimeSec > 0 && statusCode !== 1;
    const skuOrders = Array.isArray(ord.sku_order_list)
      ? (ord.sku_order_list as Array<Record<string, unknown>>)
      : [ord];

    for (const skuItem of skuOrders) {
      rowNo += 1;
      const subId = String(skuItem.order_id ?? orderId);
      if (!subId || !paidIso) continue;
      const fen = Number(skuItem.pay_amount ?? ord.pay_amount);
      out.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId,
        subOrderId: subId,
        sku: String(skuItem.code || skuItem.sku_id || skuItem.product_id || '(未填SKU)'),
        productName: String(skuItem.product_name || '(未填商品名称)'),
        paidAtRaw: String(payTimeSec),
        paidAtUtc: paidIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: isPaid ? 'paid' : String(statusCode),
        isPaid,
        amount: Number.isFinite(fen) ? Number((fen / 100).toFixed(2)) : null,
        currency: 'CNY',
        batchId,
        sourceRowNo: rowNo,
        dataOrigin,
      });
    }
  }
  return out;
}

export function normalizeDoudianRefunds(
  data: Record<string, unknown>,
  shop: Shop,
  batchId: string,
  dataOrigin: DataOrigin,
): { refunds: RefundEvent[]; warnings: string[] } {
  const items = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
  const warnings: string[] = [];
  const out: RefundEvent[] = [];

  items.forEach((item, idx) => {
    const info = (item.aftersale_info ?? {}) as Record<string, unknown>;
    const ordInfo = (item.order_info ?? {}) as Record<string, unknown>;
    const refundStatus = Number(info.refund_status ?? 0);
    const afterSaleStatus = Number(info.aftersale_status ?? 0);

    // 抖店：refund_status=3 表示退款成功；aftersale_status=12/27 常见已完成；拒退/关闭分开映射
    let outcome: RefundOutcome = 'PENDING';
    if (refundStatus === 3 || afterSaleStatus === 12) {
      outcome = 'SUCCEEDED';
    } else if (afterSaleStatus === 28 || afterSaleStatus === 14) {
      outcome = 'CANCELLED';
    } else if (afterSaleStatus === 27 || refundStatus === 4) {
      outcome = 'REJECTED';
    }

    const completedSec = info.refund_success_time ?? info.status_deadline ?? null;
    const completedIso = secondsToUtcIso(completedSec);
    if (outcome === 'SUCCEEDED' && !completedIso) {
      warnings.push(
        `抖店售后单 ${String(info.aftersale_id ?? idx)} 缺少明确退款成功时刻（列表接口不保证返回），需调 afterSale/Detail 补全。`,
      );
    }

    const fen = Number(info.actual_refund_amount ?? info.refund_amount);
    out.push({
      shopId: shop.id,
      platform: shop.platform,
      site: shop.site,
      orderId: String(ordInfo.shop_order_id ?? ''),
      subOrderId: String(ordInfo.sku_order_id ?? ordInfo.shop_order_id ?? ''),
      refundId: String(info.aftersale_id ?? `DY-RF-${idx + 1}`),
      refundStatusRaw: `refund_status=${refundStatus},aftersale_status=${afterSaleStatus}`,
      refundOutcome: outcome,
      refundSuccessAtRaw: completedSec ? String(completedSec) : '',
      refundSuccessAtUtc: outcome === 'SUCCEEDED' ? completedIso : null,
      sourceTimezone: 'Asia/Shanghai',
      refundAmount: Number.isFinite(fen) ? Number((fen / 100).toFixed(2)) : null,
      currency: 'CNY',
      refundReason: String(info.reason_text ?? info.reason ?? ''),
      isPartial: false,
      isShippingOnly: false,
      batchId,
      sourceRowNo: idx + 2,
      dataOrigin,
    });
  });

  return { refunds: out, warnings };
}
