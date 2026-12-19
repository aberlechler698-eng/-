import { OrderLine, RefundEvent } from '@inspector/core-engine';
import { DomesticPlatformId } from './common.js';
import { buildQianniuShopSummary, QianniuShopSummary } from './qianniu.js';

/**
 * 统一的跨平台店铺同步汇总结构（兼容千牛 QianniuShopSummary 与其余 5 大国内平台）。
 */
export type PlatformShopSummary = QianniuShopSummary & {
  platform: DomesticPlatformId;
  statusLegend: string;
};

const STATUS_LEGEND_BY_PLATFORM: Record<DomesticPlatformId, string> = {
  taobao: '待发货=WAIT_SELLER_SEND_GOODS · 已发货=WAIT_BUYER_CONFIRM_GOODS · 成功=TRADE_FINISHED · 退款关闭=TRADE_CLOSED',
  doudian: '待发货=2/105 · 已发货=3 · 已完成=5 · 售后完成=aftersale_status 12/refund_status 3（金额分→元）',
  jd: '已完成=FINISHED_L · 售后完成=status 10/60（注意：未发货取消退款需另行核对）',
  pinduoduo: '待发货=1 · 已发货=2 · 已签收=3 · 售后完成=10（字段结构需开发者登录后核验）',
  xiaohongshu: '待发货=4 · 已发货=6 · 已完成=7 · 售后完成=status 4（完成时间需调详情补全）',
  weixin_store: '待发货=20 · 待收货=30 · 已完成=100 · 售后完成=MERCHANT_REFUND_SUCCESS（游标翻页）',
};

/**
 * 生成任意国内电商平台的统一状态分布与退款结构拆分汇总。
 */
export function buildPlatformShopSummary(params: {
  platform: DomesticPlatformId;
  shopId: string;
  shopName: string;
  shopCode: string;
  orders: OrderLine[];
  refunds: RefundEvent[];
}): PlatformShopSummary {
  const base = buildQianniuShopSummary({
    shopId: params.shopId,
    shopName: params.shopName,
    shopCode: params.shopCode,
    orders: params.orders,
    refunds: params.refunds,
  });

  // 针对非淘宝平台补充基于各自数字/文本状态码的订单状态归类
  if (params.platform !== 'taobao') {
    const counts = { toShip: 0, shipped: 0, finished: 0, closedPaid: 0, unpaid: 0, other: 0 };
    for (const ord of params.orders) {
      const lbl = String(ord.platformMeta?.tradeStatusLabel ?? ord.paymentStatus ?? '');
      if (!ord.isPaid) counts.unpaid += 1;
      else if (lbl.includes('待发')) counts.toShip += 1;
      else if (lbl.includes('已发') || lbl.includes('待收货')) counts.shipped += 1;
      else if (lbl.includes('关') || lbl.includes('取消') || lbl.includes('退')) counts.closedPaid += 1;
      else counts.finished += 1;
    }
    base.tradeStatusCounts = counts;
    base.dataCoverageNote = STATUS_LEGEND_BY_PLATFORM[params.platform];
  }

  return {
    ...base,
    platform: params.platform,
    statusLegend: STATUS_LEGEND_BY_PLATFORM[params.platform],
  };
}
