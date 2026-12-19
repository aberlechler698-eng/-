import { DateTime } from 'luxon';
import { DataOrigin, OrderLine, RefundEvent, Shop } from '@inspector/core-engine';
import {
  DomesticCredentials,
  DomesticPlatformId,
  FetchLike,
  formatBeijingTime,
  getDomesticSpec,
} from './common.js';
import { buildQianniuShopSummary, QianniuShopSummary } from './qianniu.js';
import { buildPlatformShopSummary, PlatformShopSummary } from './platform-summary.js';
import {
  normalizeTaobaoOrders,
  normalizeTaobaoRefundsWithWarnings,
  TaobaoTopClient,
} from './taobao.js';
import { DoudianClient, normalizeDoudianOrders, normalizeDoudianRefunds } from './doudian.js';
import { JdJosClient, normalizeJdAfterSales, normalizeJdOrders } from './jd.js';
import {
  normalizePddOrders,
  normalizePddRefunds,
  normalizeWeixinOrders,
  normalizeWeixinRefunds,
  normalizeXhsOrders,
  normalizeXhsRefunds,
  PinduoduoClient,
  WeixinStoreClient,
  XiaohongshuClient,
} from './other-platforms.js';

export type TaobaoFetchStrategy = 'sold' | 'increment_sliced';

export interface DomesticSyncResult {
  platform: DomesticPlatformId;
  mode: 'LIVE' | 'CONTRACT_MOCK';
  dataOrigin: DataOrigin;
  coverageStartUtc: string;
  coverageEndUtc: string;
  orders: OrderLine[];
  refunds: RefundEvent[];
  warnings: string[];
  signedPreview?: {
    gatewayUrl: string;
    method: string;
    signatureSample: string;
  };
  syncMeta?: {
    strategy: string;
    pagesFetched: number;
    slices?: number;
    truncated: boolean;
  };
  qianniuSummary?: QianniuShopSummary;
  platformSummary?: PlatformShopSummary;
}

export interface DomesticConnectionTestResult {
  ok: boolean;
  platform: DomesticPlatformId;
  mode: 'DRY_RUN_SIGN' | 'LIVE_CALL';
  gatewayUrl: string;
  methodTested: string;
  signaturePreview: string;
  message: string;
  rawSnippet?: string;
}

/**
 * 签名验算（不发外网请求）或实网连通测试（向真实国内电商网关发只读探活请求）
 */
