import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import {
  BatchDataType,
  DataOrigin,
  OrderLine,
  ParseIssue,
  RefundEvent,
  RefundOutcome,
  Shop,
} from './types.js';
import { parseTimestampToUtc } from './timezone.js';

export interface ColumnMapping {
  orderId?: string;
  subOrderId?: string;
  sku?: string;
  productName?: string;
  paidAt?: string;
  paymentStatus?: string;
  amount?: string;
  currency?: string;
  timezone?: string;
  refundId?: string;
  refundStatus?: string;
  refundSuccessAt?: string;
  refundAmount?: string;
  refundReason?: string;
  isPartial?: string;
  isShippingOnly?: string;
  // 千牛工作台扩展业务列（非 PII）
  consignTime?: string;
  skuProperties?: string;
  refundPhase?: string;
  hasGoodReturn?: string;
  refundType?: string;
  goodStatus?: string;
  csStatus?: string;
}

export interface ImportPreviewResult {
  fileHash: string;
  headers: string[];
  detectedPiiHeaders: string[];
  suggestedMapping: ColumnMapping;
  totalRows: number;
  validRows: number;
  issueRows: number;
  inferredCoverageStartUtc: string | null;
  inferredCoverageEndUtc: string | null;
  sampleRows: Record<string, unknown>[];
  issuesPreview: ParseIssue[];
}

export interface ParsedImportPayload {
  fileHash: string;
  headers: string[];
  detectedPiiHeaders: string[];
  mappingUsed: ColumnMapping;
  totalRows: number;
  orders: OrderLine[];
  refunds: RefundEvent[];
  issues: ParseIssue[];
  inferredCoverageStartUtc: string | null;
  inferredCoverageEndUtc: string | null;
}

/**
 * 隐私边界：明确拦截并忽略买家个人信息字段（首版不采集也不入库）
 */
const PII_HEADER_PATTERNS = [
  /buyer[_\s-]?name/i,
  /buyer[_\s-]?nick/i,
  /customer[_\s-]?name/i,
  /recipient/i,
  /phone|mobile|tel/i,
  /email|mail/i,
  /address|street|zip|postal/i,
  /chat|message|conversation/i,
  /password|secret|token/i,
  /买家姓名|买家会员名|买家昵称|买家留言|旺旺|收货人|收货人姓名|收货地址|联系手机|联系电话|手机号|身份证|邮箱|聊天记录|密码|令牌/,
];

const HEADER_ALIASES: Record<keyof ColumnMapping, string[]> = {
  orderId: ['order_id', 'orderid', 'parent_order_sn', 'order_sn', '订单号', '主订单号', '订单编号', '主订单编号', '父订单号', '抖店订单号'],
  subOrderId: [
    'sub_order_id',
    'suborderid',
    'order_item_id',
    'line_item_id',
    'ordersn',
    '子订单号',
    '子订单编号',
    '子订单标识',
    '订单行id',
    '售后单对应子单号',
  ],
  sku: ['sku', 'seller_sku', 'merchant_sku', 'item_sku', 'outer_sku_id', '商品sku', 'sku编码', '商品编码', '商家编码', '宝贝id', 'sku_id', 'skuid'],
  productName: ['product_name', 'item_title', 'title', 'sku_name', '商品名称', '商品标题', '宝贝标题', '选购商品'],
  paidAt: [
    'paid_at',
    'payment_time',
    'pay_time',
    'gmt_pay_success',
    'placed_at',
    'date_paid_gmt',
    '支付时间',
    '付款时间',
    '订单付款时间',
    '确认时间',
    '下单付款时间',
  ],
  paymentStatus: ['payment_status', 'pay_status', 'order_status', '支付状态', '付款状态', '订单状态'],
  amount: [
    'amount',
    'paid_amount',
    'order_amount',
    'item_amount',
    '支付金额',
    '订单金额',
    '实付金额',
    '买家实际支付金额',
    '买家应付货款',
    '金额',
  ],
  currency: ['currency', 'currency_code', '币种', '原币种'],
  timezone: ['timezone', 'tz', 'report_timezone', '时区', '原始时区'],
  refundId: ['refund_id', 'refund_sn', 'return_sn', 'transaction_id', '退款流水号', '退款单号', '退款编号', '售后单号', '服务单号'],
  refundStatus: ['refund_status', 'return_status', 'after_sales_status', '退款状态', '售后状态', '服务单状态'],
  refundSuccessAt: [
    'refund_success_at',
    'refund_time',
    'finished_at',
    'event_time',
    'processed_at',
    'end_time',
    '退款成功时间',
    '退款完成时间',
    '退款完结时间',
    '售后完成时间',
  ],
  refundAmount: ['refund_amount', 'refund_fee', 'amount', '退款金额', '退回金额', '买家退款金额', '实退金额'],
  refundReason: ['refund_reason', 'reason', 'cancel_reason', '退款原因', '取消原因'],
  isPartial: ['is_partial', 'partial_refund', '是否部分退款'],
  isShippingOnly: ['is_shipping_only', 'shipping_only', '仅退运费', '是否仅退运费'],
  consignTime: ['consign_time', 'shipped_at', '发货时间', '订单发货时间'],
  skuProperties: ['sku_properties_name', 'sku_properties', '商品属性', 'sku属性', '销售属性'],
  refundPhase: ['refund_phase', '售中/售后', '退款阶段'],
  hasGoodReturn: ['has_good_return', '是否退货', '需要退货'],
  refundType: ['refund_type', '退款类型', '售后类型'],
  goodStatus: ['good_status', '货物状态'],
  csStatus: ['cs_status', '客服介入状态', '小二介入状态', '是否小二介入'],
};

