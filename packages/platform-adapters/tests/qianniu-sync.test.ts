import { describe, expect, it } from 'vitest';
import { Shop } from '@inspector/core-engine';
import {
  buildQianniuShopSummary,
  normalizeTaobaoOrders,
  normalizeTaobaoRefundsWithWarnings,
  syncDomesticShop,
  TAOBAO_ORDER_FIELDS,
  TAOBAO_REFUND_FIELDS,
  TaobaoTopClient,
} from '../src/index.js';

const mockShop: Shop = {
  id: 'shop_qn_1',
  code: 'CN-TB-QN',
  name: '千牛测试旗舰店',
  platform: 'taobao',
  site: 'CN',
  reportTimezone: 'Asia/Shanghai',
  defaultCurrency: 'CNY',
  ownerName: '张敏',
  dataSourceType: 'PLATFORM_API',
  operatingMode: 'SELF_OPERATED',
  erpSource: '千牛 TOP OAuth',
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('千牛工作台（淘宝 / 天猫 TOP）同步契约与安全边界测试', () => {
  it('默认订单/退款字段包含千牛核心核查字段，且严格拦截买家 PII 字段请求', () => {
    expect(TAOBAO_ORDER_FIELDS).toContain('consign_time');
    expect(TAOBAO_ORDER_FIELDS).toContain('orders.sku_properties_name');
    expect(TAOBAO_REFUND_FIELDS).toContain('refund_phase');
    expect(TAOBAO_REFUND_FIELDS).toContain('has_good_return');
    expect(TAOBAO_REFUND_FIELDS).toContain('cs_status');

    const client = new TaobaoTopClient({ appKey: 'k', appSecret: 's', accessToken: 't' });
    expect(() =>
      client.buildSignedQuery('taobao.trades.sold.get', { fields: 'tid,receiver_mobile,buyer_nick' }),
    ).toThrow(/PII/);
  });

  it('自动翻页与 1 天增量切片能够跨页/跨天合并并按 tid 去重', async () => {
    const requestedMethods: Array<{ method: string; pageNo: string; start?: string; end?: string }> = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const method = url.searchParams.get('method') ?? '';
      const pageNo = url.searchParams.get('page_no') ?? '1';
      requestedMethods.push({
        method,
        pageNo,
        start: url.searchParams.get('start_modified') ?? undefined,
        end: url.searchParams.get('end_modified') ?? undefined,
      });

      if (method === 'taobao.trades.sold.get') {
        if (pageNo === '1') {
          return new Response(
            JSON.stringify({
              trades_sold_get_response: {
                has_next: true,
                trades: { trade: [{ tid: 'T1', pay_time: '2026-12-10 10:00:00', status: 'TRADE_FINISHED' }] },
              },
            }),
          );
        }
        return new Response(
          JSON.stringify({
            trades_sold_get_response: {
              has_next: false,
              trades: { trade: [{ tid: 'T2', pay_time: '2026-12-10 11:00:00', status: 'WAIT_SELLER_SEND_GOODS' }] },
            },
          }),
        );
      }

      // increment_sliced 2 天返回重叠 tid T1 + 新 tid T3
      const tid = requestedMethods.filter((r) => r.method === 'taobao.trades.sold.increment.get').length === 1 ? 'T1' : 'T3';
      return new Response(
        JSON.stringify({
          trades_sold_increment_get_response: {
            has_next: false,
            trades: {
              trade: [
                { tid: 'T1', pay_time: '2026-12-10 10:00:00', status: 'TRADE_FINISHED' },
                { tid, pay_time: '2026-12-11 09:00:00', status: 'WAIT_BUYER_CONFIRM_GOODS' },
              ],
            },
          },
        }),
      );
    };

    const client = new TaobaoTopClient({ appKey: 'k', appSecret: 's', accessToken: 't' }, { fetchImpl: mockFetch });
    const paged = await client.getAllOrdersPaged('2026-12-10 00:00:00', '2026-12-12 00:00:00', { pageSize: 1 });
    expect(paged.pagesFetched).toBe(2);
    expect(paged.truncated).toBe(false);
    const pagedOrders = normalizeTaobaoOrders(paged.payload, mockShop, 'b1', 'REAL');
    expect(pagedOrders.map((o) => o.orderId)).toEqual(['T1', 'T2']);

    const sliced = await client.getAllOrdersIncrementSliced('2026-12-10 00:00:00', '2026-12-12 00:00:00', { pageSize: 10 });
    expect(sliced.slices).toBe(2);
    const slicedOrders = normalizeTaobaoOrders(sliced.payload, mockShop, 'b2', 'REAL');
    expect(slicedOrders.map((o) => o.orderId)).toEqual(['T1', 'T3']);
  });

  it('千牛退款状态全枚举映射准确，且 SUCCESS 缺失 end_time 时绝不冒用 modified', () => {
    const payload = {
      refunds_receive_get_response: {
        refunds: {
          refund: [
            { refund_id: 'R1', tid: 'T1', oid: 'O1', status: 'WAIT_SELLER_AGREE', refund_phase: 'onsale', has_good_return: false, good_status: 'BUYER_NOT_RECEIVED', cs_status: 1 },
            { refund_id: 'R2', tid: 'T2', oid: 'O2', status: 'WAIT_BUYER_RETURN_GOODS', refund_phase: 'onsale', has_good_return: true, good_status: 'BUYER_RECEIVED', cs_status: 1 },
            { refund_id: 'R3', tid: 'T3', oid: 'O3', status: 'WAIT_SELLER_CONFIRM_GOODS', refund_phase: 'aftersale', has_good_return: true, good_status: 'BUYER_RETURNED_GOODS', cs_status: 2 },
            { refund_id: 'R4', tid: 'T4', oid: 'O4', status: 'SELLER_REFUSE_BUYER', refund_phase: 'aftersale', has_good_return: false, cs_status: 2 },
            { refund_id: 'R5', tid: 'T5', oid: 'O5', status: 'CLOSED', refund_phase: 'onsale', has_good_return: false },
            { refund_id: 'R6', tid: 'T6', oid: 'O6', status: 'SUCCESS', modified: '2026-12-12 10:00:00', refund_phase: 'aftersale', has_good_return: true },
          ],
        },
      },
    };

    const { refunds, warnings } = normalizeTaobaoRefundsWithWarnings(payload, mockShop, 'b_rf', 'REAL');
    expect(refunds.map((r) => r.refundOutcome)).toEqual(['PENDING', 'PENDING', 'PENDING', 'REJECTED', 'CANCELLED', 'SUCCEEDED']);
    expect(refunds[5].refundSuccessAtUtc).toBeNull();
    expect(warnings.some((w) => w.includes('R6') && w.includes('end_time'))).toBe(true);

    const summary = buildQianniuShopSummary({
      shopId: mockShop.id,
      shopName: mockShop.name,
      shopCode: mockShop.code,
      orders: [],
      refunds,
    });
    expect(summary.refundBreakdown.needsSellerActionCount).toBe(2);
    expect(summary.refundBreakdown.csIntervenedCount).toBe(2);
    expect(summary.refundBreakdown.onsaleCount).toBe(3);
    expect(summary.refundBreakdown.aftersaleCount).toBe(3);
    expect(summary.refundBreakdown.refundOnlyCount).toBe(3);
    expect(summary.refundBreakdown.returnRefundCount).toBe(3);
  });

  it('开启千牛在途售后回放时能展示完整待办分布，同时保持 168h 分子口径不被污染', async () => {
    const res = await syncDomesticShop({
      platform: 'taobao',
      shop: mockShop,
      creds: { appKey: '', appSecret: '', accessToken: '' },
      batchIdOrders: 'ord_qn',
      batchIdRefunds: 'ref_qn',
      coverageStartUtc: '2026-12-01T00:00:00.000Z',
      coverageEndUtc: '2026-12-22T00:00:00.000Z',
      mode: 'CONTRACT_MOCK',
      includeQianniuWorkflowStates: true,
    });
    expect(res.orders).toHaveLength(240);
    expect(res.refunds).toHaveLength(15); // 12 笔成功 + 3 笔在途待办
    expect(res.qianniuSummary?.refundBreakdown.needsSellerActionCount).toBe(2);
    expect(res.qianniuSummary?.refundStatusCounts.waitBuyerReturn).toBe(1);
    expect(res.qianniuSummary?.refundStatusCounts.succeeded).toBe(12);
    expect(res.qianniuSummary?.refundBreakdown.csIntervenedCount).toBe(2);
  });
});
