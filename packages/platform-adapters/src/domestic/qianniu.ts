/**
 * 千牛工作台（淘宝 / 天猫卖家中心）口径同步字典与结构化模型。
 *
 * 严格遵循以下边界：
 * 1. 所有订单状态、退款状态、售中/售后阶段、仅退款/退货退款标识均对齐淘宝 TOP 官方文档与千牛卖家中心常见展示文案。
 * 2. 严禁采集或存储任何买家敏感信息（receiver_name / receiver_mobile / receiver_phone / receiver_address / buyer_nick 等）。
 * 3. 本模块纯无副作用，供 platform-adapters、core-engine、API 服务及前端对照复用。
 */

import { OrderLine, RefundEvent } from '@inspector/core-engine';

/** 千牛订单主状态枚举（含常见 TOP 返回值） */
export type QianniuTradeStatus =
  | 'TRADE_NO_CREATE_PAY'
  | 'WAIT_BUYER_PAY'
  | 'PAY_PENDING'
  | 'WAIT_SELLER_SEND_GOODS'
  | 'SELLER_CONSIGNED_PART'
  | 'WAIT_BUYER_CONFIRM_GOODS'
  | 'TRADE_BUYER_SIGNED'
  | 'TRADE_FINISHED'
  | 'TRADE_CLOSED'
  | 'TRADE_CLOSED_BY_TAOBAO'
  | 'ALL_WAIT_PAY'
  | 'ALL_CLOSED'
  | 'UNKNOWN';

/** 千牛退款状态枚举（对齐 taobao.refunds.receive.get） */
export type QianniuRefundStatus =
  | 'WAIT_SELLER_AGREE'
  | 'WAIT_BUYER_RETURN_GOODS'
  | 'WAIT_SELLER_CONFIRM_GOODS'
  | 'SELLER_REFUSE_BUYER'
  | 'CLOSED'
  | 'SUCCESS'
  | 'NO_REFUND'
  | 'UNKNOWN';

/** 千牛订单状态中文展示与口径映射 */
export const QIANNIU_TRADE_STATUS_META: Record<
  QianniuTradeStatus,
  { label: string; group: 'unpaid' | 'to_ship' | 'shipped' | 'finished' | 'closed' | 'other'; countsAsPaidWhenHasPayTime: boolean }
> = {
  TRADE_NO_CREATE_PAY: { label: '没有创建支付宝交易', group: 'unpaid', countsAsPaidWhenHasPayTime: false },
  WAIT_BUYER_PAY: { label: '等待买家付款', group: 'unpaid', countsAsPaidWhenHasPayTime: false },
  PAY_PENDING: { label: '付款确认中（外卡/延时）', group: 'unpaid', countsAsPaidWhenHasPayTime: false },
  WAIT_SELLER_SEND_GOODS: { label: '等待卖家发货（已付款）', group: 'to_ship', countsAsPaidWhenHasPayTime: true },
  SELLER_CONSIGNED_PART: { label: '卖家部分发货', group: 'shipped', countsAsPaidWhenHasPayTime: true },
  WAIT_BUYER_CONFIRM_GOODS: { label: '卖家已发货（待确认收货）', group: 'shipped', countsAsPaidWhenHasPayTime: true },
  TRADE_BUYER_SIGNED: { label: '买家已签收（货到付款）', group: 'shipped', countsAsPaidWhenHasPayTime: true },
  TRADE_FINISHED: { label: '交易成功', group: 'finished', countsAsPaidWhenHasPayTime: true },
  TRADE_CLOSED: { label: '交易关闭（付款后全额退款等）', group: 'closed', countsAsPaidWhenHasPayTime: true },
  TRADE_CLOSED_BY_TAOBAO: { label: '未付款关闭（系统/买家取消）', group: 'closed', countsAsPaidWhenHasPayTime: false },
  ALL_WAIT_PAY: { label: '等待付款（总单）', group: 'unpaid', countsAsPaidWhenHasPayTime: false },
  ALL_CLOSED: { label: '已关闭（总单）', group: 'closed', countsAsPaidWhenHasPayTime: false },
  UNKNOWN: { label: '未知状态', group: 'other', countsAsPaidWhenHasPayTime: true },
};

