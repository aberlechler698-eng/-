import { describe, expect, it } from 'vitest';
import { parseImportBuffer, Shop } from '../src/index.js';

const tbShop: Shop = {
  id: 'shop_tb_imp',
  code: 'CN-TB-IMP',
  name: '淘宝测试店',
  platform: 'taobao',
  site: 'CN',
  reportTimezone: 'Asia/Shanghai',
  defaultCurrency: 'CNY',
  ownerName: '张敏',
  dataSourceType: 'CSV_IMPORT',
  operatingMode: 'SELF_OPERATED',
  erpSource: '千牛导出',
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('千牛工作台导出 CSV 适配与 PII 剥离测试', () => {
  it('自动识别千牛订单表中文表头、保留发货时间与商品属性，并剥离买家会员名/联系手机', () => {
    const csv = [
      '订单编号,子订单编号,商家编码,宝贝标题,商品属性,订单付款时间,发货时间,订单状态,买家实际支付金额,买家会员名,联系手机',
      '2026120901,202612090101,SKU-A,咖啡机,颜色:黑;电压:220V,2026-12-09 10:00:00,2026-12-09 16:00:00,交易成功,299.00,张三买家,13800138000',
      '2026120902,202612090201,SKU-A,咖啡机,颜色:白;电压:220V,2026-12-09 11:00:00,,交易关闭,299.00,李四买家,13900139000',
      '2026120903,202612090301,SKU-A,咖啡机,颜色:白;电压:220V,2026-12-09 12:00:00,,等待买家付款,299.00,王五买家,13700137000',
    ].join('\n');

    const parsed = parseImportBuffer({
      buffer: Buffer.from(csv, 'utf8'),
      shop: tbShop,
      dataType: 'orders',
      batchId: 'b_ord',
      dataOrigin: 'REAL',
    });

    expect(parsed.detectedPiiHeaders).toEqual(expect.arrayContaining(['买家会员名', '联系手机']));
    expect(parsed.issues.some((i) => i.code === 'PII_STRIPPED')).toBe(true);
    expect(parsed.orders).toHaveLength(3);
    expect(parsed.orders[0].isPaid).toBe(true);
    expect(parsed.orders[0].platformMeta?.consignTime).toBe('2026-12-09 16:00:00');
    expect(parsed.orders[0].platformMeta?.skuProperties).toBe('颜色:黑;电压:220V');
    // 付款后关闭仍须留在分母
    expect(parsed.orders[1].isPaid).toBe(true);
    // 未付款排除
    expect(parsed.orders[2].isPaid).toBe(false);
  });

  it('自动识别千牛退款表中文表头与售中/售后、是否退货、客服介入状态', () => {
    const csv = [
      '退款编号,订单编号,子订单编号,退款状态,退款完结时间,退款金额,退款原因,售中/售后,是否退货,货物状态,客服介入状态',
      'R1,2026120901,202612090101,退款成功,2026-12-10 10:00:00,299.00,渗水,售后退款,true,BUYER_RETURNED_GOODS,小二介入中',
      'R2,2026120902,202612090201,买家已申请，等待卖家同意,,299.00,拍错,售中退款,false,BUYER_NOT_RECEIVED,无',
    ].join('\n');

    const parsed = parseImportBuffer({
      buffer: Buffer.from(csv, 'utf8'),
      shop: tbShop,
      dataType: 'refunds',
      batchId: 'b_ref',
      dataOrigin: 'REAL',
    });

    expect(parsed.refunds).toHaveLength(2);
    expect(parsed.refunds[0].refundOutcome).toBe('SUCCEEDED');
    expect(parsed.refunds[0].platformMeta?.hasGoodReturn).toBe(true);
    expect(parsed.refunds[0].platformMeta?.csStatus).toBe(2);
    expect(parsed.refunds[1].refundOutcome).toBe('PENDING');
    expect(parsed.refunds[1].platformMeta?.hasGoodReturn).toBe(false);
  });
});