export async function testDomesticConnection(params: {
  platform: DomesticPlatformId;
  creds: DomesticCredentials;
  mode: 'DRY_RUN_SIGN' | 'LIVE_CALL';
  fetchImpl?: FetchLike;
}): Promise<DomesticConnectionTestResult> {
  const { platform, creds, mode, fetchImpl } = params;
  const spec = getDomesticSpec(platform);
  const fixedTs = formatBeijingTime();

  try {
    if (platform === 'taobao') {
      const client = new TaobaoTopClient(creds, { fetchImpl });
      const query = client.buildSignedQuery('taobao.shop.seller.get', { fields: 'sid,title,nick' }, fixedTs);
      if (mode === 'DRY_RUN_SIGN') {
        return {
          ok: true,
          platform,
          mode,
          gatewayUrl: spec.gatewayUrl,
          methodTested: 'taobao.shop.seller.get',
          signaturePreview: `sign=${query.sign} (sign_method=md5, timestamp=${query.timestamp})`,
          message: '千牛/淘宝 TOP 参数校验、PII 黑名单检查与 MD5 签名生成通过（未发外网请求）。',
        };
      }
      const res = await client.getShopInfo();
      return {
        ok: true,
        platform,
        mode,
        gatewayUrl: spec.gatewayUrl,
        methodTested: 'taobao.shop.seller.get',
        signaturePreview: `sign=${query.sign}`,
        message: '千牛/淘宝开放平台实网只读连通成功！',
        rawSnippet: JSON.stringify(res).slice(0, 300),
      };
    }

    if (platform === 'doudian') {
      const client = new DoudianClient(creds, { fetchImpl });
      const endSec = Math.floor(Date.now() / 1000);
      const startSec = endSec - 3600;
      const req = client.buildSignedRequest('order/searchList', {
        create_time_start: startSec,
        create_time_end: endSec,
        page: 0,
        size: 1,
      });
      if (mode === 'DRY_RUN_SIGN') {
        return {
          ok: true,
          platform,
          mode,
          gatewayUrl: spec.gatewayUrl,
          methodTested: 'order/searchList',
          signaturePreview: `sign=${req.query.sign} (hmac-sha256, param_json=${req.paramJson})`,
          message: '抖店 HMAC-SHA256 签名与递归排序 JSON 序列化校验通过（未发外网请求）。',
        };
      }
      const res = await client.request('order/searchList', {
        create_time_start: startSec,
        create_time_end: endSec,
        page: 0,
        size: 1,
      });
      return {
        ok: true,
        platform,
        mode,
        gatewayUrl: spec.gatewayUrl,
        methodTested: 'order/searchList',
        signaturePreview: `sign=${req.query.sign}`,
        message: '抖店开放平台实网只读连通成功！',
        rawSnippet: JSON.stringify(res).slice(0, 300),
      };
    }

    if (platform === 'jd') {
      const client = new JdJosClient(creds, { fetchImpl });
      const form = client.buildSignedForm('jingdong.vender.shop.query', {}, fixedTs);
      if (mode === 'DRY_RUN_SIGN') {
        return {
          ok: true,
          platform,
          mode,
          gatewayUrl: spec.gatewayUrl,
          methodTested: 'jingdong.vender.shop.query',
          signaturePreview: `sign=${form.sign} (360buy_param_json=${form['360buy_param_json']})`,
          message: '京东 JOS 参数封装与 MD5 签名校验通过（未发外网请求）。',
        };
      }
      const res = await client.getShopInfo();
      return {
        ok: true,
        platform,
        mode,
        gatewayUrl: spec.gatewayUrl,
        methodTested: 'jingdong.vender.shop.query',
        signaturePreview: `sign=${form.sign}`,
        message: '京东 JOS 实网只读连通成功！',
        rawSnippet: JSON.stringify(res).slice(0, 300),
      };
    }

    if (platform === 'pinduoduo') {
      const client = new PinduoduoClient(creds, { fetchImpl });
      const form = client.buildSignedForm('pdd.goods.list.get', { page: '1', page_size: '1' });
      if (mode === 'DRY_RUN_SIGN') {
        return {
          ok: true,
          platform,
          mode,
          gatewayUrl: spec.gatewayUrl,
          methodTested: 'pdd.goods.list.get',
          signaturePreview: `sign=${form.sign} (timestamp=${form.timestamp})`,
          message: '拼多多公共协议与 MD5 签名校验通过（注：订单/售后完整字段仍需开发者登录后核实）。',
        };
      }
      const res = await client.getGoodsList(1, 1);
      return {
        ok: true,
        platform,
        mode,
        gatewayUrl: spec.gatewayUrl,
        methodTested: 'pdd.goods.list.get',
        signaturePreview: `sign=${form.sign}`,
        message: '拼多多开放平台实网只读连通成功！',
        rawSnippet: JSON.stringify(res).slice(0, 300),
      };
    }

    if (platform === 'xiaohongshu') {
      const client = new XiaohongshuClient(creds, { fetchImpl });
      const body = client.buildSignedBody('order.getOrderList', {
        startTime: Math.floor(Date.now() / 1000) - 3600,
        endTime: Math.floor(Date.now() / 1000),
        timeType: 1,
        pageNo: 1,
        pageSize: 10,
      });
      if (mode === 'DRY_RUN_SIGN') {
        return {
          ok: true,
          platform,
          mode,
          gatewayUrl: spec.gatewayUrl,
          methodTested: 'order.getOrderList',
          signaturePreview: `sign=${body.sign} (仅系统字段小写 MD5)`,
          message: '小红书 OAuth v2 签名与请求体校验通过（未发外网请求）。',
        };
      }
      const res = await client.call('order.getOrderList', {
        startTime: Math.floor(Date.now() / 1000) - 3600,
        endTime: Math.floor(Date.now() / 1000),
        timeType: 1,
        pageNo: 1,
        pageSize: 10,
      });
      return {
        ok: true,
        platform,
        mode,
        gatewayUrl: spec.gatewayUrl,
        methodTested: 'order.getOrderList',
        signaturePreview: `sign=${body.sign}`,
        message: '小红书开放平台实网只读连通成功！',
        rawSnippet: JSON.stringify(res).slice(0, 300),
      };
    }

    // weixin_store
    const client = new WeixinStoreClient(creds, { fetchImpl });
    if (mode === 'DRY_RUN_SIGN') {
      const modeName = creds.tokenMode ?? (creds.accessToken ? 'static' : 'managed');
      if (modeName === 'static' && !creds.accessToken) {
        throw new Error('微信小店 static 模式必须提供 accessToken');
      }
      if (modeName === 'managed' && (!creds.appKey || !creds.appSecret)) {
        throw new Error('微信小店 managed 模式必须提供 appKey (appid) 与 appSecret');
      }
      return {
        ok: true,
        platform,
        mode,
        gatewayUrl: spec.gatewayUrl,
        methodTested: 'GET /channels/ec/basics/info/get',
        signaturePreview: `无需单次签名（tokenMode=${modeName}）`,
        message: '微信小店 OAuth2 配置校验通过（未发外网请求）。',
      };
    }
    const res = await client.getShopInfo();
    return {
      ok: true,
      platform,
      mode,
      gatewayUrl: spec.gatewayUrl,
      methodTested: 'GET /channels/ec/basics/info/get',
      signaturePreview: 'access_token query',
      message: '微信小店实网只读连通成功！',
      rawSnippet: JSON.stringify(res).slice(0, 300),
    };
  } catch (err) {
    return {
      ok: false,
      platform,
      mode,
      gatewayUrl: spec.gatewayUrl,
      methodTested: spec.orderEndpoints[0] ?? '',
      signaturePreview: '',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 构造符合真实官方响应契约的模拟 JSON 报文，走与实网完全一致的归一化管线（明确标为 DEMO，绝不冒充真店实测）。
 * 淘宝/千牛回放严格保持 120/3 与 120/9 的 168h 回归断言口径，并附带完整千牛业务字段。
 */
function buildContractMockPayloads(
  platform: DomesticPlatformId,
  options?: { includeQianniuWorkflowStates?: boolean },
): {
  ordersPayload: Record<string, unknown>;
  refundsPayload: Record<string, unknown>;
  coverageStartUtc: string;
  coverageEndUtc: string;
} {
  const coverageStartUtc = '2026-12-01T00:00:00.000Z';
  const coverageEndUtc = '2026-12-22T00:00:00.000Z';

  if (platform === 'taobao') {
    const trades: Array<Record<string, unknown>> = [];
    const refunds: Array<Record<string, unknown>> = [];

    // 上批 120 单（3 笔 168h 退款 = 2.5%），本批 120 单（9 笔 168h 退款 = 7.5%，+5pp 触发！）
    for (let i = 1; i <= 120; i++) {
      const paidDt = DateTime.fromISO('2026-12-02T10:00:00+08:00').plus({ days: i % 6 });
      const tid = `20261201P${String(i).padStart(4, '0')}`;
      const oid = `${tid}01`;
      const isRefunded = i <= 3;
      const isUnshipped = !isRefunded && i % 18 === 0;
      const isShipped = !isRefunded && !isUnshipped && i % 7 === 0;
      const status = isRefunded
        ? 'TRADE_CLOSED'
        : isUnshipped
          ? 'WAIT_SELLER_SEND_GOODS'
          : isShipped
            ? 'WAIT_BUYER_CONFIRM_GOODS'
            : 'TRADE_FINISHED';
      const consignTime = isUnshipped || i === 1 ? '' : paidDt.plus({ hours: 10 }).toFormat('yyyy-MM-dd HH:mm:ss');
      trades.push({
        tid,
        status,
        payment: i <= 40 ? '129.00' : '39.00',
        pay_time: paidDt.toFormat('yyyy-MM-dd HH:mm:ss'),
        consign_time: consignTime,
        seller_nick: '官方旗舰店测试账号',
        orders: {
          order: [
            {
              oid,
              outer_sku_id: i <= 40 ? 'TB-SKU-HEATER' : 'TB-SKU-CORD',
              title: i <= 40 ? '桌面暖风机（国标220V）' : '加粗电源线配件',
              sku_properties_name: i <= 40 ? '颜色分类:米白色;功率:1200W' : '长度:2米;规格:国标三插',
              num: 1,
              payment: i <= 40 ? '129.00' : '39.00',
              status,
              refund_status: isRefunded ? 'SUCCESS' : 'NO_REFUND',
              refund_id: isRefunded ? `TBRF-P-${i}` : undefined,
            },
          ],
        },
      });
      if (isRefunded) {
        const beforeShip = !consignTime;
        refunds.push({
          refund_id: `TBRF-P-${i}`,
          tid,
          oid,
          status: 'SUCCESS',
          order_status: status,
          refund_phase: beforeShip ? 'onsale' : 'aftersale',
          has_good_return: !beforeShip,
          good_status: beforeShip ? 'BUYER_NOT_RECEIVED' : 'BUYER_RETURNED_GOODS',
          cs_status: 1,
          refund_fee: '129.00',
          created: paidDt.plus({ hours: 12 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          modified: paidDt.plus({ hours: 40 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          end_time: paidDt.plus({ hours: 40 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          reason: beforeShip ? '拍错/多拍/不想要' : '7天无理由退货',
          company_name: beforeShip ? '' : '顺丰速运',
          sid: beforeShip ? '' : `SF10000${i}`,
        });
      }
    }

    for (let i = 1; i <= 120; i++) {
      const paidDt = DateTime.fromISO('2026-12-09T10:00:00+08:00').plus({ days: i % 6 });
      const tid = `20261208C${String(i).padStart(4, '0')}`;
      const oid = `${tid}01`;
      const isHotSku = i <= 35;
      const shouldRefund = (isHotSku && i <= 7) || (!isHotSku && i <= 37);
      const isPendingShip = !shouldRefund && i % 10 === 0;
      const isShipped = !shouldRefund && !isPendingShip && i % 5 === 0;
      const status = shouldRefund
        ? 'TRADE_CLOSED'
        : isPendingShip
          ? 'WAIT_SELLER_SEND_GOODS'
          : isShipped
            ? 'WAIT_BUYER_CONFIRM_GOODS'
            : 'TRADE_FINISHED';
      const consignTime =
        isPendingShip || (shouldRefund && i === 36)
          ? ''
          : paidDt.plus({ hours: 8 }).toFormat('yyyy-MM-dd HH:mm:ss');

      trades.push({
        tid,
        status,
        payment: isHotSku ? '129.00' : '39.00',
        pay_time: paidDt.toFormat('yyyy-MM-dd HH:mm:ss'),
        consign_time: consignTime,
        seller_nick: '官方旗舰店测试账号',
        orders: {
          order: [
            {
              oid,
              outer_sku_id: isHotSku ? 'TB-SKU-HEATER' : 'TB-SKU-CORD',
              title: isHotSku ? '桌面暖风机（国标220V）' : '加粗电源线配件',
              sku_properties_name: isHotSku ? '颜色分类:哑光白;功率:1200W' : '长度:2米;规格:国标三插',
              num: 1,
              payment: isHotSku ? '129.00' : '39.00',
              status,
              refund_status: shouldRefund ? 'SUCCESS' : 'NO_REFUND',
              refund_id: shouldRefund ? `TBRF-C-${i}` : undefined,
            },
          ],
        },
      });
      if (shouldRefund) {
        const beforeShip = !consignTime;
        const isAfterSale = i <= 4;
        refunds.push({
          refund_id: `TBRF-C-${i}`,
          tid,
          oid,
          status: 'SUCCESS',
          order_status: status,
          refund_phase: isAfterSale ? 'aftersale' : 'onsale',
          has_good_return: !beforeShip,
          good_status: beforeShip ? 'BUYER_NOT_RECEIVED' : 'BUYER_RETURNED_GOODS',
          cs_status: i === 2 ? 2 : 1,
          refund_fee: isHotSku ? '129.00' : '39.00',
          created: paidDt.plus({ hours: 14 + i }).toFormat('yyyy-MM-dd HH:mm:ss'),
          modified: paidDt.plus({ hours: 30 + i * 2 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          end_time: paidDt.plus({ hours: 30 + i * 2 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          reason: isHotSku ? '温控异响/通电不热' : '拍错规格',
          company_name: beforeShip ? '' : '中通快递',
          sid: beforeShip ? '' : `ZT78000${i}`,
        });
      }
    }

    // 可选注入千牛在途售后单（不进 168h 分子，仅用于千牛工作台协同演示）
    if (options?.includeQianniuWorkflowStates) {
      refunds.push(
        {
          refund_id: 'TBRF-WF-AGREE',
          tid: '20261208C0040',
          oid: '20261208C004001',
          status: 'WAIT_SELLER_AGREE',
          order_status: 'WAIT_SELLER_SEND_GOODS',
          refund_phase: 'onsale',
          has_good_return: false,
          good_status: 'BUYER_NOT_RECEIVED',
          cs_status: 1,
          refund_fee: '39.00',
          created: '2026-12-11 14:20:00',
          modified: '2026-12-11 14:20:00',
          reason: '收货地址填错，申请仅退款重拍',
        },
        {
          refund_id: 'TBRF-WF-RETURN',
          tid: '20261208C0010',
          oid: '20261208C001001',
          status: 'WAIT_BUYER_RETURN_GOODS',
          order_status: 'WAIT_BUYER_CONFIRM_GOODS',
          refund_phase: 'onsale',
          has_good_return: true,
          good_status: 'BUYER_RECEIVED',
          cs_status: 1,
          refund_fee: '129.00',
          created: '2026-12-12 09:00:00',
          modified: '2026-12-12 11:30:00',
          reason: '外观有轻微划痕',
        },
        {
          refund_id: 'TBRF-WF-CONFIRM',
          tid: '20261208C0011',
          oid: '20261208C001101',
          status: 'WAIT_SELLER_CONFIRM_GOODS',
          order_status: 'WAIT_BUYER_CONFIRM_GOODS',
          refund_phase: 'aftersale',
          has_good_return: true,
          good_status: 'BUYER_RETURNED_GOODS',
          cs_status: 2,
          refund_fee: '129.00',
          created: '2026-12-12 10:00:00',
          modified: '2026-12-14 08:30:00',
          good_return_time: '2026-12-13 18:00:00',
          company_name: '圆通速递',
          sid: 'YT90221100',
          reason: '温控异响/通电不热',
        },
      );
    }

    return {
      ordersPayload: { trades_sold_get_response: { total_results: trades.length, trades: { trade: trades } } },
      refundsPayload: { refunds_receive_get_response: { total_results: refunds.length, refunds: { refund: refunds } } },
      coverageStartUtc,
      coverageEndUtc,
    };
  }

  if (platform === 'doudian') {
    const shopOrderList: Array<Record<string, unknown>> = [];
    const items: Array<Record<string, unknown>> = [];
    for (let i = 1; i <= 110; i++) {
      const paidSec = Math.floor(DateTime.fromISO('2026-12-02T11:00:00+08:00').plus({ days: i % 6 }).toSeconds());
      const oid = `DY-P-${String(i).padStart(4, '0')}`;
      shopOrderList.push({
        order_id: oid,
        order_status: 5,
        pay_time: paidSec,
        pay_amount: 9900,
        sku_order_list: [
          {
            order_id: `${oid}-S1`,
            code: i <= 30 ? 'DY-SKU-COAT' : 'DY-SKU-SCARF',
            product_name: i <= 30 ? '加厚防风冲锋衣' : '羊绒围巾',
            pay_amount: i <= 30 ? 19900 : 6900,
          },
        ],
      });
      if (i <= 2) {
        items.push({
          aftersale_info: {
            aftersale_id: `DYAS-P-${i}`,
            refund_status: 3,
            aftersale_status: 12,
            actual_refund_amount: 19900,
            refund_success_time: paidSec + 48 * 3600,
            reason_text: '尺码偏小',
          },
          order_info: { shop_order_id: oid, sku_order_id: `${oid}-S1` },
        });
      }
    }
    for (let i = 1; i <= 110; i++) {
      const paidSec = Math.floor(DateTime.fromISO('2026-12-09T11:00:00+08:00').plus({ days: i % 6 }).toSeconds());
      const oid = `DY-C-${String(i).padStart(4, '0')}`;
      const isCoat = i <= 30;
      shopOrderList.push({
        order_id: oid,
        order_status: 5,
        pay_time: paidSec,
        pay_amount: isCoat ? 19900 : 6900,
        sku_order_list: [
          {
            order_id: `${oid}-S1`,
            code: isCoat ? 'DY-SKU-COAT' : 'DY-SKU-SCARF',
            product_name: isCoat ? '加厚防风冲锋衣' : '羊绒围巾',
            pay_amount: isCoat ? 19900 : 6900,
          },
        ],
      });
      const shouldRef = (isCoat && i <= 6) || (!isCoat && i <= 32);
      if (shouldRef) {
        items.push({
          aftersale_info: {
            aftersale_id: `DYAS-C-${i}`,
            refund_status: 3,
            aftersale_status: 12,
            actual_refund_amount: isCoat ? 19900 : 6900,
            refund_success_time: paidSec + 36 * 3600,
            reason_text: isCoat ? '拉链卡顿/袖口偏短' : '直播间拍错',
          },
          order_info: { shop_order_id: oid, sku_order_id: `${oid}-S1` },
        });
      }
    }
    return {
      ordersPayload: { total: shopOrderList.length, shop_order_list: shopOrderList },
      refundsPayload: { total: items.length, has_more: false, items },
      coverageStartUtc,
      coverageEndUtc,
    };
  }

  // 拼多多 PDD 契约回放
  if (platform === 'pinduoduo') {
    const orderList: Array<Record<string, unknown>> = [];
    const refundList: Array<Record<string, unknown>> = [];
    for (let i = 1; i <= 110; i++) {
      const paidDt = DateTime.fromISO('2026-12-02T10:00:00+08:00').plus({ days: i % 6 });
      const sn = `PDD-P-${String(i).padStart(4, '0')}`;
      orderList.push({
        order_sn: sn,
        order_status: i % 9 === 0 ? 1 : i % 5 === 0 ? 2 : 3,
        confirm_time: paidDt.toFormat('yyyy-MM-dd HH:mm:ss'),
        shipping_time: i % 9 === 0 ? '' : paidDt.plus({ hours: 10 }).toFormat('yyyy-MM-dd HH:mm:ss'),
        pay_amount: 49.9,
        item_list: [{ outer_id: i <= 30 ? 'PDD-SKU-MOP' : 'PDD-SKU-PAD', goods_name: i <= 30 ? '免手洗平板拖把' : '替换拖布片', goods_spec: '标准装' }],
      });
      if (i <= 2) {
        refundList.push({
          id: `PDDRF-P-${i}`,
          order_sn: sn,
          outer_id: 'PDD-SKU-MOP',
          after_sales_status: 10,
          after_sales_type: 2,
          shipping_status: 0,
          refund_amount: 4990,
          refund_finish_time: paidDt.plus({ hours: 30 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          after_sales_reason: '拍错/多拍',
        });
      }
    }
    for (let i = 1; i <= 110; i++) {
      const paidDt = DateTime.fromISO('2026-12-09T10:00:00+08:00').plus({ days: i % 6 });
      const sn = `PDD-C-${String(i).padStart(4, '0')}`;
      orderList.push({
        order_sn: sn,
        order_status: i % 10 === 0 ? 1 : i % 4 === 0 ? 2 : 3,
        confirm_time: paidDt.toFormat('yyyy-MM-dd HH:mm:ss'),
        shipping_time: i % 10 === 0 ? '' : paidDt.plus({ hours: 9 }).toFormat('yyyy-MM-dd HH:mm:ss'),
        pay_amount: 49.9,
        item_list: [{ outer_id: i <= 30 ? 'PDD-SKU-MOP' : 'PDD-SKU-PAD', goods_name: i <= 30 ? '免手洗平板拖把' : '替换拖布片', goods_spec: '加厚装' }],
      });
      if (i <= 7) {
        refundList.push({
          id: `PDDRF-C-${i}`,
          order_sn: sn,
          outer_id: 'PDD-SKU-MOP',
          after_sales_status: 10,
          after_sales_type: i <= 4 ? 3 : 2,
          shipping_status: i <= 4 ? 1 : 0,
          refund_amount: 4990,
          refund_finish_time: paidDt.plus({ hours: 36 }).toFormat('yyyy-MM-dd HH:mm:ss'),
          after_sales_reason: i <= 4 ? '杆体卡扣松动' : '未发货取消',
        });
      }
    }
    return {
      ordersPayload: { order_list_get_response: { order_list: orderList } },
      refundsPayload: { refund_increment_get_response: { refund_list: refundList } },
      coverageStartUtc,
      coverageEndUtc,
    };
  }

  // 小红书 ARK 契约回放
  if (platform === 'xiaohongshu') {
    const orderList: Array<Record<string, unknown>> = [];
    const simpleAfterSaleList: Array<Record<string, unknown>> = [];
    for (let i = 1; i <= 105; i++) {
      const paidMs = DateTime.fromISO('2026-12-02T12:00:00+08:00').plus({ days: i % 6 }).toMillis();
      const oid = `XHS-P-${String(i).padStart(4, '0')}`;
      orderList.push({
        orderId: oid,
        orderStatus: i % 8 === 0 ? 4 : i % 4 === 0 ? 6 : 7,
        paidTime: paidMs,
        deliveryTime: i % 8 === 0 ? 0 : paidMs + 8 * 3600 * 1000,
        skuList: [{ scSkuCode: i <= 30 ? 'XHS-LIP-01' : 'XHS-MASK-01', skuName: i <= 30 ? '丝绒哑光唇泥' : '玻尿酸补水面膜', skuSpec: '赤茶色', totalPaidAmount: 8900 }],
      });
      if (i <= 2) {
        simpleAfterSaleList.push({
          returnsId: `XHSRF-P-${i}`,
          orderId: oid,
          skuId: 'XHS-LIP-01',
          status: 4,
          returnsType: 5,
          expectedRefundAmountYuan: 89,
          refundCompleteTime: paidMs + 28 * 3600 * 1000,
          reasonName: '色号拍错',
        });
      }
    }
    for (let i = 1; i <= 105; i++) {
      const paidMs = DateTime.fromISO('2026-12-09T12:00:00+08:00').plus({ days: i % 6 }).toMillis();
      const oid = `XHS-C-${String(i).padStart(4, '0')}`;
      orderList.push({
        orderId: oid,
        orderStatus: i % 9 === 0 ? 4 : i % 5 === 0 ? 6 : 7,
        paidTime: paidMs,
        deliveryTime: i % 9 === 0 ? 0 : paidMs + 8 * 3600 * 1000,
        skuList: [{ scSkuCode: i <= 30 ? 'XHS-LIP-01' : 'XHS-MASK-01', skuName: i <= 30 ? '丝绒哑光唇泥' : '玻尿酸补水面膜', skuSpec: '赤茶色', totalPaidAmount: 8900 }],
      });
      if (i <= 6) {
        simpleAfterSaleList.push({
          returnsId: `XHSRF-C-${i}`,
          orderId: oid,
          skuId: 'XHS-LIP-01',
          status: 4,
          returnsType: i <= 3 ? 1 : 5,
          expectedRefundAmountYuan: 89,
          refundCompleteTime: paidMs + 34 * 3600 * 1000,
          reasonName: i <= 3 ? '外盒漏液/破损' : '不想要了',
        });
      }
    }
    return {
      ordersPayload: { success: true, error_code: 0, data: { orderList } },
      refundsPayload: { success: true, error_code: 0, data: { simpleAfterSaleList } },
      coverageStartUtc,
      coverageEndUtc,
    };
  }

  // 微信小店（视频号小店）契约回放
  if (platform === 'weixin_store') {
    const orders: Array<Record<string, unknown>> = [];
    const afterSaleOrders: Array<Record<string, unknown>> = [];
    for (let i = 1; i <= 105; i++) {
      const paidSec = Math.floor(DateTime.fromISO('2026-12-02T14:00:00+08:00').plus({ days: i % 6 }).toSeconds());
      const oid = `WX-P-${String(i).padStart(4, '0')}`;
      orders.push({
        order_id: oid,
        status: i % 10 === 0 ? 20 : i % 6 === 0 ? 30 : 100,
        order_detail: {
          pay_info: { pay_time: paidSec },
          delivery_info: { delivery_time: i % 10 === 0 ? 0 : paidSec + 10 * 3600 },
          product_infos: [{ sku_id: i <= 30 ? 'WX-TEA-01' : 'WX-CUP-01', title: i <= 30 ? '高山岩茶礼盒' : '玻璃公道杯', real_price: 16800 }],
        },
      });
      if (i <= 2) {
        afterSaleOrders.push({
          after_sale_order_id: `WXAF-P-${i}`,
          order_id: oid,
          product_info: { sku_id: 'WX-TEA-01' },
          status: 'MERCHANT_REFUND_SUCCESS',
          type: 'REFUND',
          refund_info: { amount: 16800 },
          finish_time: paidSec + 24 * 3600,
          reason_text: '送礼地址变更取消',
        });
      }
    }
    for (let i = 1; i <= 105; i++) {
      const paidSec = Math.floor(DateTime.fromISO('2026-12-09T14:00:00+08:00').plus({ days: i % 6 }).toSeconds());
      const oid = `WX-C-${String(i).padStart(4, '0')}`;
      orders.push({
        order_id: oid,
        status: i % 10 === 0 ? 20 : i % 5 === 0 ? 30 : 100,
        order_detail: {
          pay_info: { pay_time: paidSec },
          delivery_info: { delivery_time: i % 10 === 0 ? 0 : paidSec + 9 * 3600 },
          product_infos: [{ sku_id: i <= 30 ? 'WX-TEA-01' : 'WX-CUP-01', title: i <= 30 ? '高山岩茶礼盒' : '玻璃公道杯', real_price: 16800 }],
        },
      });
      if (i <= 6) {
        afterSaleOrders.push({
          after_sale_order_id: `WXAF-C-${i}`,
          order_id: oid,
          product_info: { sku_id: 'WX-TEA-01' },
          status: 'MERCHANT_REFUND_SUCCESS',
          type: i <= 3 ? 'RETURN' : 'REFUND',
          refund_info: { amount: 16800 },
          finish_time: paidSec + 32 * 3600,
          reason_text: i <= 3 ? '铁盒运输凹陷' : '直播间拍重',
        });
      }
    }
    return {
      ordersPayload: { errcode: 0, orders },
      refundsPayload: { errcode: 0, after_sale_orders: afterSaleOrders },
      coverageStartUtc,
      coverageEndUtc,
    };
  }

  // 京东 POP 契约构造
  const orderInfoList: Array<Record<string, unknown>> = [];
  const afsRows: Array<Record<string, unknown>> = [];
  for (let i = 1; i <= 105; i++) {
    const paidDt = DateTime.fromISO('2026-12-02T09:00:00+08:00').plus({ days: i % 6 });
    const orderId = `300100${String(i).padStart(4, '0')}`;
    orderInfoList.push({
      orderId,
      orderState: 'FINISHED_L',
      orderPayment: '299.00',
      paymentConfirmTime: paidDt.toFormat('yyyy-MM-dd HH:mm:ss'),
      itemInfoList: [{ skuId: i <= 30 ? 'JD-SKU-BLEND' : 'JD-SKU-CUP', skuName: i <= 30 ? '静音破壁机' : '替换玻璃杯', jdPrice: '299.00' }],
    });
    if (i <= 2) {
      afsRows.push({
        sameOrderServiceBill: { serviceId: 9000 + i, orderId, skuId: 'JD-SKU-BLEND' },
        afsRefundId: 8000 + i,
        status: 10,
        completeTime: paidDt.plus({ hours: 48 }).toFormat('yyyy-MM-dd HH:mm:ss'),
        actualRefundAmount: '299.00',
        questionDesc: '买重取消',
      });
    }
  }
  for (let i = 1; i <= 105; i++) {
    const paidDt = DateTime.fromISO('2026-12-09T09:00:00+08:00').plus({ days: i % 6 });
    const orderId = `300200${String(i).padStart(4, '0')}`;
    const isBlend = i <= 30;
    orderInfoList.push({
      orderId,
      orderState: 'FINISHED_L',
      orderPayment: isBlend ? '299.00' : '59.00',
      paymentConfirmTime: paidDt.toFormat('yyyy-MM-dd HH:mm:ss'),
      itemInfoList: [{ skuId: isBlend ? 'JD-SKU-BLEND' : 'JD-SKU-CUP', skuName: isBlend ? '静音破壁机' : '替换玻璃杯', jdPrice: isBlend ? '299.00' : '59.00' }],
    });
    if ((isBlend && i <= 6) || (!isBlend && i <= 31)) {
      afsRows.push({
        sameOrderServiceBill: { serviceId: 9500 + i, orderId, skuId: isBlend ? 'JD-SKU-BLEND' : 'JD-SKU-CUP' },
        afsRefundId: 8500 + i,
        status: 10,
        completeTime: paidDt.plus({ hours: 32 }).toFormat('yyyy-MM-dd HH:mm:ss'),
        actualRefundAmount: isBlend ? '299.00' : '59.00',
        questionDesc: isBlend ? '杯底胶圈渗水' : '尺寸不匹配',
      });
    }
  }
  return {
    ordersPayload: { jingdong_pop_order_search_responce: { code: '0', searchorderinfo_result: { orderInfoList } } },
    refundsPayload: { jingdong_asc_serviceAndRefund_view_responce: { code: '0', pageResult: { code: '00000', success: true, data: afsRows } } },
    coverageStartUtc,
    coverageEndUtc,
  };
}

/**
 * 执行国内电商平台同步（支持实网拉取 LIVE 与契约回放 CONTRACT_MOCK）
 */
export async function syncDomesticShop(params: {
  platform: DomesticPlatformId;
  shop: Shop;
  creds: DomesticCredentials;
  batchIdOrders: string;
  batchIdRefunds: string;
  coverageStartUtc: string;
  coverageEndUtc: string;
  mode: 'LIVE' | 'CONTRACT_MOCK';
  fetchImpl?: FetchLike;
  taobaoStrategy?: TaobaoFetchStrategy;
  includeQianniuWorkflowStates?: boolean;
}): Promise<DomesticSyncResult> {
  const { platform, shop, creds, batchIdOrders, batchIdRefunds, mode, fetchImpl } = params;
  const spec = getDomesticSpec(platform);
  const warnings: string[] = [];

  if (mode === 'CONTRACT_MOCK') {
    const mock = buildContractMockPayloads(platform, {
      includeQianniuWorkflowStates: params.includeQianniuWorkflowStates,
    });
    const dataOrigin: DataOrigin = 'DEMO';
    warnings.push(
      `当前为契约回放试跑（${spec.upstreamSource}），数据标为 DEMO，不构成真实店铺验收通过。`,
    );

    if (platform === 'taobao') {
      const dummyClient = new TaobaoTopClient({ appKey: 'mock_key', appSecret: 'mock_secret', accessToken: 'mock_token' });
      const signed = dummyClient.buildSignedQuery('taobao.trades.sold.get', { fields: 'tid,pay_time,consign_time' }, '2026-12-22 08:00:00');
      const orders = normalizeTaobaoOrders(mock.ordersPayload, shop, batchIdOrders, dataOrigin);
      const refNorm = normalizeTaobaoRefundsWithWarnings(mock.refundsPayload, shop, batchIdRefunds, dataOrigin);
      const qianniuSummary = buildQianniuShopSummary({
        shopId: shop.id,
        shopName: shop.name,
        shopCode: shop.code,
        orders,
        refunds: refNorm.refunds,
      });
      return {
        platform,
        mode,
        dataOrigin,
        coverageStartUtc: mock.coverageStartUtc,
        coverageEndUtc: mock.coverageEndUtc,
        orders,
        refunds: refNorm.refunds,
        warnings: [...warnings, ...refNorm.warnings],
        signedPreview: { gatewayUrl: spec.gatewayUrl, method: 'taobao.trades.sold.get', signatureSample: signed.sign },
        syncMeta: { strategy: 'contract_mock_qianniu_v2', pagesFetched: 1, truncated: false },
        qianniuSummary,
        platformSummary: buildPlatformShopSummary({
          platform: 'taobao',
          shopId: shop.id,
          shopName: shop.name,
          shopCode: shop.code,
          orders,
          refunds: refNorm.refunds,
        }),
      };
    }

    if (platform === 'doudian') {
      const dummyClient = new DoudianClient({ appKey: 'mock_key', appSecret: 'mock_secret', accessToken: 'mock_token', shopId: '10001' });
      const signed = dummyClient.buildSignedRequest('order/searchList', { page: 0, size: 100 }, '1766361600');
      const orders = normalizeDoudianOrders(mock.ordersPayload, shop, batchIdOrders, dataOrigin);
      const refNorm = normalizeDoudianRefunds(mock.refundsPayload, shop, batchIdRefunds, dataOrigin);
      return {
        platform,
        mode,
        dataOrigin,
        coverageStartUtc: mock.coverageStartUtc,
        coverageEndUtc: mock.coverageEndUtc,
        orders,
        refunds: refNorm.refunds,
        warnings: [...warnings, ...refNorm.warnings],
        signedPreview: { gatewayUrl: spec.gatewayUrl, method: 'order/searchList', signatureSample: signed.query.sign },
        platformSummary: buildPlatformShopSummary({
          platform: 'doudian',
          shopId: shop.id,
          shopName: shop.name,
          shopCode: shop.code,
          orders,
          refunds: refNorm.refunds,
        }),
      };
    }

    if (platform === 'jd') {
      const orders = normalizeJdOrders(mock.ordersPayload, shop, batchIdOrders, dataOrigin);
      const refNorm = normalizeJdAfterSales(mock.refundsPayload, shop, batchIdRefunds, dataOrigin);
      return {
        platform,
        mode,
        dataOrigin,
        coverageStartUtc: mock.coverageStartUtc,
        coverageEndUtc: mock.coverageEndUtc,
        orders,
        refunds: refNorm.refunds,
        warnings: [...warnings, ...refNorm.warnings],
        platformSummary: buildPlatformShopSummary({
          platform: 'jd',
          shopId: shop.id,
          shopName: shop.name,
          shopCode: shop.code,
          orders,
          refunds: refNorm.refunds,
        }),
      };
    }

    if (platform === 'pinduoduo') {
      const orders = normalizePddOrders(mock.ordersPayload, shop, batchIdOrders, dataOrigin);
      const refNorm = normalizePddRefunds(mock.refundsPayload, shop, batchIdRefunds, dataOrigin);
      return {
        platform,
        mode,
        dataOrigin,
        coverageStartUtc: mock.coverageStartUtc,
        coverageEndUtc: mock.coverageEndUtc,
        orders,
        refunds: refNorm.refunds,
        warnings: [...warnings, ...refNorm.warnings],
        platformSummary: buildPlatformShopSummary({
          platform: 'pinduoduo',
          shopId: shop.id,
          shopName: shop.name,
          shopCode: shop.code,
          orders,
          refunds: refNorm.refunds,
        }),
      };
    }

    if (platform === 'xiaohongshu') {
      const orders = normalizeXhsOrders(mock.ordersPayload, shop, batchIdOrders, dataOrigin);
      const refNorm = normalizeXhsRefunds(mock.refundsPayload, shop, batchIdRefunds, dataOrigin);
      return {
        platform,
        mode,
        dataOrigin,
        coverageStartUtc: mock.coverageStartUtc,
        coverageEndUtc: mock.coverageEndUtc,
        orders,
        refunds: refNorm.refunds,
        warnings: [...warnings, ...refNorm.warnings],
        platformSummary: buildPlatformShopSummary({
          platform: 'xiaohongshu',
          shopId: shop.id,
          shopName: shop.name,
          shopCode: shop.code,
          orders,
          refunds: refNorm.refunds,
        }),
      };
    }

    // weixin_store
    const orders = normalizeWeixinOrders(mock.ordersPayload, shop, batchIdOrders, dataOrigin);
    const refNorm = normalizeWeixinRefunds(mock.refundsPayload, shop, batchIdRefunds, dataOrigin);
    return {
      platform,
      mode,
      dataOrigin,
      coverageStartUtc: mock.coverageStartUtc,
      coverageEndUtc: mock.coverageEndUtc,
      orders,
      refunds: refNorm.refunds,
      warnings: [...warnings, ...refNorm.warnings],
      platformSummary: buildPlatformShopSummary({
        platform: 'weixin_store',
        shopId: shop.id,
        shopName: shop.name,
        shopCode: shop.code,
        orders,
        refunds: refNorm.refunds,
      }),
    };
  }

  // ─── LIVE 实网同步模式 ───
  const startBj = formatBeijingTime(params.coverageStartUtc);
  const endBj = formatBeijingTime(params.coverageEndUtc);
  const dataOrigin: DataOrigin = 'REAL';

  if (platform === 'taobao') {
    const client = new TaobaoTopClient(creds, { fetchImpl });
    const strategy: TaobaoFetchStrategy = params.taobaoStrategy ?? 'sold';
    let ordersPayload: Record<string, unknown>;
    let ordPages = 0;
    let ordTruncated = false;
    let slices: number | undefined;

    if (strategy === 'increment_sliced') {
      const inc = await client.getAllOrdersIncrementSliced(startBj, endBj);
      ordersPayload = inc.payload;
      ordPages = inc.pagesFetched;
      ordTruncated = inc.truncated;
      slices = inc.slices;
    } else {
      const sold = await client.getAllOrdersPaged(startBj, endBj);
      ordersPayload = sold.payload;
      ordPages = sold.pagesFetched;
      ordTruncated = sold.truncated;
    }

    const refRes = await client.getAllRefundsPaged(startBj, endBj);
    if (ordTruncated || refRes.truncated) {
      warnings.push('本次拉取已触达单次最大翻页上限，请缩小时间窗或改用增量切片模式（increment_sliced）补全。');
    }
    if (strategy === 'sold') {
      warnings.push('taobao.trades.sold.get 按订单创建时间过滤；为防止跨日零点漏单，建议开启 1 天增量切片（increment_sliced）按修改时间补拉。');
    }

    const orders = normalizeTaobaoOrders(ordersPayload, shop, batchIdOrders, dataOrigin);
    const refNorm = normalizeTaobaoRefundsWithWarnings(refRes.payload, shop, batchIdRefunds, dataOrigin);
    const qianniuSummary = buildQianniuShopSummary({
      shopId: shop.id,
      shopName: shop.name,
      shopCode: shop.code,
      orders,
      refunds: refNorm.refunds,
    });

    return {
      platform,
      mode,
      dataOrigin,
      coverageStartUtc: params.coverageStartUtc,
      coverageEndUtc: params.coverageEndUtc,
      orders,
      refunds: refNorm.refunds,
      warnings: [...warnings, ...refNorm.warnings],
      syncMeta: {
        strategy,
        pagesFetched: ordPages + refRes.pagesFetched,
        slices,
        truncated: ordTruncated || refRes.truncated,
      },
      qianniuSummary,
    };
  }

  if (platform === 'doudian') {
    const client = new DoudianClient(creds, { fetchImpl });
    const ordersPayload = await client.getOrderList(params.coverageStartUtc, params.coverageEndUtc, 0, 100);
    const refundsPayload = await client.getRefundList(params.coverageStartUtc, params.coverageEndUtc, 0, 100);
    const refNorm = normalizeDoudianRefunds(refundsPayload, shop, batchIdRefunds, dataOrigin);
    return {
      platform,
      mode,
      dataOrigin,
      coverageStartUtc: params.coverageStartUtc,
      coverageEndUtc: params.coverageEndUtc,
      orders: normalizeDoudianOrders(ordersPayload, shop, batchIdOrders, dataOrigin),
      refunds: refNorm.refunds,
      warnings: [...warnings, ...refNorm.warnings],
    };
  }

  if (platform === 'jd') {
    const client = new JdJosClient(creds, { fetchImpl });
    const ordersPayload = await client.getOrderList(startBj, endBj, 1, 100);
    // 京东售后接口申请窗上限 7 天，此处取覆盖期末尾 7 天作为探活窗口并给出提醒
    const afsStart = DateTime.fromISO(params.coverageEndUtc, { zone: 'UTC' })
      .minus({ days: 7 })
      .setZone('Asia/Shanghai')
      .toFormat('yyyy-MM-dd HH:mm:ss');
    const refundsPayload = await client.getAfterSaleList(afsStart, endBj, 1, 50);
    const refNorm = normalizeJdAfterSales(refundsPayload, shop, batchIdRefunds, dataOrigin);
    return {
      platform,
      mode,
      dataOrigin,
      coverageStartUtc: params.coverageStartUtc,
      coverageEndUtc: params.coverageEndUtc,
      orders: normalizeJdOrders(ordersPayload, shop, batchIdOrders, dataOrigin),
      refunds: refNorm.refunds,
      warnings: [
        '京东售后接口单窗上限 7 天，正式全量同步需按 7 天分段轮询。',
        ...refNorm.warnings,
      ],
    };
  }

  throw new Error(
    `平台 [${spec.name}] 已实现官方签名与单接口实网测试（请先点击“实网测试连通”核验凭证），其全量 21 天多窗分段同步需结合您账号实际获批的接口权限包完成字段核对后再开启。`,
  );
}