/** 千牛退款状态中文展示与本系统 outcome 映射 */
export const QIANNIU_REFUND_STATUS_META: Record<
  QianniuRefundStatus,
  {
    label: string;
    outcome: 'SUCCEEDED' | 'PENDING' | 'REJECTED' | 'CANCELLED' | 'UNKNOWN';
    needsSellerAction: boolean;
  }
> = {
  WAIT_SELLER_AGREE: { label: '买家已申请，等待卖家同意', outcome: 'PENDING', needsSellerAction: true },
  WAIT_BUYER_RETURN_GOODS: { label: '卖家已同意，等待买家退货', outcome: 'PENDING', needsSellerAction: false },
  WAIT_SELLER_CONFIRM_GOODS: { label: '买家已退货，等待卖家确认收货', outcome: 'PENDING', needsSellerAction: true },
  SELLER_REFUSE_BUYER: { label: '卖家拒绝退款', outcome: 'REJECTED', needsSellerAction: false },
  CLOSED: { label: '退款关闭', outcome: 'CANCELLED', needsSellerAction: false },
  SUCCESS: { label: '退款成功', outcome: 'SUCCEEDED', needsSellerAction: false },
  NO_REFUND: { label: '无退款', outcome: 'CANCELLED', needsSellerAction: false },
  UNKNOWN: { label: '未知退款状态', outcome: 'UNKNOWN', needsSellerAction: false },
};

/** 千牛货物状态中文说明 */
export const QIANNIU_GOOD_STATUS_LABEL: Record<string, string> = {
  BUYER_NOT_RECEIVED: '买家未收到货',
  BUYER_RECEIVED: '买家已收到货',
  BUYER_RETURNED_GOODS: '买家已退货',
};

/** 千牛工作台字段 ↔ TOP API 字段 ↔ 导出 CSV 表头 ↔ 本系统字段 ↔ 隐私策略对照表 */
export interface QianniuFieldMappingItem {
  domain: '订单' | '子订单' | '退款售后' | '隐私剥离';
  qianniuLabel: string;
  topApiField: string;
  exportHeaders: string[];
  internalField: string;
  syncPolicy: 'SYNCED' | 'DERIVED' | 'STRIPPED_PII';
  note: string;
}

