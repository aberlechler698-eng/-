import { DateTime } from 'luxon';

/**
 * 全功能展示专用 · 脱敏仿真数据集（覆盖中国区 6 大电商平台与全部诊断维度）
 *
 * 所有记录严格标注 dataOrigin = 'DEMO'，无任何真实买家 PII（部分CSV刻意包含模拟敏感列以演示自动剥离）。
 * 覆盖场景：
 * 1. 淘宝旗舰店 · A 店（taobao）：率升型严重异常（Rate Shift：2.00% -> 7.00%，+5.00pp）+ SKU-X 集中爆发
 *    + 待发货超 24h/36h 压单 + 客服介入 + 两次部分退款去重 + 恰好 168h 整排除 + 待退款排除 + 观察期订单
 * 2. 抖店精选店 · B 店（doudian）：辛普森悖论/结构变化主导（Mix Shift：3.00% -> 12.50%，+9.50pp）
 *    但各 SKU 自身退款率几乎未变，用于演示 Kitagawa 分解与本地 AI 避免误判！同时含 SHARED-SUB-0001 跨店隔离样本。
 * 3. 京东POP店 · C 店（jd）：缺失退款表 -> 数据问题单列，绝不误计为零退款率。
 * 4. 拼多多专营店 · D 店（pinduoduo）：低样本量（48/52 < 100）防误报 + 模拟买家敏感列自动剥离 + 非法时区异常行。
 * 5. 小红书集合店 · E 店（xiaohongshu）：健康稳定对照基线店（2.00% -> 1.90%）。
 * 6. 微信小店 · F 店（weixin_store）：轻微波动未触线（2.50% -> 4.38%，+1.88pp）+ OAuth 令牌即将到期预警。
 */