export function computeBufferHash(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * 解析 CSV 或 XLSX 文件为原始行数组，并自动过滤敏感 PII 字段列。
 * 针对无 BOM 的 UTF-8 CSV（如千牛卖家中心常见导出文件），先按 UTF-8 字符串解码再交给 SheetJS，
 * 避免 SheetJS 默认按 Latin1/ANSI 解析导致中文表头与状态值乱码。
 */
export function readSpreadsheetRows(buffer: Buffer): {
  headers: string[];
  detectedPiiHeaders: string[];
  rows: Record<string, unknown>[];
} {
  const isZipXlsx = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  const isOleXls = buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;

  // raw: true 防止 SheetJS 把 CSV 中的 ISO 时间字符串擅自改写成 M/d/yy 短日期格式
  const workbook =
    isZipXlsx || isOleXls
      ? XLSX.read(buffer, { type: 'buffer', raw: true, cellDates: false })
      : XLSX.read(buffer.toString('utf8').replace(/^\uFEFF/, ''), {
          type: 'string',
          raw: true,
          cellDates: false,
        });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { headers: [], detectedPiiHeaders: [], rows: [] };
  }
  const sheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  const headerSet = new Set<string>();
  for (const row of rawRows) {
    Object.keys(row).forEach((k) => headerSet.add(k.trim()));
  }
  const allHeaders = Array.from(headerSet);

  const detectedPiiHeaders: string[] = [];
  const safeHeaders: string[] = [];
  for (const h of allHeaders) {
    if (PII_HEADER_PATTERNS.some((re) => re.test(h))) {
      detectedPiiHeaders.push(h);
    } else {
      safeHeaders.push(h);
    }
  }

  // 从每行中彻底剥离敏感字段，保证后续管线绝不接触买家 PII
  const sanitizedRows = rawRows.map((row) => {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      const trimmed = k.trim();
      if (!detectedPiiHeaders.includes(trimmed)) {
        clean[trimmed] = typeof v === 'string' ? v.trim() : v;
      }
    }
    return clean;
  });

  return { headers: safeHeaders, detectedPiiHeaders, rows: sanitizedRows };
}