export const QIANNIU_FIELD_MAPPINGS: QianniuFieldMappingItem[] = [
  {
    domain: '订单',
    qianniuLabel: '订单编号（主单号）',
    topApiField: 'tid',
    exportHeaders: ['订单编号', '主订单编号'],
    internalField: 'orderId',
    syncPolicy: 'SYNCED',
    note: '淘宝主交易编号',
  },
  {
    domain: '订单',
    qianniuLabel: '订单付款时间',
    topApiField: 'pay_time',
    exportHeaders: ['订单付款时间', '付款时间'],
    internalField: 'paidAtUtc / paidAtRaw',
    syncPolicy: 'SYNCED',
    note: '按北京时间 Asia/Shanghai 解析入库，168h 起算点',
  },
  {
    domain: '订单',
    qianniuLabel: '发货时间',
    topApiField: 'consign_time',
    exportHeaders: ['发货时间', '订单发货时间'],
    internalField: 'platformMeta.consignTime',
    syncPolicy: 'SYNCED',
    note: '用于区分“发货前仅退款”与“发货后退货退款”',
  },
  {
    domain: '订单',
    qianniuLabel: '订单状态',
    topApiField: 'status',
    exportHeaders: ['订单状态'],
    internalField: 'paymentStatus / platformMeta.tradeStatus',
    syncPolicy: 'SYNCED',
    note: 'TRADE_CLOSED 若含 pay_time 仍保留在分母中',
  },
  {
    domain: '子订单',
    qianniuLabel: '子订单编号',
    topApiField: 'orders.order[].oid',
    exportHeaders: ['子订单编号', '子订单号'],
    internalField: 'subOrderId',
    syncPolicy: 'SYNCED',
    note: '168h 早期退款率唯一计数粒度（去重）',
  },
  {
    domain: '子订单',
    qianniuLabel: '商家编码 / SKU',
    topApiField: 'orders.order[].outer_sku_id / outer_iid',
    exportHeaders: ['商家编码', 'SKU编码'],
    internalField: 'sku',
    syncPolicy: 'SYNCED',
    note: '优先取 outer_sku_id，次选 outer_iid、sku_id、num_iid',
  },
  {
    domain: '子订单',
    qianniuLabel: '宝贝标题 / 商品名称',
    topApiField: 'orders.order[].title',
    exportHeaders: ['宝贝标题', '商品标题', '商品名称'],
    internalField: 'productName',
    syncPolicy: 'SYNCED',
    note: '用于 SKU 归因与下钻展示',
  },
  {
    domain: '子订单',
    qianniuLabel: '商品属性（规格）',
    topApiField: 'orders.order[].sku_properties_name',
    exportHeaders: ['商品属性', 'SKU属性'],
    internalField: 'platformMeta.skuProperties',
    syncPolicy: 'SYNCED',
    note: '颜色/尺码/电压等，便于核查批次规格问题',
  },
  {
    domain: '子订单',
    qianniuLabel: '实付金额',
    topApiField: 'orders.order[].payment',
    exportHeaders: ['买家实际支付金额', '实付金额'],
    internalField: 'amount (CNY)',
    syncPolicy: 'SYNCED',
    note: '人民币分列展示',
  },
  {
    domain: '退款售后',
    qianniuLabel: '退款编号',
    topApiField: 'refund_id',
    exportHeaders: ['退款编号', '退款单号'],
    internalField: 'refundId',
    syncPolicy: 'SYNCED',
    note: '同一子单多次部分退款分子仅计 1 次',
  },
  {
    domain: '退款售后',
    qianniuLabel: '退款状态',
    topApiField: 'status',
    exportHeaders: ['退款状态'],
    internalField: 'refundStatusRaw / refundOutcome',
    syncPolicy: 'SYNCED',
    note: '仅 SUCCESS 计为成功退款，待卖家同意/待退货不计入分子',
  },
  {
    domain: '退款售后',
    qianniuLabel: '退款完结时间',
    topApiField: 'end_time',
    exportHeaders: ['退款完结时间', '退款成功时间'],
    internalField: 'refundSuccessAtUtc',
    syncPolicy: 'SYNCED',
    note: '严格区分 modified 与 end_time；缺失时告警提示',
  },
  {
    domain: '退款售后',
    qianniuLabel: '售中 / 售后阶段',
    topApiField: 'refund_phase',
    exportHeaders: ['售中/售后', '退款阶段'],
    internalField: 'platformMeta.refundPhase',
    syncPolicy: 'SYNCED',
    note: 'onsale=售中退款，aftersale=售后退款',
  },
  {
    domain: '退款售后',
    qianniuLabel: '是否需要退货（仅退款/退货退款）',
    topApiField: 'has_good_return',
    exportHeaders: ['是否退货', '退款类型'],
    internalField: 'platformMeta.hasGoodReturn / refundTypeLabel',
    syncPolicy: 'DERIVED',
    note: 'false=仅退款，true=退货退款',
  },
  {
    domain: '退款售后',
    qianniuLabel: '客服介入状态',
    topApiField: 'cs_status',
    exportHeaders: ['客服介入状态', '小二介入状态'],
    internalField: 'platformMeta.csStatus',
    syncPolicy: 'SYNCED',
    note: '标记淘宝小二介入纠纷单，供运营优先核查',
  },
  {
    domain: '退款售后',
    qianniuLabel: '货物状态 / 退货物流',
    topApiField: 'good_status / company_name / sid',
    exportHeaders: ['货物状态', '退货物流公司'],
    internalField: 'platformMeta.goodStatus / logisticsCompany',
    syncPolicy: 'SYNCED',
    note: '辅助定位运输压损与仓配异常',
  },
  {
    domain: '隐私剥离',
    qianniuLabel: '收货人姓名 / 手机 / 电话 / 地址 / 买家昵称',
    topApiField: 'receiver_* / buyer_nick',
    exportHeaders: ['收货人姓名', '联系手机', '联系电话', '收货地址', '买家会员名', '买家留言'],
    internalField: '(不请求 / 强制剥离)',
    syncPolicy: 'STRIPPED_PII',
    note: 'TOP 请求字段白名单剔除 + 导表管线强制拦截',
  },
];