export function buildShowcaseDemoFixtures(): {
  coverageStartUtc: string;
  coverageEndUtc: string;
  shopAOrdersCsv: string;
  shopARefundsCsv: string;
  shopBOrdersCsv: string;
  shopBRefundsCsv: string;
  shopCOrdersCsv: string;
  shopPddOrdersCsv: string;
  shopPddRefundsCsv: string;
  shopXhsOrdersCsv: string;
  shopXhsRefundsCsv: string;
  shopWxOrdersCsv: string;
  shopWxRefundsCsv: string;
} {
  const coverageStartUtc = '2026-12-01T00:00:00.000Z';
  const coverageEndUtc = '2026-12-22T00:00:00.000Z';

  // ── 1. 淘宝旗舰店 · A 店（率升型严重异常 + 待发货压单） ──
  const aOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone,consign_time,sku_properties_name',
  ];
  const aRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone,refund_phase,has_good_return,good_status,cs_status',
  ];

  // 上批 300 单：6 退（SKU-X 2/60=3.33%，SKU-Y 2/120=1.67%，SKU-Z 2/120=1.67%）
  for (let i = 1; i <= 300; i++) {
    const subId = i === 1 ? 'SHARED-SUB-0001' : `TB-SHW-P-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-TB-SP-${String(i).padStart(4, '0')}`;
    const isX = i <= 60;
    const isY = i > 60 && i <= 180;
    const sku = isX ? 'SKU-X' : isY ? 'SKU-Y' : 'SKU-Z';
    const pname = isX ? '便携意式咖啡机 X（国标220V）' : isY ? '不锈钢滤杯套装 Y' : '硅胶隔热垫 Z';
    const skuProp = isX ? '颜色:哑光黑;电压:220V' : isY ? '规格:51mm双份' : '颜色:暖灰';
    const amount = isX ? 299.0 : isY ? 89.0 : 49.0;
    const paidUtc = DateTime.fromISO('2026-12-01T08:00:00Z', { zone: 'UTC' }).plus({
      days: (i - 1) % 7,
      minutes: i % 50,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    const isRef = i <= 2 || (i >= 61 && i <= 62) || (i >= 181 && i <= 182);
    const consignLocal = paidUtc.plus({ hours: 10 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    aOrdLines.push(
      `${ordId},${subId},${sku},${pname},${paidLocal},${isRef ? 'TRADE_CLOSED' : 'TRADE_FINISHED'},${amount},CNY,Asia/Shanghai,${consignLocal},${skuProp}`,
    );
    if (isRef) {
      const refLocal = paidUtc.plus({ hours: 46 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-SP-${i},SUCCESS,${refLocal},${amount},CNY,买家拍错/发货前取消,false,false,Asia/Shanghai,onsale,false,BUYER_NOT_RECEIVED,1`,
      );
    }
  }

  // 本批 300 单：21 退（7.00%，+5.00pp）— SKU-X 15/60=25.0%，SKU-Y 3/120=2.5%，SKU-Z 3/120=2.5%
  const skuXReasons = [
    '密封圈渗水（华东仓批次B）',
    '密封圈渗水（华东仓批次B）',
    '密封圈渗水（华东仓批次B）',
    '配件漏发/说明书缺失',
    '外盒运输压损',
  ];
  for (let i = 1; i <= 300; i++) {
    const subId = `TB-SHW-C-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-TB-SC-${String(i).padStart(4, '0')}`;
    const isX = i <= 60;
    const isY = i > 60 && i <= 180;
    const sku = isX ? 'SKU-X' : isY ? 'SKU-Y' : 'SKU-Z';
    const pname = isX ? '便携意式咖啡机 X（国标220V）' : isY ? '不锈钢滤杯套装 Y' : '硅胶隔热垫 Z';
    const skuProp = isX ? '颜色:哑光黑;电压:220V' : isY ? '规格:51mm双份' : '颜色:暖灰';
    const amount = isX ? 299.0 : isY ? 89.0 : 49.0;
    const paidUtc = DateTime.fromISO('2026-12-08T08:00:00Z', { zone: 'UTC' }).plus({
      days: (i - 1) % 7,
      minutes: i % 50,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');

    const isXRef = isX && i <= 15;
    const isYRef = isY && i <= 63;
    const isZRef = !isX && !isY && i <= 183;
    const isExact168 = isX && i === 16;
    const isPending = isX && i === 17;
    const isRef = isXRef || isYRef || isZRef;
    const payStatus = isRef || isExact168
      ? 'TRADE_CLOSED'
      : isPending
        ? 'WAIT_SELLER_SEND_GOODS'
        : 'TRADE_FINISHED';
    const consignLocal = isPending
      ? ''
      : paidUtc.plus({ hours: 9 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');

    aOrdLines.push(
      `${ordId},${subId},${sku},${pname},${paidLocal},${payStatus},${amount},CNY,Asia/Shanghai,${consignLocal},${skuProp}`,
    );

    if (isXRef) {
      const reason = skuXReasons[(i - 1) % skuXReasons.length];
      const csStatus = i <= 4 ? 2 : 1;
      if (i === 1) {
        // 两次部分退款仅计 1 笔子订单
        const r1 = paidUtc.plus({ hours: 20 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
        const r2 = paidUtc.plus({ hours: 68 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
        aRefLines.push(
          `${ordId},${subId},RF-TB-SC-1A,SUCCESS,${r1},100.00,CNY,${reason},true,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,${csStatus}`,
        );
        aRefLines.push(
          `${ordId},${subId},RF-TB-SC-1B,SUCCESS,${r2},199.00,CNY,${reason},true,false,Asia/Shanghai,aftersale,false,BUYER_RECEIVED,${csStatus}`,
        );
      } else {
        const refLocal = paidUtc
          .plus({ hours: Math.min(167, 18 + i * 7), minutes: i === 15 ? 59 : 0 })
          .setZone('Asia/Shanghai')
          .toFormat('yyyy-MM-dd HH:mm:ss');
        aRefLines.push(
          `${ordId},${subId},RF-TB-SC-${i},SUCCESS,${refLocal},${amount},CNY,${reason},false,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,${csStatus}`,
        );
      }
    } else if (isYRef || isZRef) {
      const refLocal = paidUtc.plus({ hours: 38 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-SC-${i},SUCCESS,${refLocal},${amount},CNY,7天无理由/尺码不合适,false,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,1`,
      );
    } else if (isExact168) {
      const refLocal = paidUtc.plus({ hours: 168 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-SC-B168,SUCCESS,${refLocal},${amount},CNY,边界样本：恰好168小时整（排除）,false,false,Asia/Shanghai,aftersale,true,BUYER_RETURNED_GOODS,1`,
      );
    } else if (isPending) {
      const refLocal = paidUtc.plus({ hours: 28 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      aRefLines.push(
        `${ordId},${subId},RF-TB-SC-PEND,WAIT_SELLER_AGREE,${refLocal},${amount},CNY,待商家同意退款（排除）,false,false,Asia/Shanghai,onsale,false,BUYER_NOT_RECEIVED,1`,
      );
    }
  }

  // 观察期订单（含 10 笔待发货压单，分布在 2026-12-16 ~ 2026-12-18，演示 >24h / >36h 压单预警）
  for (let i = 1; i <= 16; i++) {
    const subId = `TB-SHW-OBS-${String(i).padStart(4, '0')}`;
    const isWaitShip = i <= 10;
    const paidUtc = DateTime.fromISO('2026-12-16T06:00:00Z', { zone: 'UTC' }).plus({ hours: i * 4 });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    aOrdLines.push(
      `ORD-TB-SOBS-${i},${subId},SKU-X,便携意式咖啡机 X（国标220V）,${paidLocal},${isWaitShip ? 'WAIT_SELLER_SEND_GOODS' : 'WAIT_BUYER_CONFIRM_GOODS'},299.0,CNY,Asia/Shanghai,${isWaitShip ? '' : paidUtc.plus({ hours: 6 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},颜色:哑光黑;电压:220V`,
    );
  }

  // ── 2. 抖店精选店 · B 店（辛普森悖论 / Mix Shift 演示） ──
  // 上批 200 单：爆款连衣裙 20 单 / 4 退 (20.0%)，保温杯 180 单 / 2 退 (1.11%) → 合计 6/200 (3.00%)
  // 本批 200 单：爆款连衣裙 120 单 / 24 退 (20.0%)，保温杯 80 单 / 1 退 (1.25%) → 合计 25/200 (12.50%, +9.50pp!)
  const bOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
  ];
  const bRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
  ];

  for (let i = 1; i <= 200; i++) {
    const subId = i === 1 ? 'SHARED-SUB-0001' : `DY-SHW-P-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-DY-SP-${String(i).padStart(4, '0')}`;
    const isDress = i <= 20;
    const sku = isDress ? 'SKU-DY-DRESS' : 'SKU-DY-MUG';
    const pname = isDress ? '直播爆款针织连衣裙（高退货类目）' : '日用陶瓷保温杯（标品）';
    const amount = isDress ? 199.0 : 69.0;
    const paidUtc = DateTime.fromISO('2026-12-01T09:00:00Z', { zone: 'UTC' }).plus({
      days: (i - 1) % 7,
      minutes: i % 40,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    const isRef = (isDress && i <= 4) || (!isDress && i >= 21 && i <= 22);
    bOrdLines.push(
      `${ordId},${subId},${sku},${pname},${paidLocal},${isRef ? 'refunded' : 'paid'},${amount},CNY,Asia/Shanghai`,
    );
    if (isRef) {
      const refLocal = paidUtc.plus({ hours: 42 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      bRefLines.push(
        `${ordId},${subId},RF-DY-SP-${i},succeeded,${refLocal},${amount},CNY,${isDress ? '尺码偏小/试穿退回' : '颜色选错'},false,false,Asia/Shanghai`,
      );
    }
  }

  for (let i = 1; i <= 200; i++) {
    const subId = `DY-SHW-C-${String(i).padStart(4, '0')}`;
    const ordId = `ORD-DY-SC-${String(i).padStart(4, '0')}`;
    const isDress = i <= 120;
    const sku = isDress ? 'SKU-DY-DRESS' : 'SKU-DY-MUG';
    const pname = isDress ? '直播爆款针织连衣裙（高退货类目）' : '日用陶瓷保温杯（标品）';
    const amount = isDress ? 199.0 : 69.0;
    const paidUtc = DateTime.fromISO('2026-12-08T09:00:00Z', { zone: 'UTC' }).plus({
      days: (i - 1) % 7,
      minutes: i % 40,
    });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    const isRef = (isDress && i <= 24) || (!isDress && i === 121);
    bOrdLines.push(
      `${ordId},${subId},${sku},${pname},${paidLocal},${isRef ? 'refunded' : 'paid'},${amount},CNY,Asia/Shanghai`,
    );
    if (isRef) {
      const refLocal = paidUtc.plus({ hours: 36 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
      bRefLines.push(
        `${ordId},${subId},RF-DY-SC-${i},succeeded,${refLocal},${amount},CNY,${isDress ? '尺码偏小/试穿退回' : '拍多退回'},false,false,Asia/Shanghai`,
      );
    }
  }

  // ── 3. 京东POP店 · C 店（刻意缺失退款表） ──
  const cOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
  ];
  for (let i = 1; i <= 150; i++) {
    const paidUtc = DateTime.fromISO('2026-12-01T10:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    cOrdLines.push(
      `ORD-JD-SP-${i},JD-SHW-P-${String(i).padStart(4, '0')},SKU-JD-GRIND,静音电动磨豆机,${paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},paid,269.00,CNY,Asia/Shanghai`,
    );
  }
  for (let i = 1; i <= 160; i++) {
    const paidUtc = DateTime.fromISO('2026-12-08T10:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    cOrdLines.push(
      `ORD-JD-SC-${i},JD-SHW-C-${String(i).padStart(4, '0')},SKU-JD-GRIND,静音电动磨豆机,${paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},paid,269.00,CNY,Asia/Shanghai`,
    );
  }

  // ── 4. 拼多多专营店 · D 店（低样本防误报 + 模拟 PII 列剥离 + 非法时区异常行） ──
  const pddOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone,buyer_name,phone',
  ];
  const pddRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
  ];
  for (let i = 1; i <= 48; i++) {
    const paidUtc = DateTime.fromISO('2026-12-01T11:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    pddOrdLines.push(
      `ORD-PDD-P-${i},PDD-SHW-P-${String(i).padStart(4, '0')},SKU-PDD-MOP,平板拖把替换装,${paidLocal},${i === 1 ? 'refunded' : 'paid'},39.90,CNY,Asia/Shanghai,模拟买家(自动剥离),13800000000`,
    );
    if (i === 1) {
      pddRefLines.push(
        `ORD-PDD-P-${i},PDD-SHW-P-${String(i).padStart(4, '0')},RF-PDD-P-1,succeeded,${paidUtc.plus({ hours: 24 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},39.90,CNY,拍错规格,false,false,Asia/Shanghai`,
      );
    }
  }
  for (let i = 1; i <= 52; i++) {
    const paidUtc = DateTime.fromISO('2026-12-08T11:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    const paidLocal = paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss');
    pddOrdLines.push(
      `ORD-PDD-C-${i},PDD-SHW-C-${String(i).padStart(4, '0')},SKU-PDD-MOP,平板拖把替换装,${paidLocal},${i <= 6 ? 'refunded' : 'paid'},39.90,CNY,Asia/Shanghai,模拟买家(自动剥离),13900000000`,
    );
    if (i <= 6) {
      pddRefLines.push(
        `ORD-PDD-C-${i},PDD-SHW-C-${String(i).padStart(4, '0')},RF-PDD-C-${i},succeeded,${paidUtc.plus({ hours: 30 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},39.90,CNY,包装破损,false,false,Asia/Shanghai`,
      );
    }
  }
  // 2 行非法时区错误行（演示数据治理拦截，不污染统计）
  pddOrdLines.push(
    'ORD-PDD-BAD-1,PDD-SHW-BAD-0001,SKU-PDD-MOP,平板拖把替换装,2026-12-10 10:00:00,paid,39.90,CNY,INVALID_TZ_XYZ,模拟买家丙,13700000000',
  );
  pddOrdLines.push(
    'ORD-PDD-BAD-2,PDD-SHW-BAD-0002,SKU-PDD-MOP,平板拖把替换装,2026-12-11 10:00:00,paid,39.90,CNY,BAD_ZONE_123,模拟买家丁,13600000000',
  );

  // ── 5. 小红书集合店 · E 店（健康正常基线） ──
  const xhsOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
  ];
  const xhsRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
  ];
  for (let i = 1; i <= 200; i++) {
    const paidUtc = DateTime.fromISO('2026-12-01T12:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    xhsOrdLines.push(
      `ORD-XHS-P-${i},XHS-SHW-P-${String(i).padStart(4, '0')},SKU-XHS-CANDLE,木质香薰蜡烛礼盒,${paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},${i <= 4 ? 'refunded' : 'paid'},128.00,CNY,Asia/Shanghai`,
    );
    if (i <= 4) {
      xhsRefLines.push(
        `ORD-XHS-P-${i},XHS-SHW-P-${String(i).padStart(4, '0')},RF-XHS-P-${i},succeeded,${paidUtc.plus({ hours: 40 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},128.00,CNY,香型不喜欢,false,false,Asia/Shanghai`,
      );
    }
  }
  for (let i = 1; i <= 210; i++) {
    const paidUtc = DateTime.fromISO('2026-12-08T12:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    xhsOrdLines.push(
      `ORD-XHS-C-${i},XHS-SHW-C-${String(i).padStart(4, '0')},SKU-XHS-CANDLE,木质香薰蜡烛礼盒,${paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},${i <= 4 ? 'refunded' : 'paid'},128.00,CNY,Asia/Shanghai`,
    );
    if (i <= 4) {
      xhsRefLines.push(
        `ORD-XHS-C-${i},XHS-SHW-C-${String(i).padStart(4, '0')},RF-XHS-C-${i},succeeded,${paidUtc.plus({ hours: 44 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},128.00,CNY,礼盒赠送重复,false,false,Asia/Shanghai`,
      );
    }
  }

  // ── 6. 微信小店 · F 店（轻度波动未触线 + 即将到期授权提醒） ──
  const wxOrdLines = [
    'order_id,sub_order_id,sku,product_name,paid_at,payment_status,amount,currency,timezone',
  ];
  const wxRefLines = [
    'order_id,sub_order_id,refund_id,refund_status,refund_success_at,refund_amount,currency,refund_reason,is_partial,is_shipping_only,timezone',
  ];
  for (let i = 1; i <= 160; i++) {
    const paidUtc = DateTime.fromISO('2026-12-01T13:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    wxOrdLines.push(
      `ORD-WX-P-${i},WX-SHW-P-${String(i).padStart(4, '0')},SKU-WX-TEA,手冲白茶试饮组合,${paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},${i <= 4 ? 'refunded' : 'paid'},79.00,CNY,Asia/Shanghai`,
    );
    if (i <= 4) {
      wxRefLines.push(
        `ORD-WX-P-${i},WX-SHW-P-${String(i).padStart(4, '0')},RF-WX-P-${i},succeeded,${paidUtc.plus({ hours: 30 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},79.00,CNY,地址填错重拍,false,false,Asia/Shanghai`,
      );
    }
  }
  for (let i = 1; i <= 160; i++) {
    const paidUtc = DateTime.fromISO('2026-12-08T13:00:00Z', { zone: 'UTC' }).plus({ days: (i - 1) % 7 });
    wxOrdLines.push(
      `ORD-WX-C-${i},WX-SHW-C-${String(i).padStart(4, '0')},SKU-WX-TEA,手冲白茶试饮组合,${paidUtc.setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},${i <= 7 ? 'refunded' : 'paid'},79.00,CNY,Asia/Shanghai`,
    );
    if (i <= 7) {
      wxRefLines.push(
        `ORD-WX-C-${i},WX-SHW-C-${String(i).padStart(4, '0')},RF-WX-C-${i},succeeded,${paidUtc.plus({ hours: 34 }).setZone('Asia/Shanghai').toFormat('yyyy-MM-dd HH:mm:ss')},79.00,CNY,物流延误取消,false,false,Asia/Shanghai`,
      );
    }
  }

  return {
    coverageStartUtc,
    coverageEndUtc,
    shopAOrdersCsv: aOrdLines.join('\n'),
    shopARefundsCsv: aRefLines.join('\n'),
    shopBOrdersCsv: bOrdLines.join('\n'),
    shopBRefundsCsv: bRefLines.join('\n'),
    shopCOrdersCsv: cOrdLines.join('\n'),
    shopPddOrdersCsv: pddOrdLines.join('\n'),
    shopPddRefundsCsv: pddRefLines.join('\n'),
    shopXhsOrdersCsv: xhsOrdLines.join('\n'),
    shopXhsRefundsCsv: xhsRefLines.join('\n'),
    shopWxOrdersCsv: wxOrdLines.join('\n'),
    shopWxRefundsCsv: wxRefLines.join('\n'),
  };
}
