import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_CONFIG,
  evaluateShopRefund168h,
  ImportBatch,
  OrderLine,
  parseImportBuffer,
  RefundEvent,
  Shop,
} from '../src/index.js';

const T_CUTOFF = '2026-12-22T00:00:00.000Z';
const COV_START = '2026-12-01T00:00:00.000Z';

function makeShop(partial: Partial<Shop> & Pick<Shop, 'id' | 'name' | 'platform' | 'site'>): Shop {
  return {
    code: partial.id.toUpperCase(),
    reportTimezone: 'UTC',
    defaultCurrency: 'USD',
    ownerName: '测试运营',
    dataSourceType: 'CSV_IMPORT',
    operatingMode: 'SELF_OPERATED',
    erpSource: null,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}

function makeBatch(
  id: string,
  shopId: string,
  dataType: 'orders' | 'refunds',
  dataOrigin: 'DEMO' | 'REAL' = 'DEMO',
): ImportBatch {
  return {
    id,
    shopId,
    dataType,
    sourceType: 'CSV_IMPORT',
    dataOrigin,
    fileName: `${shopId}_${dataType}.csv`,
    fileHash: `hash_${id}`,
    coverageStartUtc: COV_START,
    coverageEndUtc: T_CUTOFF,
    isCoverageVerified: true,
    rowCount: 100,
    validRowCount: 100,
    issueRowCount: 0,
    importedBy: 'admin',
    importedAt: '2026-12-22T01:00:00.000Z',
  };
}

describe('跨境电商多店巡检 MVP v0.1 核心规则验收样例', () => {
  it('验收样例①：A店触发提醒(18/300 vs 6/300, SKU X 12/60)，B店不触发(4/200 vs 5/200)，C店缺退款表显示数据问题', () => {
    const shopA = makeShop({
      id: 'shop_a',
      name: 'A 店 · 美国站',
      platform: 'amazon',
      site: 'US',
      reportTimezone: 'America/Los_Angeles',
      defaultCurrency: 'USD',
    });
    const shopB = makeShop({
      id: 'shop_b',
      name: 'B 店 · 英国站',
      platform: 'shopify',
      site: 'UK',
      reportTimezone: 'Europe/London',
      defaultCurrency: 'GBP',
    });
    const shopC = makeShop({
      id: 'shop_c',
      name: 'C 店 · 德国站',
      platform: 'amazon',
      site: 'DE',
      reportTimezone: 'Europe/Berlin',
      defaultCurrency: 'EUR',
    });

    // 构造 A 店：上批 300 单(6退)，本批 300 单(SKU X 60单/12退 + 其余 240单/6退)
    const aOrders: OrderLine[] = [];
    const aRefunds: RefundEvent[] = [];

    for (let i = 1; i <= 300; i++) {
      const subId = `A-PREV-${i}`;
      aOrders.push({
        shopId: 'shop_a',
        platform: 'amazon',
        site: 'US',
        orderId: `ORD-${subId}`,
        subOrderId: subId,
        sku: i <= 60 ? 'SKU-X' : 'SKU-OTHER',
        productName: i <= 60 ? '便携咖啡机 X' : '通用配件',
        paidAtRaw: '2026-12-03T12:00:00.000Z',
        paidAtUtc: '2026-12-03T12:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 50,
        currency: 'USD',
        batchId: 'b_a_ord',
        sourceRowNo: i + 1,
        dataOrigin: 'DEMO',
      });
      if (i <= 6) {
        aRefunds.push({
          shopId: 'shop_a',
          platform: 'amazon',
          site: 'US',
          orderId: `ORD-${subId}`,
          subOrderId: subId,
          refundId: `RF-A-P-${i}`,
          refundStatusRaw: 'succeeded',
          refundOutcome: 'SUCCEEDED',
          refundSuccessAtRaw: '2026-12-05T12:00:00.000Z',
          refundSuccessAtUtc: '2026-12-05T12:00:00.000Z',
          sourceTimezone: 'UTC',
          refundAmount: 50,
          currency: 'USD',
          refundReason: '尺寸不合',
          isPartial: false,
          isShippingOnly: false,
          batchId: 'b_a_ref',
          sourceRowNo: i + 1,
          dataOrigin: 'DEMO',
        });
      }
    }

    for (let i = 1; i <= 300; i++) {
      const isSkuX = i <= 60;
      const subId = `A-CURR-${i}`;
      aOrders.push({
        shopId: 'shop_a',
        platform: 'amazon',
        site: 'US',
        orderId: `ORD-${subId}`,
        subOrderId: subId,
        sku: isSkuX ? 'SKU-X' : 'SKU-OTHER',
        productName: isSkuX ? '便携咖啡机 X' : '通用配件',
        paidAtRaw: '2026-12-10T12:00:00.000Z',
        paidAtUtc: '2026-12-10T12:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 50,
        currency: 'USD',
        batchId: 'b_a_ord',
        sourceRowNo: 300 + i + 1,
        dataOrigin: 'DEMO',
      });
      const shouldRefund = (isSkuX && i <= 12) || (!isSkuX && i <= 66);
      if (shouldRefund) {
        aRefunds.push({
          shopId: 'shop_a',
          platform: 'amazon',
          site: 'US',
          orderId: `ORD-${subId}`,
          subOrderId: subId,
          refundId: `RF-A-C-${i}`,
          refundStatusRaw: 'succeeded',
          refundOutcome: 'SUCCEEDED',
          refundSuccessAtRaw: '2026-12-12T12:00:00.000Z',
          refundSuccessAtUtc: '2026-12-12T12:00:00.000Z',
          sourceTimezone: 'UTC',
          refundAmount: 50,
          currency: 'USD',
          refundReason: isSkuX ? '漏水/密封圈松动' : '买家取消',
          isPartial: false,
          isShippingOnly: false,
          batchId: 'b_a_ref',
          sourceRowNo: 100 + i,
          dataOrigin: 'DEMO',
        });
      }
    }

    const resA = evaluateShopRefund168h({
      shop: shopA,
      batches: [makeBatch('b_a_ord', 'shop_a', 'orders'), makeBatch('b_a_ref', 'shop_a', 'refunds')],
      orders: aOrders,
      refunds: aRefunds,
      parseIssues: [],
    });

    expect(resA.status).toBe('TRIGGERED');
    expect(resA.isTriggered).toBe(true);
    expect(resA.prevNumer).toBe(6);
    expect(resA.prevDenom).toBe(300);
    expect(resA.currNumer).toBe(18);
    expect(resA.currDenom).toBe(300);
    expect(resA.deltaPctPoints).toBe(4);
    const skuX = resA.skuBreakdowns.find((s) => s.sku === 'SKU-X');
    expect(skuX?.currPaidCount).toBe(60);
    expect(skuX?.currRefunded168hCount).toBe(12);
    const skuXEvidences = resA.evidences.filter(
      (e) => e.batchPeriod === 'curr' && e.sku === 'SKU-X' && e.isRefunded168h,
    );
    expect(skuXEvidences).toHaveLength(12);

    // 构造 B 店：上批 5/200，本批 4/200 -> NORMAL
    const bOrders: OrderLine[] = [];
    const bRefunds: RefundEvent[] = [];
    for (let i = 1; i <= 200; i++) {
      bOrders.push({
        shopId: 'shop_b',
        platform: 'shopify',
        site: 'UK',
        orderId: `B-P-${i}`,
        subOrderId: `B-P-${i}`,
        sku: 'SKU-UK-1',
        productName: '英国款台灯',
        paidAtRaw: '2026-12-03T10:00:00.000Z',
        paidAtUtc: '2026-12-03T10:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 30,
        currency: 'GBP',
        batchId: 'b_b_ord',
        sourceRowNo: i + 1,
        dataOrigin: 'DEMO',
      });
      if (i <= 5) {
        bRefunds.push({
          shopId: 'shop_b',
          platform: 'shopify',
          site: 'UK',
          orderId: `B-P-${i}`,
          subOrderId: `B-P-${i}`,
          refundId: `RF-B-P-${i}`,
          refundStatusRaw: 'refund_ok',
          refundOutcome: 'SUCCEEDED',
          refundSuccessAtRaw: '2026-12-05T10:00:00.000Z',
          refundSuccessAtUtc: '2026-12-05T10:00:00.000Z',
          sourceTimezone: 'UTC',
          refundAmount: 30,
          currency: 'GBP',
          refundReason: '物流延误',
          isPartial: false,
          isShippingOnly: false,
          batchId: 'b_b_ref',
          sourceRowNo: i + 1,
          dataOrigin: 'DEMO',
        });
      }
      bOrders.push({
        shopId: 'shop_b',
        platform: 'shopify',
        site: 'UK',
        orderId: `B-C-${i}`,
        subOrderId: `B-C-${i}`,
        sku: 'SKU-UK-1',
        productName: '英国款台灯',
        paidAtRaw: '2026-12-10T10:00:00.000Z',
        paidAtUtc: '2026-12-10T10:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 30,
        currency: 'GBP',
        batchId: 'b_b_ord',
        sourceRowNo: 200 + i + 1,
        dataOrigin: 'DEMO',
      });
      if (i <= 4) {
        bRefunds.push({
          shopId: 'shop_b',
          platform: 'shopify',
          site: 'UK',
          orderId: `B-C-${i}`,
          subOrderId: `B-C-${i}`,
          refundId: `RF-B-C-${i}`,
          refundStatusRaw: 'refund_ok',
          refundOutcome: 'SUCCEEDED',
          refundSuccessAtRaw: '2026-12-11T10:00:00.000Z',
          refundSuccessAtUtc: '2026-12-11T10:00:00.000Z',
          sourceTimezone: 'UTC',
          refundAmount: 30,
          currency: 'GBP',
          refundReason: '买家拍错',
          isPartial: false,
          isShippingOnly: false,
          batchId: 'b_b_ref',
          sourceRowNo: 100 + i,
          dataOrigin: 'DEMO',
        });
      }
    }

    const resB = evaluateShopRefund168h({
      shop: shopB,
      batches: [makeBatch('b_b_ord', 'shop_b', 'orders'), makeBatch('b_b_ref', 'shop_b', 'refunds')],
      orders: bOrders,
      refunds: bRefunds,
      parseIssues: [],
    });
    expect(resB.status).toBe('NORMAL');
    expect(resB.isTriggered).toBe(false);
    expect(resB.prevNumer).toBe(5);
    expect(resB.currNumer).toBe(4);

    // 构造 C 店：仅有订单表，缺退款表 -> DATA_ISSUE（绝不算成 0 退款）
    const resC = evaluateShopRefund168h({
      shop: shopC,
      batches: [makeBatch('b_c_ord', 'shop_c', 'orders')],
      orders: [],
      refunds: [],
      parseIssues: [],
    });
    expect(resC.status).toBe('DATA_ISSUE');
    expect(resC.dataIssues.some((d) => d.code === 'MISSING_REFUND_BATCH')).toBe(true);
  });

  it('验收样例②：同一子订单两次部分退款只占1个分子名额；167h59m计入，恰好第168小时整不计入', () => {
    const shop = makeShop({ id: 'shop_bound', name: '边界测试店', platform: 'shoplazza', site: 'US' });
    const orders: OrderLine[] = [
      // 上批 1 单
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-P1',
        subOrderId: 'SUB-P1',
        sku: 'SKU-1',
        productName: '测试商品',
        paidAtRaw: '2026-12-02T00:00:00.000Z',
        paidAtUtc: '2026-12-02T00:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 100,
        currency: 'USD',
        batchId: 'b_ord',
        sourceRowNo: 2,
        dataOrigin: 'REAL',
      },
      // 本批子单 1：两次部分退款都在 168h 内 -> 只占 1 个分子名额
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C1',
        subOrderId: 'SUB-MULTI-PARTIAL',
        sku: 'SKU-1',
        productName: '测试商品',
        paidAtRaw: '2026-12-10T00:00:00.000Z',
        paidAtUtc: '2026-12-10T00:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'partially_refunded',
        isPaid: true,
        amount: 100,
        currency: 'USD',
        batchId: 'b_ord',
        sourceRowNo: 3,
        dataOrigin: 'REAL',
      },
      // 本批子单 2：恰好第 168 小时整成功退款 -> 不计入
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C2',
        subOrderId: 'SUB-EXACT-168H',
        sku: 'SKU-1',
        productName: '测试商品',
        paidAtRaw: '2026-12-10T00:00:00.000Z',
        paidAtUtc: '2026-12-10T00:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'refunded',
        isPaid: true,
        amount: 100,
        currency: 'USD',
        batchId: 'b_ord',
        sourceRowNo: 4,
        dataOrigin: 'REAL',
      },
      // 本批子单 3：第 167 小时 59 分成功退款 -> 计入
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C3',
        subOrderId: 'SUB-167H59M',
        sku: 'SKU-1',
        productName: '测试商品',
        paidAtRaw: '2026-12-10T00:00:00.000Z',
        paidAtUtc: '2026-12-10T00:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'refunded',
        isPaid: true,
        amount: 100,
        currency: 'USD',
        batchId: 'b_ord',
        sourceRowNo: 5,
        dataOrigin: 'REAL',
      },
      // 本批子单 4：TikTok 待退款状态 RETURN_OR_REFUND_REQUEST_SUCCESS -> 不计入
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C4',
        subOrderId: 'SUB-PENDING-REFUND',
        sku: 'SKU-1',
        productName: '测试商品',
        paidAtRaw: '2026-12-10T00:00:00.000Z',
        paidAtUtc: '2026-12-10T00:00:00.000Z',
        sourceTimezone: 'UTC',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 100,
        currency: 'USD',
        batchId: 'b_ord',
        sourceRowNo: 6,
        dataOrigin: 'REAL',
      },
    ];

    const refunds: RefundEvent[] = [
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C1',
        subOrderId: 'SUB-MULTI-PARTIAL',
        refundId: 'RF-1A',
        refundStatusRaw: 'finished',
        refundOutcome: 'SUCCEEDED',
        refundSuccessAtRaw: '2026-12-11T00:00:00.000Z',
        refundSuccessAtUtc: '2026-12-11T00:00:00.000Z',
        sourceTimezone: 'UTC',
        refundAmount: 20,
        currency: 'USD',
        refundReason: '部分破损',
        isPartial: true,
        isShippingOnly: false,
        batchId: 'b_ref',
        sourceRowNo: 2,
        dataOrigin: 'REAL',
      },
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C1',
        subOrderId: 'SUB-MULTI-PARTIAL',
        refundId: 'RF-1B',
        refundStatusRaw: 'finished',
        refundOutcome: 'SUCCEEDED',
        refundSuccessAtRaw: '2026-12-12T00:00:00.000Z',
        refundSuccessAtUtc: '2026-12-12T00:00:00.000Z',
        sourceTimezone: 'UTC',
        refundAmount: 30,
        currency: 'USD',
        refundReason: '二次部分退款',
        isPartial: true,
        isShippingOnly: false,
        batchId: 'b_ref',
        sourceRowNo: 3,
        dataOrigin: 'REAL',
      },
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C2',
        subOrderId: 'SUB-EXACT-168H',
        refundId: 'RF-168',
        refundStatusRaw: 'finished',
        refundOutcome: 'SUCCEEDED',
        refundSuccessAtRaw: '2026-12-17T00:00:00.000Z', // 精确 168h 整
        refundSuccessAtUtc: '2026-12-17T00:00:00.000Z',
        sourceTimezone: 'UTC',
        refundAmount: 100,
        currency: 'USD',
        refundReason: '超时边界测试',
        isPartial: false,
        isShippingOnly: false,
        batchId: 'b_ref',
        sourceRowNo: 4,
        dataOrigin: 'REAL',
      },
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C3',
        subOrderId: 'SUB-167H59M',
        refundId: 'RF-16759',
        refundStatusRaw: 'finished',
        refundOutcome: 'SUCCEEDED',
        refundSuccessAtRaw: '2026-12-16T23:59:00.000Z', // 167h 59m
        refundSuccessAtUtc: '2026-12-16T23:59:00.000Z',
        sourceTimezone: 'UTC',
        refundAmount: 100,
        currency: 'USD',
        refundReason: '边界内退款',
        isPartial: false,
        isShippingOnly: false,
        batchId: 'b_ref',
        sourceRowNo: 5,
        dataOrigin: 'REAL',
      },
      {
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: 'O-C4',
        subOrderId: 'SUB-PENDING-REFUND',
        refundId: 'RF-PEND',
        refundStatusRaw: 'RETURN_OR_REFUND_REQUEST_SUCCESS',
        refundOutcome: 'PENDING',
        refundSuccessAtRaw: '2026-12-11T00:00:00.000Z',
        refundSuccessAtUtc: '2026-12-11T00:00:00.000Z',
        sourceTimezone: 'UTC',
        refundAmount: 100,
        currency: 'USD',
        refundReason: '待退款中',
        isPartial: false,
        isShippingOnly: false,
        batchId: 'b_ref',
        sourceRowNo: 6,
        dataOrigin: 'REAL',
      },
    ];

    const res = evaluateShopRefund168h({
      shop,
      batches: [makeBatch('b_ord', shop.id, 'orders', 'REAL'), makeBatch('b_ref', shop.id, 'refunds', 'REAL')],
      orders,
      refunds,
      parseIssues: [],
      ruleConfig: { ...DEFAULT_RULE_CONFIG, minDenominator: 1 },
    });

    // 本批 4 单中：SUB-MULTI-PARTIAL (1) + SUB-167H59M (1) = 2；SUB-EXACT-168H 与 SUB-PENDING-REFUND 均不计入
    expect(res.currDenom).toBe(4);
    expect(res.currNumer).toBe(2);

    const exactEv = res.evidences.find((e) => e.subOrderIdRef === 'SUB-EXACT-168H');
    expect(exactEv?.isRefunded168h).toBe(false);
    expect(exactEv?.hasExact168hExclusion).toBe(true);

    const multiEv = res.evidences.find((e) => e.subOrderIdRef === 'SUB-MULTI-PARTIAL');
    expect(multiEv?.isRefunded168h).toBe(true);
    expect(multiEv?.successRefundEventCount).toBe(2);
  });

  it('验收样例③：两店同号子订单互不覆盖；美元与欧元分开列示不求和；无法解析时区进待核对清单且自动剥离买家PII', () => {
    const shopUS = makeShop({
      id: 'shop_us',
      name: '美国站',
      platform: 'amazon',
      site: 'US',
      reportTimezone: 'America/Los_Angeles',
      defaultCurrency: 'USD',
    });
    const shopDE = makeShop({
      id: 'shop_de',
      name: '德国站',
      platform: 'amazon',
      site: 'DE',
      reportTimezone: 'Europe/Berlin',
      defaultCurrency: 'EUR',
    });

    const csvUS = [
      'sub_order_id,order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone,buyer_name,phone',
      'SAME-SUB-001,ORD-1,SKU-A,美版商品,2026-12-03 10:00:00,paid,100,USD,America/Los_Angeles,John Doe,123456',
      'SAME-SUB-002,ORD-2,SKU-A,美版商品,2026-12-10 10:00:00,paid,120,USD,America/Los_Angeles,Jane Doe,654321',
      'BAD-TZ-003,ORD-3,SKU-A,非法时区行,2026-12-10 11:00:00,paid,80,USD,INVALID_MARS_TZ,Bob,999',
      'EUR-IN-US-004,ORD-4,SKU-A,欧元订单行,2026-12-10 12:00:00,paid,90,EUR,Europe/Berlin,Alice,888',
    ].join('\n');

    const parsedUS = parseImportBuffer({
      buffer: Buffer.from(csvUS, 'utf8'),
      shop: shopUS,
      dataType: 'orders',
      batchId: 'b_us_ord',
      dataOrigin: 'REAL',
    });

    // 检测到买家 PII 字段并剥离
    expect(parsedUS.detectedPiiHeaders).toEqual(expect.arrayContaining(['buyer_name', 'phone']));
    // 非法时区行进入待核对清单
    expect(parsedUS.issues.some((i) => i.code === 'UNKNOWN_TIMEZONE' && i.sourceRowNo === 4)).toBe(true);
    // 其余 3 条有效入库
    expect(parsedUS.orders).toHaveLength(3);

    // 德国站导入同一个 sub_order_id SAME-SUB-001 / SAME-SUB-002
    const csvDE = [
      'sub_order_id,order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
      'SAME-SUB-001,DE-1,SKU-DE,德版商品,2026-12-03 10:00:00,paid,200,EUR,Europe/Berlin',
      'SAME-SUB-002,DE-2,SKU-DE,德版商品,2026-12-10 10:00:00,paid,210,EUR,Europe/Berlin',
    ].join('\n');

    const parsedDE = parseImportBuffer({
      buffer: Buffer.from(csvDE, 'utf8'),
      shop: shopDE,
      dataType: 'orders',
      batchId: 'b_de_ord',
      dataOrigin: 'REAL',
    });

    const allOrders = [...parsedUS.orders, ...parsedDE.orders];
    const resUS = evaluateShopRefund168h({
      shop: shopUS,
      batches: [makeBatch('b_us_ord', 'shop_us', 'orders', 'REAL'), makeBatch('b_us_ref', 'shop_us', 'refunds', 'REAL')],
      orders: allOrders,
      refunds: [],
      parseIssues: parsedUS.issues,
      ruleConfig: { minDenominator: 1 },
    });
    const resDE = evaluateShopRefund168h({
      shop: shopDE,
      batches: [makeBatch('b_de_ord', 'shop_de', 'orders', 'REAL'), makeBatch('b_de_ref', 'shop_de', 'refunds', 'REAL')],
      orders: allOrders,
      refunds: [],
      parseIssues: parsedDE.issues,
      ruleConfig: { minDenominator: 1 },
    });

    // 两店各保留自己的同号订单
    expect(resUS.prevDenom).toBe(1);
    expect(resUS.currDenom).toBe(2); // SAME-SUB-002 (USD) + EUR-IN-US-004 (EUR)
    expect(resDE.prevDenom).toBe(1);
    expect(resDE.currDenom).toBe(1);

    // USD 与 EUR 各自独立列示，绝不跨币种相加
    const usdRow = resUS.currencyBreakdowns.find((c) => c.currency === 'USD');
    const eurRow = resUS.currencyBreakdowns.find((c) => c.currency === 'EUR');
    expect(usdRow?.currOrderAmount).toBe(120);
    expect(eurRow?.currOrderAmount).toBe(90);
    expect(resUS.parseIssueCount).toBeGreaterThanOrEqual(1);
  });
});