export function autoSuggestMapping(headers: string[], dataType: BatchDataType): ColumnMapping {
  const lowerMap = new Map<string, string>();
  for (const h of headers) {
    lowerMap.set(h.toLowerCase().replace(/[\s-]/g, '_'), h);
    lowerMap.set(h.toLowerCase(), h);
  }

  const pick = (key: keyof ColumnMapping): string | undefined => {
    for (const alias of HEADER_ALIASES[key]) {
      const direct = lowerMap.get(alias.toLowerCase());
      if (direct) return direct;
      const norm = lowerMap.get(alias.toLowerCase().replace(/[\s-]/g, '_'));
      if (norm) return norm;
    }
    return undefined;
  };

  if (dataType === 'orders') {
    return {
      orderId: pick('orderId'),
      subOrderId: pick('subOrderId'),
      sku: pick('sku'),
      productName: pick('productName'),
      paidAt: pick('paidAt'),
      paymentStatus: pick('paymentStatus'),
      amount: pick('amount'),
      currency: pick('currency'),
      timezone: pick('timezone'),
      consignTime: pick('consignTime'),
      skuProperties: pick('skuProperties'),
    };
  }

  return {
    orderId: pick('orderId'),
    subOrderId: pick('subOrderId'),
    refundId: pick('refundId'),
    refundStatus: pick('refundStatus'),
    refundSuccessAt: pick('refundSuccessAt'),
    refundAmount: pick('refundAmount'),
    currency: pick('currency'),
    refundReason: pick('refundReason'),
    isPartial: pick('isPartial'),
    isShippingOnly: pick('isShippingOnly'),
    timezone: pick('timezone'),
    refundPhase: pick('refundPhase'),
    hasGoodReturn: pick('hasGoodReturn'),
    refundType: pick('refundType'),
    goodStatus: pick('goodStatus'),
    csStatus: pick('csStatus'),
  };
}

