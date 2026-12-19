import { DateTime } from 'luxon';
import { computeBufferHash } from '@inspector/core-engine';

/**
 * 纯中国区国内电商演示数据（Asia/Shanghai + CNY）：
 * - T = 2026-12-22T00:00:00Z
 *   上批：[2026-12-01, 2026-12-08)
 *   本批：[2026-12-08, 2026-12-15)
 *   观察期：[2026-12-15, 2026-12-22)（不纳入比较）
 * - 淘宝旗舰店 · A 店（taobao / CN / Asia/Shanghai / CNY）：
 *   上批 6/300 (2.00%)；本批 18/300 (6.00%，+4.00pp 触发异常)
 *   其中 SKU-X 60 单 / 12 笔 168h 退款（含 1 笔两次部分退款仅计 1 次、1 笔恰好第 168 小时整排除、1 笔待退款排除）；
 *   其余 SKU-Y / SKU-Z 合计 240 单 / 6 笔退款；外加 15 笔观察期订单。
 * - 抖店精选店 · B 店（doudian / CN / Asia/Shanghai / CNY）：
 *   上批 5/200 (2.50%)；本批 4/200 (2.00%，未触发规则)；
 *   刻意包含与 A 店相同的子订单号 SHARED-SUB-0001 验证跨店不覆盖。
 * - 京东POP店 · C 店（jd / CN / Asia/Shanghai / CNY）：
 *   仅有订单表（上批 150 单 / 本批 160 单），刻意缺失退款表 → 归入“数据问题”。
 */