/** 千牛工作台同步汇总结构 */
export interface QianniuShopSummary {
  shopId: string;
  shopName: string;
  shopCode: string;
  tradeTotal: number;
  tradeStatusCounts: {
    toShip: number;
    shipped: number;
    finished: number;
    closedPaid: number;
    unpaid: number;
    other: number;
  };
  refundTotal: number;
  refundStatusCounts: {
    waitSellerAgree: number;
    waitBuyerReturn: number;
    waitSellerConfirm: number;
    sellerRefused: number;
    succeeded: number;
    closed: number;
    unknown: number;
  };
  refundBreakdown: {
    onsaleCount: number;
    aftersaleCount: number;
    refundOnlyCount: number;
    returnRefundCount: number;
    beforeShipCount: number;
    afterShipCount: number;
    csIntervenedCount: number;
    needsSellerActionCount: number;
  };
  topReasons: Array<{ reason: string; count: number }>;
  dataCoverageNote: string;
}

/**
 * 基于已归一化的 OrderLine / RefundEvent 生成与千牛工作台一致的汇总看板数据。
 */
export function buildQianniuShopSummary(params: {
  shopId: string;
  shopName: string;
  shopCode: string;
  orders: OrderLine[];
  refunds: RefundEvent[];
}): QianniuShopSummary {
  const { shopId, shopName, shopCode, orders, refunds } = params;

  const tradeStatusCounts = {
    toShip: 0,
    shipped: 0,
    finished: 0,
    closedPaid: 0,
    unpaid: 0,
    other: 0,
  };

  const consignedBySubOrder = new Map<string, boolean>();
  let hasConsignMeta = false;

  for (const ord of orders) {
    const rawTradeStatus = String(ord.platformMeta?.tradeStatus ?? ord.paymentStatus ?? '').toUpperCase();
    const consignTime = String(ord.platformMeta?.consignTime ?? '').trim();
    if (consignTime) {
      hasConsignMeta = true;
      consignedBySubOrder.set(ord.subOrderId, true);
    } else if (ord.platformMeta && 'consignTime' in ord.platformMeta) {
      hasConsignMeta = true;
      consignedBySubOrder.set(ord.subOrderId, false);
    }

    if (rawTradeStatus in QIANNIU_TRADE_STATUS_META) {
      const meta = QIANNIU_TRADE_STATUS_META[rawTradeStatus as QianniuTradeStatus];
      if (meta.group === 'to_ship') tradeStatusCounts.toShip += 1;
      else if (meta.group === 'shipped') tradeStatusCounts.shipped += 1;
      else if (meta.group === 'finished') tradeStatusCounts.finished += 1;
      else if (meta.group === 'closed' && ord.isPaid) tradeStatusCounts.closedPaid += 1;
      else if (meta.group === 'unpaid') tradeStatusCounts.unpaid += 1;
      else tradeStatusCounts.other += 1;
    } else if (!ord.isPaid) {
      tradeStatusCounts.unpaid += 1;
    } else if (rawTradeStatus.includes('REFUNDED') || rawTradeStatus.includes('CLOSED')) {
      tradeStatusCounts.closedPaid += 1;
    } else {
      tradeStatusCounts.finished += 1;
    }
  }

  const refundStatusCounts = {
    waitSellerAgree: 0,
    waitBuyerReturn: 0,
    waitSellerConfirm: 0,
    sellerRefused: 0,
    succeeded: 0,
    closed: 0,
    unknown: 0,
  };

  const refundBreakdown = {
    onsaleCount: 0,
    aftersaleCount: 0,
    refundOnlyCount: 0,
    returnRefundCount: 0,
    beforeShipCount: 0,
    afterShipCount: 0,
    csIntervenedCount: 0,
    needsSellerActionCount: 0,
  };

  const reasonCounts = new Map<string, number>();

  for (const rf of refunds) {
    const raw = String(rf.refundStatusRaw ?? '').toUpperCase();
    if (raw === 'WAIT_SELLER_AGREE') {
      refundStatusCounts.waitSellerAgree += 1;
      refundBreakdown.needsSellerActionCount += 1;
    } else if (raw === 'WAIT_BUYER_RETURN_GOODS') {
      refundStatusCounts.waitBuyerReturn += 1;
    } else if (raw === 'WAIT_SELLER_CONFIRM_GOODS') {
      refundStatusCounts.waitSellerConfirm += 1;
      refundBreakdown.needsSellerActionCount += 1;
    } else if (raw === 'SELLER_REFUSE_BUYER' || rf.refundOutcome === 'REJECTED') {
      refundStatusCounts.sellerRefused += 1;
    } else if (raw === 'SUCCESS' || rf.refundOutcome === 'SUCCEEDED') {
      refundStatusCounts.succeeded += 1;
    } else if (raw === 'CLOSED' || rf.refundOutcome === 'CANCELLED') {
      refundStatusCounts.closed += 1;
    } else if (rf.refundOutcome === 'PENDING') {
      refundStatusCounts.waitSellerAgree += 1;
      refundBreakdown.needsSellerActionCount += 1;
    } else {
      refundStatusCounts.unknown += 1;
    }

    const phase = String(rf.platformMeta?.refundPhase ?? '').toLowerCase();
    if (phase === 'onsale' || phase.includes('售中')) refundBreakdown.onsaleCount += 1;
    else if (phase === 'aftersale' || phase.includes('售后')) refundBreakdown.aftersaleCount += 1;

    const hasGoodReturn = rf.platformMeta?.hasGoodReturn;
    if (hasGoodReturn === true || hasGoodReturn === 'true' || String(rf.platformMeta?.refundTypeLabel ?? '').includes('退货')) {
      refundBreakdown.returnRefundCount += 1;
    } else if (hasGoodReturn === false || hasGoodReturn === 'false' || String(rf.platformMeta?.refundTypeLabel ?? '').includes('仅退款')) {
      refundBreakdown.refundOnlyCount += 1;
    }

    const consigned = consignedBySubOrder.get(rf.subOrderId);
    const goodStatus = String(rf.platformMeta?.goodStatus ?? '').toUpperCase();
    if (consigned === false || goodStatus === 'BUYER_NOT_RECEIVED') {
      refundBreakdown.beforeShipCount += 1;
    } else if (consigned === true || goodStatus === 'BUYER_RECEIVED' || goodStatus === 'BUYER_RETURNED_GOODS') {
      refundBreakdown.afterShipCount += 1;
    }

    const csStatus = Number(rf.platformMeta?.csStatus ?? 0);
    if (Number.isFinite(csStatus) && csStatus > 1) {
      refundBreakdown.csIntervenedCount += 1;
    }

    const reason = (rf.refundReason || '').trim();
    if (reason) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }

  const topReasons = Array.from(reasonCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  const dataCoverageNote = hasConsignMeta
    ? '已包含千牛发货时间（consign_time）字段，可准确区分发货前/发货后退款。'
    : '当前批次未含发货时间列，发货前/发货后拆分仅依据退款货物状态推断（建议通过 TOP OAuth 同步或导出含“发货时间”的千牛报表）。';

  return {
    shopId,
    shopName,
    shopCode,
    tradeTotal: orders.length,
    tradeStatusCounts,
    refundTotal: refunds.length,
    refundStatusCounts,
    refundBreakdown,
    topReasons,
    dataCoverageNote,
  };
}