function parseOptionalNumber(val: unknown): number | null {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const cleaned = String(val).replace(/[,¥$€£\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalBool(val: unknown): boolean {
  const s = String(val ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y' || s === '是';
}

/**
 * 识别支付状态（已退款订单仍属于“已支付”，必须留在分母内！）
 */
export function isPaidOrderStatus(statusRaw: string): boolean {
  const s = statusRaw.trim().toLowerCase();
  if (!s) return true; // 若源表本身是“已支付订单导出表”且未带状态列，默认视为已支付
  const unpaid = [
    'unpaid',
    'pending_payment',
    'created',
    'failed',
    'void',
    'wait_buyer_pay',
    'trade_no_create_pay',
    'trade_closed_by_taobao',
    'pay_pending',
    '未支付',
    '待付款',
    '等待买家付款',
    '没有创建支付宝交易',
    '支付失败',
    '未付款关闭',
  ];
  if (unpaid.some((u) => s === u || s.includes(u))) {
    return false;
  }
  const paid = [
    'paid',
    'completed',
    'shipped',
    'delivered',
    'refunded',
    'partially_refunded',
    'success',
    'wait_seller_send_goods',
    'wait_buyer_confirm_goods',
    'seller_consigned_part',
    'trade_buyer_signed',
    'trade_finished',
    'trade_closed',
    '已支付',
    '已付款',
    '等待卖家发货',
    '卖家部分发货',
    '卖家已发货',
    '已发货',
    '买家已签收',
    '交易成功',
    '已完成',
    '已退款',
    '部分退款',
    '交易关闭',
  ];
  return paid.some((p) => s === p || s.includes(p));
}

/**
 * 严格区分“退款申请成功/待退款”与“退款已完成”（对齐 21 平台清单中 TikTok/Walmart/Shopify 约束）
 */
export function classifyRefundOutcome(statusRaw: string, isShippingOnly: boolean): RefundOutcome {
  if (isShippingOnly) return 'SHIPPING_ONLY';
  const s = statusRaw.trim().toLowerCase();
  if (!s) return 'UNKNOWN';

  // 明确排除仅“申请获批/待退款/发起中”的状态，防止提前计入成功退款
  const pendingMarkers = [
    'return_or_refund_request_success',
    'refund_initiated',
    'wait_seller_agree',
    'wait_buyer_return_goods',
    'wait_seller_confirm_goods',
    'pending',
    'processing',
    'requested',
    'approved',
    'awaiting',
    '待退款',
    '处理中',
    '申请中',
    '已同意',
    '等待卖家同意',
    '等待买家退货',
    '等待卖家确认收货',
  ];
  if (pendingMarkers.some((m) => s === m || s.includes(m))) {
    return 'PENDING';
  }

  const rejectedMarkers = ['rejected', 'declined', 'denied', 'failed', 'seller_refuse_buyer', '卖家拒绝', '已拒绝', '拒绝', '失败'];
  if (rejectedMarkers.some((m) => s === m || s.includes(m))) {
    return 'REJECTED';
  }

  const cancelledMarkers = ['cancelled', 'canceled', 'closed_no_refund', 'withdrawn', 'no_refund', 'closed', '退款关闭', '无退款', '已取消', '撤销'];
  if (cancelledMarkers.some((m) => s === m || s.includes(m))) {
    return 'CANCELLED';
  }

  const succeededMarkers = [
    'return_or_refund_request_complete',
    'refund_issued',
    'refund_ok',
    'refund_success',
    'finished',
    'succeeded',
    'success',
    'completed',
    'refunded',
    '退款成功',
    '已退款',
    '退款完成',
    '退款完结',
  ];
  if (succeededMarkers.some((m) => s === m || s.includes(m))) {
    return 'SUCCEEDED';
  }

  return 'UNKNOWN';
}

export function parseImportBuffer(params: {
  buffer: Buffer;
  shop: Shop;
  dataType: BatchDataType;
  batchId: string;
  dataOrigin: DataOrigin;
  mappingOverride?: ColumnMapping;
}): ParsedImportPayload {
  const { buffer, shop, dataType, batchId, dataOrigin, mappingOverride } = params;
  const fileHash = computeBufferHash(buffer);
  const { headers, detectedPiiHeaders, rows } = readSpreadsheetRows(buffer);
  const suggested = autoSuggestMapping(headers, dataType);
  const mappingUsed: ColumnMapping = { ...suggested, ...(mappingOverride ?? {}) };

  const orders: OrderLine[] = [];
  const refunds: RefundEvent[] = [];
  const issues: ParseIssue[] = [];

  if (detectedPiiHeaders.length > 0) {
    issues.push({
      batchId,
      shopId: shop.id,
      dataType,
      sourceRowNo: 0,
      code: 'PII_STRIPPED',
      severity: 'warning',
      message: `检测到敏感列 [${detectedPiiHeaders.join(', ')}]，已按数据边界自动忽略，不入库。`,
      rawSnippet: detectedPiiHeaders.join(', '),
    });
  }

  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;

  rows.forEach((row, index) => {
    const sourceRowNo = index + 2; // 第 1 行为表头
    const get = (col?: string) => (col ? String(row[col] ?? '').trim() : '');

    if (dataType === 'orders') {
      const subOrderId = get(mappingUsed.subOrderId);
      if (!subOrderId) {
        issues.push({
          batchId,
          shopId: shop.id,
          dataType,
          sourceRowNo,
          code: 'MISSING_SUB_ORDER_ID',
          severity: 'error',
          message: '缺少稳定的子订单标识，无法按子订单口径入库',
          rawSnippet: JSON.stringify(row).slice(0, 180),
        });
        return;
      }

      const paidAtCell = mappingUsed.paidAt ? row[mappingUsed.paidAt] : '';
      const paidAtRaw = get(mappingUsed.paidAt);
      const rowTz = get(mappingUsed.timezone);
      const ts = parseTimestampToUtc(
        typeof paidAtCell === 'number' ? paidAtCell : paidAtRaw,
        rowTz || undefined,
        shop.reportTimezone,
      );
      if (!ts.ok) {
        issues.push({
          batchId,
          shopId: shop.id,
          dataType,
          sourceRowNo,
          code: ts.code,
          severity: 'error',
          message: ts.message,
          rawSnippet: JSON.stringify({ subOrderId, paidAtRaw, rowTz }),
        });
        return;
      }

      minTs = Math.min(minTs, ts.utcMillis);
      maxTs = Math.max(maxTs, ts.utcMillis);

      const paymentStatus = get(mappingUsed.paymentStatus) || 'paid';
      const currency = (get(mappingUsed.currency) || shop.defaultCurrency || '').toUpperCase();
      const amount = parseOptionalNumber(mappingUsed.amount ? row[mappingUsed.amount] : null);

      const consignTime = get(mappingUsed.consignTime);
      const skuProperties = get(mappingUsed.skuProperties);
      const platformMeta =
        consignTime || skuProperties || paymentStatus
          ? {
              ...(consignTime ? { consignTime, isConsigned: true } : {}),
              ...(skuProperties ? { skuProperties } : {}),
              tradeStatusLabel: paymentStatus,
            }
          : undefined;

      orders.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: get(mappingUsed.orderId) || subOrderId,
        subOrderId,
        sku: get(mappingUsed.sku) || '(未填SKU)',
        productName: get(mappingUsed.productName) || get(mappingUsed.sku) || '(未填商品名称)',
        paidAtRaw,
        paidAtUtc: ts.utcIso,
        sourceTimezone: ts.resolvedZone,
        paymentStatus,
        isPaid: isPaidOrderStatus(paymentStatus),
        amount,
        currency: currency || 'UNKNOWN',
        batchId,
        sourceRowNo,
        dataOrigin,
        ...(platformMeta ? { platformMeta } : {}),
      });
    } else {
      const subOrderId = get(mappingUsed.subOrderId);
      const isShippingOnly = parseOptionalBool(
        mappingUsed.isShippingOnly ? row[mappingUsed.isShippingOnly] : false,
      );
      const refundStatusRaw = get(mappingUsed.refundStatus);
      const outcome = classifyRefundOutcome(refundStatusRaw, isShippingOnly);

      if (!subOrderId && !isShippingOnly) {
        issues.push({
          batchId,
          shopId: shop.id,
          dataType,
          sourceRowNo,
          code: 'UNATTRIBUTABLE_REFUND',
          severity: 'error',
          message: '退款行缺少对应子订单标识（非仅退运费），无法归属到商品行',
          rawSnippet: JSON.stringify(row).slice(0, 180),
        });
        return;
      }

      const refundAtCell = mappingUsed.refundSuccessAt ? row[mappingUsed.refundSuccessAt] : '';
      const refundAtRaw = get(mappingUsed.refundSuccessAt);
      const refundAtInput = typeof refundAtCell === 'number' ? refundAtCell : refundAtRaw;
      const rowTz = get(mappingUsed.timezone);
      let refundSuccessAtUtc: string | null = null;
      let resolvedZone = shop.reportTimezone;

      if (outcome === 'SUCCEEDED') {
        const ts = parseTimestampToUtc(refundAtInput, rowTz || undefined, shop.reportTimezone);
        if (!ts.ok) {
          issues.push({
            batchId,
            shopId: shop.id,
            dataType,
            sourceRowNo,
            code: ts.code,
            severity: 'error',
            message: `成功退款行时间解析失败：${ts.message}`,
            rawSnippet: JSON.stringify({ subOrderId, refundAtRaw, rowTz }),
          });
          return;
        }
        refundSuccessAtUtc = ts.utcIso;
        resolvedZone = ts.resolvedZone;
        minTs = Math.min(minTs, ts.utcMillis);
        maxTs = Math.max(maxTs, ts.utcMillis);
      } else if (refundAtRaw) {
        const ts = parseTimestampToUtc(refundAtInput, rowTz || undefined, shop.reportTimezone);
        if (ts.ok) {
          refundSuccessAtUtc = ts.utcIso;
          resolvedZone = ts.resolvedZone;
          minTs = Math.min(minTs, ts.utcMillis);
          maxTs = Math.max(maxTs, ts.utcMillis);
        } else if (ts.code === 'UNKNOWN_TIMEZONE') {
          issues.push({
            batchId,
            shopId: shop.id,
            dataType,
            sourceRowNo,
            code: ts.code,
            severity: 'error',
            message: ts.message,
            rawSnippet: JSON.stringify({ subOrderId, refundAtRaw, rowTz }),
          });
          return;
        }
      }

      if (outcome === 'UNKNOWN') {
        issues.push({
          batchId,
          shopId: shop.id,
          dataType,
          sourceRowNo,
          code: 'AMBIGUOUS_STATUS',
          severity: 'warning',
          message: `未识别的退款状态“${refundStatusRaw || '(空)'}”，暂不计入成功退款`,
          rawSnippet: JSON.stringify({ subOrderId, refundStatusRaw }),
        });
      }

      const currency = (get(mappingUsed.currency) || shop.defaultCurrency || '').toUpperCase();
      const refundAmount = parseOptionalNumber(
        mappingUsed.refundAmount ? row[mappingUsed.refundAmount] : null,
      );

      const refundPhase = get(mappingUsed.refundPhase);
      const hasGoodReturnRaw = get(mappingUsed.hasGoodReturn);
      const refundType = get(mappingUsed.refundType);
      const goodStatus = get(mappingUsed.goodStatus);
      const csStatusRaw = get(mappingUsed.csStatus);
      const hasMeta = Boolean(refundPhase || hasGoodReturnRaw || refundType || goodStatus || csStatusRaw);
      const platformMeta = hasMeta
        ? {
            ...(refundPhase ? { refundPhase } : {}),
            ...(hasGoodReturnRaw ? { hasGoodReturn: parseOptionalBool(hasGoodReturnRaw) } : {}),
            ...(refundType ? { refundTypeLabel: refundType } : {}),
            ...(goodStatus ? { goodStatus } : {}),
            ...(csStatusRaw
              ? {
                  csStatus:
                    csStatusRaw.includes('介入') || csStatusRaw === '2' || csStatusRaw === '3'
                      ? 2
                      : Number.isFinite(Number(csStatusRaw))
                        ? Number(csStatusRaw)
                        : 1,
                }
              : {}),
          }
        : undefined;

      refunds.push({
        shopId: shop.id,
        platform: shop.platform,
        site: shop.site,
        orderId: get(mappingUsed.orderId) || subOrderId,
        subOrderId,
        refundId: get(mappingUsed.refundId) || `ROW-${batchId}-${sourceRowNo}`,
        refundStatusRaw,
        refundOutcome: outcome,
        refundSuccessAtRaw: refundAtRaw,
        refundSuccessAtUtc,
        sourceTimezone: resolvedZone,
        refundAmount,
        currency: currency || 'UNKNOWN',
        refundReason: get(mappingUsed.refundReason),
        isPartial: parseOptionalBool(mappingUsed.isPartial ? row[mappingUsed.isPartial] : false),
        isShippingOnly,
        batchId,
        sourceRowNo,
        dataOrigin,
        ...(platformMeta ? { platformMeta } : {}),
      });
    }
  });

  return {
    fileHash,
    headers,
    detectedPiiHeaders,
    mappingUsed,
    totalRows: rows.length,
    orders,
    refunds,
    issues,
    inferredCoverageStartUtc: Number.isFinite(minTs) ? new Date(minTs).toISOString() : null,
    inferredCoverageEndUtc: Number.isFinite(maxTs) ? new Date(maxTs).toISOString() : null,
  };
}

export function previewImportBuffer(params: {
  buffer: Buffer;
  shop: Shop;
  dataType: BatchDataType;
  mappingOverride?: ColumnMapping;
}): ImportPreviewResult {
  const parsed = parseImportBuffer({
    buffer: params.buffer,
    shop: params.shop,
    dataType: params.dataType,
    batchId: 'PREVIEW',
    dataOrigin: 'REAL',
    mappingOverride: params.mappingOverride,
  });
  const { rows } = readSpreadsheetRows(params.buffer);
  const validRows =
    params.dataType === 'orders' ? parsed.orders.length : parsed.refunds.length;
  return {
    fileHash: parsed.fileHash,
    headers: parsed.headers,
    detectedPiiHeaders: parsed.detectedPiiHeaders,
    suggestedMapping: parsed.mappingUsed,
    totalRows: parsed.totalRows,
    validRows,
    issueRows: parsed.issues.filter((i) => i.severity === 'error').length,
    inferredCoverageStartUtc: parsed.inferredCoverageStartUtc,
    inferredCoverageEndUtc: parsed.inferredCoverageEndUtc,
    sampleRows: rows.slice(0, 5),
    issuesPreview: parsed.issues.slice(0, 20),
  };
}