export function buildSection01DemoFixtures(): {
  shopAOrdersCsv: string;
  shopARefundsCsv: string;
  shopBOrdersCsv: string;
  shopBRefundsCsv: string;
  shopCOrdersCsv: string;
  coverageStartUtc: string;
  coverageEndUtc: string;
} {
  const coverageStartUtc = '2026-12-01T00:00:00.000Z';
  const coverageEndUtc = '2026-12-22T00:00:00.000Z';

  // --- 淘宝旗舰店 · A 店（完整对齐千牛工作台导出列） ---
  const aOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone,consign_time,sku_properties_name',
  ];
  const aRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone,refund_phase,has_good_return,good_status,cs_status',
  ];

  // A 店上批：300 笔（6 笔退款）
  for (let i = 1; i <= 300; i++) {
    const subId = i === 1 ? 'SHARED-SUB-0001' : `TB-CN-P-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-TB-P-${String(i).padStart(4, '0')}`;
    const isSkuX = i <= 60;
    const sku = isSkuX ? 'SKU-X' : i <= 180 ? 'SKU-Y' : 'SKU-Z';
    const pname = isSkuX ? '便携意式咖啡机 X（国标220V）' : i <= 180 ? '不锈钢滤杯套装 Y' : '硅胶隔热垫 Z';
    const skuProp = isSkuX ? '颜色:哑光黑;电压:220V' : i <= 180 ? '规格:51mm双份' : '颜色:暖灰';
    const amount = isSkuX ? 299.0 : i <= 180 ? 89.0 : 49.0;
    const dayOffset = (i - 1) % 7;
    const paidUtc = DateTime.fromISO('2026-12-01T08:00:00Z', { zone: 'UTC' }).plus({
      days: dayOffset,
      minutes: i % 50,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    const isRef = i <= 6;
    const isBeforeShip = isRef && i <= 2;
    const consignLocal = isBeforeShip ? '' : paidUtc.plus({ hours: 10 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    aOrdLines.push(
      `${ordId},${subId},${sku},${pname},${paidLocal},${isRef ? 'TRADE_CLOSED' : 'TRADE_FINISHED'},${amount},CNY,Asia/Shanghai,${consignLocal},${skuProp}`,
    );
    if (isRef) {
      const refLocal = paidUtc.plus({ hours: 48 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-P-${i},SUCCESS,${refLocal},${amount},CNY,买家拍错/发货前取消,false,false,Asia/Shanghai,onsale,${isBeforeShip ? 'false' : 'true'},${isBeforeShip ? 'BUYER_NOT_RECEIVED' : 'BUYER_RETURNED_GOODS'},1`,
      );
    }
  }

  // A 店本批：300 笔（SKU-X 60 笔中 12 笔 168h 退款；其余 240 笔中 6 笔 168h 退款）
  const skuXReasons = [
    '密封圈渗水（华东仓批次B）',
    '密封圈渗水（华东仓批次B）',
    '配件漏发/说明书缺失',
    '发货前取消',
    '外盒运输压损',
  ];
  for (let i = 1; i <= 300; i++) {
    const subId = `TB-CN-C-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-TB-C-${String(i).padStart(4, '0')}`;
    const isSkuX = i <= 60;
    const sku = isSkuX ? 'SKU-X' : i <= 180 ? 'SKU-Y' : 'SKU-Z';
    const pname = isSkuX ? '便携意式咖啡机 X（国标220V）' : i <= 180 ? '不锈钢滤杯套装 Y' : '硅胶隔热垫 Z';
    const skuProp = isSkuX ? '颜色:哑光黑;电压:220V' : i <= 180 ? '规格:51mm双份' : '颜色:暖灰';
    const amount = isSkuX ? 299.0 : i <= 180 ? 89.0 : 49.0;
    const dayOffset = (i - 1) % 7;
    const paidUtc = DateTime.fromISO('2026-12-08T08:00:00Z', { zone: 'UTC' }).plus({
      days: dayOffset,
      minutes: i % 50,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');

    const isSkuXRefund168 = isSkuX && i <= 12;
    const isOtherRefund168 = !isSkuX && i >= 61 && i <= 66;
    const isExact168Boundary = isSkuX && i === 13; // 恰好第 168 小时整成功退款 -> 不计入分子
    const isPendingOnly = isSkuX && i === 14; // 待退款状态 -> 不计入分子
    const isShippedOnly = !isSkuXRefund168 && !isOtherRefund168 && !isExact168Boundary && i % 9 === 0;
    const isUnshipped = isPendingOnly || (isOtherRefund168 && i <= 63);
    const payStatus =
      isSkuXRefund168 || isOtherRefund168 || isExact168Boundary
        ? 'TRADE_CLOSED'
        : isUnshipped
          ? 'WAIT_SELLER_SEND_GOODS'
          : isShippedOnly
            ? 'WAIT_BUYER_CONFIRM_GOODS'
            : 'TRADE_FINISHED';
    const consignLocal = isUnshipped
      ? ''
      : paidUtc.plus({ hours: 8 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    aOrdLines.push(
      `${ordId},${subId},${sku},${pname},${paidLocal},${payStatus},${amount},CNY,Asia/Shanghai,${consignLocal},${skuProp}`,
    );

    if (isSkuXRefund168) {
      const reason = skuXReasons[(i - 1) % skuXReasons.length];
      const beforeShip = reason === '发货前取消';
      const csStatus = i === 2 || i === 7 ? 2 : 1;
      if (i === 1) {
        const ref1Local = paidUtc.plus({ hours: 24 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
        const ref2Local = paidUtc.plus({ hours: 72 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
        aRefLines.push(
          `${ordId},${subId},RF-TB-C-1A,SUCCESS,${ref1Local},100.00,CNY,${reason},true,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,${csStatus}`,
        );
        aRefLines.push(
          `${ordId},${subId},RF-TB-C-1B,SUCCESS,${ref2Local},199.00,CNY,${reason},true,false,Asia/Shanghai,aftersale,false,BUYER_RECEIVED,${csStatus}`,
        );
      } else if (i === 12) {
        const refLocal = paidUtc
          .plus({ hours: 167, minutes: 59 })
          .setZone('Asia/Shanghai')
          .toFormat('yyyy-MM-dd HH:mm:ss');
        aRefLines.push(
          `${ordId},${subId},RF-TB-C-${i},SUCCESS,${refLocal},${amount},CNY,${reason},false,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,${csStatus}`,
        );
      } else {
        const refLocal = paidUtc
          .plus({ hours: 18 + i * 6 })
          .setZone('Asia/Shanghai')
          .toFormat('yyyy-MM-dd HH:mm:ss');
        aRefLines.push(
          `${ordId},${subId},RF-TB-C-${i},SUCCESS,${refLocal},${amount},CNY,${reason},false,false,Asia/Shanghai,${beforeShip ? 'onsale' : 'aftersale'},${beforeShip ? 'false' : 'true'},${beforeShip ? 'BUYER_NOT_RECEIVED' : 'BUYER_RETURNED_GOODS'},${csStatus}`,
        );
      }
    } else if (isOtherRefund168) {
      const beforeShip = i <= 63;
      const refLocal = paidUtc.plus({ hours: 36 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-C-${i},SUCCESS,${refLocal},${amount},CNY,买家拍错/发货前取消,false,false,Asia/Shanghai,onsale,${beforeShip ? 'false' : 'true'},${beforeShip ? 'BUYER_NOT_RECEIVED' : 'BUYER_RETURNED_GOODS'},1`,
      );
    } else if (isExact168Boundary) {
      const refLocal = paidUtc.plus({ hours: 168 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-C-BOUND168,SUCCESS,${refLocal},${amount},CNY,边界样本：恰好168小时整,false,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,1`,
      );
    } else if (isPendingOnly) {
      const refLocal = paidUtc.plus({ hours: 30 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-C-PEND,WAIT_SELLER_AGREE,${refLocal},${amount},CNY,待商家同意退款（不计入）,false,false,Asia/Shanghai,onsale,false,BUYER_NOT_RECEIVED,1`,
      );
    }
  }

  // A 店观察期订单（12 月 15 日至 21 日）：15 笔，不纳入对比
  for (let i = 1; i <= 15; i++) {
    const subId = `TB-CN-OBS-${String(i).padStart(4, '0')}`;
    const paidUtc = DateTime.fromISO('2026-12-16T10:00:00Z', { zone: 'UTC' }).plus({ hours: i * 6 });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    aOrdLines.push(
      `ORD-TB-OBS-${i},${subId},SKU-X,便携意式咖啡机 X（国标220V）,${paidLocal},WAIT_SELLER_SEND_GOODS,299.0,CNY,Asia/Shanghai,,颜色:哑光黑;电压:220V`,
    );
  }

  // --- 抖店精选店 · B 店（上批 5/200，本批 4/200，CNY）---
  const bOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
  ];
  const bRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
  ];

  for (let i = 1; i <= 200; i++) {
    const subId = i === 1 ? 'SHARED-SUB-0001' : `DY-CN-P-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-DY-P-${String(i).padStart(4, '0')}`;
    const sku = i <= 100 ? 'SKU-DY-LAMP' : 'SKU-DY-MUG';
    const pname = i <= 100 ? '护眼充电台灯（国标款）' : '陶瓷保温杯';
    const amount = i <= 100 ? 159.0 : 69.0;
    const paidUtc = DateTime.fromISO('2026-12-01T09:00:00Z', { zone: 'UTC' }).plus({
      days: (i - 1) % 7,
      minutes: i % 40,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    const isRef = i <= 5;
    bOrdLines.push(`${ordId},${subId},${sku},${pname},${paidLocal},${isRef ? 'refunded' : 'paid'},${amount},CNY,Asia/Shanghai`);
    if (isRef) {
      const refLocal = paidUtc.plus({ hours: 40 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      bRefLines.push(`${ordId},${subId},RF-DY-P-${i},succeeded,${refLocal},${amount},CNY,直播间拍错改地址,false,false,Asia/Shanghai`);
    }
  }

  for (let i = 1; i <= 200; i++) {
    const subId = `DY-CN-C-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-DY-C-${String(i).padStart(4, '0')}`;
    const sku = i <= 100 ? 'SKU-DY-LAMP' : 'SKU-DY-MUG';
    const pname = i <= 100 ? '护眼充电台灯（国标款）' : '陶瓷保温杯';
    const amount = i <= 100 ? 159.0 : 69.0;
    const paidUtc = DateTime.fromISO('2026-12-08T09:00:00Z', { zone: 'UTC' }).plus({
      days: (i - 1) % 7,
      minutes: i % 40,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    const isRef = i <= 4;
    bOrdLines.push(`${ordId},${subId},${sku},${pname},${paidLocal},${isRef ? 'refunded' : 'paid'},${amount},CNY,Asia/Shanghai`);
    if (isRef) {
      const refLocal = paidUtc.plus({ hours: 32 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      bRefLines.push(`${ordId},${subId},RF-DY-C-${i},succeeded,${refLocal},${amount},CNY,颜色选错,false,false,Asia/Shanghai`);
    }
  }

  // --- 京东POP店 · C 店（仅导入订单，刻意缺退款表，CNY）---
  const cOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
  ];
  for (let i = 1; i <= 150; i++) {
    const subId = `JD-CN-P-${String(i).padStart(4, '0')}`;
    const paidUtc = DateTime.fromISO('2026-12-01T10:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    cOrdLines.push(`ORD-JD-P-${i},${subId},SKU-JD-GRIND,静音电动磨豆机（国标220V）,${paidLocal},paid,269.00,CNY,Asia/Shanghai`);
  }
  for (let i = 1; i <= 160; i++) {
    const subId = `JD-CN-C-${String(i).padStart(4, '0')}`;
    const paidUtc = DateTime.fromISO('2026-12-08T10:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    cOrdLines.push(`ORD-JD-C-${i},${subId},SKU-JD-GRIND,静音电动磨豆机（国标220V）,${paidLocal},paid,269.00,CNY,Asia/Shanghai`);
  }

  return {
    shopAOrdersCsv: aOrdLines.join('\n'),
    shopARefundsCsv: aRefLines.join('\n'),
    shopBOrdersCsv: bOrdLines.join('\n'),
    shopBRefundsCsv: bRefLines.join('\n'),
    shopCOrdersCsv: cOrdLines.join('\n'),
    coverageStartUtc,
    coverageEndUtc,
  };
}

/**
 * 供用户在页面上直接下载并亲手测试导入流程的中国区标准模板与验收样例 CSV
 */
export function getDownloadableSampleFiles(): Record<string, { fileName: string; content: string; note: string }> {
  // 京东 C 店补传退款表：上批 2/150 (1.33%)，本批 10/160 (6.25%，+4.92pp 触发异常)
  const cRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
  ];
  for (let i = 1; i <= 2; i++) {
    const subId = `JD-CN-P-${String(i).padStart(4, '0')}`;
    const paidUtc = DateTime.fromISO('2026-12-01T10:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    const refLocal = paidUtc.plus({ hours: 48 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    cRefLines.push(`ORD-JD-P-${i},${subId},RF-JD-P-${i},succeeded,${refLocal},269.00,CNY,买家拍重取消,false,false,Asia/Shanghai`);
  }
  for (let i = 1; i <= 10; i++) {
    const subId = `JD-CN-C-${String(i).padStart(4, '0')}`;
    const paidUtc = DateTime.fromISO('2026-12-08T10:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    const refLocal = paidUtc.plus({ hours: 36 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    cRefLines.push(`ORD-JD-C-${i},${subId},RF-JD-C-${i},succeeded,${refLocal},269.00,CNY,机身异响/退货退款,false,false,Asia/Shanghai`);
  }

  // 淘宝 A 店补传更正退款表：补录 2 笔迟到成功退款，触发“已修订”并保留旧结论和人工记录
  const aCorrectionLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
    'ORD-TB-C-0015,TB-CN-C-0015,RF-TB-C-SUPP-15,succeeded,2026-12-10 10:00:00,299.00,CNY,补录：密封圈渗水（华东仓批次B）,false,false,Asia/Shanghai',
    'ORD-TB-C-0016,TB-CN-C-0016,RF-TB-C-SUPP-16,succeeded,2026-12-11 10:00:00,299.00,CNY,补录：密封圈渗水（华东仓批次B）,false,false,Asia/Shanghai',
  ];

  // 时区异常与 PII 自动剥离测试表
  const tzAndPiiTestLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone,buyer_name,phone',
    'ORD-TZ-1,SUB-TZ-OK-1,SKU-X,便携意式咖啡机 X,2026-12-10 09:00:00,paid,299.00,CNY,Asia/Shanghai,测试买家甲,13800138000',
    'ORD-TZ-2,SUB-TZ-BAD-2,SKU-X,便携意式咖啡机 X,2026-12-10 09:30:00,paid,299.00,CNY,INVALID_TIMEZONE_XYZ,测试买家乙,13900139000',
  ];

  return {
    orders_template: {
      fileName: '标准模板_中国区已支付订单表.csv',
      note: '中国区标准已支付子订单 CSV 模板（Asia/Shanghai + CNY，无买家敏感字段）',
      content:
        'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone\n' +
        'ORD-20261201-01,SUB-20261201-01,SKU-DEMO-1,示例商品A,2026-12-01 10:00:00,paid,199.00,CNY,Asia/Shanghai\n',
    },
    refunds_template: {
      fileName: '标准模板_中国区退款明细表.csv',
      note: '中国区标准退款明细 CSV 模板（区分退款成功与待退款状态）',
      content:
        'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone\n' +
        'ORD-20261201-01,SUB-20261201-01,RF-001,succeeded,2026-12-03 10:00:00,199.00,CNY,质量/规格问题,false,false,Asia/Shanghai\n',
    },
    shop_c_refunds_supplement: {
      fileName: 'C店_京东POP_补传退款表.csv',
      note: '上传给京东 C 店后，C 店将从“退款表缺失”解锁为可比较状态',
      content: cRefLines.join('\n'),
    },
    shop_a_refunds_correction: {
      fileName: 'A店_淘宝旗舰店_补传更正退款表.csv',
      note: '上传给淘宝 A 店后，本批退款从 18 升至 20，系统自动标为“已修订”并保留旧结论及人工处理记录',
      content: aCorrectionLines.join('\n'),
    },
    qianniu_orders_template: {
      fileName: '千牛导出模板_已卖出宝贝订单表.csv',
      note: '与千牛卖家中心导出的中文表头对齐（含发货时间/商品属性，并演示买家会员名/联系手机自动剥离）',
      content:
        '订单编号,子订单编号,商家编码,宝贝标题,商品属性,订单付款时间,发货时间,订单状态,买家实际支付金额,买家会员名,联系手机\n' +
        '202612090001,20261209000101,TB-SKU-HEATER,桌面暖风机（国标220V）,颜色分类:米白色;功率:1200W,2026-12-09 10:15:00,2026-12-09 16:30:00,交易成功,129.00,示例买家(将被剥离),13800000000\n',
    },
    qianniu_refunds_template: {
      fileName: '千牛导出模板_退款售后管理表.csv',
      note: '与千牛退款管理中文表头及状态对齐（支持仅退款/退货退款、售中/售后、客服介入状态）',
      content:
        '退款编号,订单编号,子订单编号,退款状态,退款完结时间,退款金额,退款原因,售中/售后,是否退货,货物状态,客服介入状态\n' +
        'TBRF-20261210-01,202612090001,20261209000101,退款成功,2026-12-11 14:20:00,129.00,7天无理由退货,售后退款,true,BUYER_RETURNED_GOODS,1\n',
    },
    timezone_and_pii_test: {
      fileName: '异常时区与敏感列剥离测试_订单表.csv',
      note: '演示无法解析的时区自动进入待核对清单，以及买家姓名/电话列被自动剥离',
      content: tzAndPiiTestLines.join('\n'),
    },
  };
}

export function hashString(s: string): string {
  return computeBufferHash(Buffer.from(s, 'utf8'));
}
