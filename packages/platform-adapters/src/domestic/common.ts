import { createHash, createHmac } from 'node:crypto';
import { DateTime } from 'luxon';

export type DomesticPlatformId =
  | 'taobao'
  | 'doudian'
  | 'jd'
  | 'pinduoduo'
  | 'xiaohongshu'
  | 'weixin_store';

export interface DomesticCredentials {
  appKey: string;
  appSecret: string;
  accessToken: string;
  /** 抖店自用应用多店必填，京东可选核验 */
  shopId?: string;
  /** 微信小店令牌模式：static 直接用 accessToken，managed 用 appKey+appSecret 调 /cgi-bin/token 自动获取 */
  tokenMode?: 'static' | 'managed';
  /** 京东 POP 调用来源标识，官方默认 JOS */
  sourceId?: string;
}

export interface DomesticPlatformSpec {
  id: DomesticPlatformId;
  name: string;
  gatewayUrl: string;
  signAlgorithm: string;
  contractStatus: 'DOCUMENTED' | 'PARTIAL_SCHEMA_LOGIN_REQUIRED';
  upstreamSource: string;
  requiredCredFields: Array<keyof DomesticCredentials>;
  orderEndpoints: string[];
  refundEndpoints: string[];
  authGateWarning: string;
  caveats: string[];
}

export type FetchLike = typeof fetch;

export class DomesticApiError extends Error {
  constructor(
    public readonly platform: DomesticPlatformId,
    public readonly code: string | number,
    message: string,
    public readonly subCode?: string,
    public readonly subMsg?: string,
  ) {
    super(
      subCode
        ? `[${platform.toUpperCase()} ${code}] ${message} (sub: [${subCode}] ${subMsg ?? ''})`
        : `[${platform.toUpperCase()} ${code}] ${message}`,
    );
  }
}

export class DomesticConfigError extends Error {
  constructor(
    public readonly platform: DomesticPlatformId,
    public readonly missingFields: string[],
  ) {
    super(`[${platform.toUpperCase()}] 缺少必填凭据字段：${missingFields.join(', ')}`);
  }
}

/**
 * 递归规范化签名值（移植自 mcp-cn-commerce/shared/cn_commerce_base.py），
 * 确保嵌套对象/数组按稳定键序序列化，不因键序波动导致验签失败。
 */
export function canonicalizeSignValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return stableJsonStringify(value);
}

/**
 * 递归按字典序排序所有对象键的紧凑 JSON 序列化（无额外空格、保留 UTF-8 中文）。
 */
export function stableJsonStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJsonStringify(v)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJsonStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function md5Upper(input: string): string {
  return createHash('md5').update(input, 'utf8').digest('hex').toUpperCase();
}

export function md5Lower(input: string): string {
  return createHash('md5').update(input, 'utf8').digest('hex').toLowerCase();
}

export function hmacSha256Hex(secret: string, message: string): string {
  return createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(Buffer.from(message, 'utf8'))
    .digest('hex');
}

/**
 * 格式化北京时间 yyyy-MM-dd HH:mm:ss（淘宝 TOP、京东 JOS 均要求 GMT+8）
 */
export function formatBeijingTime(date: Date | string = new Date()): string {
  const dt =
    typeof date === 'string'
      ? DateTime.fromISO(date, { zone: 'UTC' }).setZone('Asia/Shanghai')
      : DateTime.fromJSDate(date, { zone: 'UTC' }).setZone('Asia/Shanghai');
  return dt.toFormat('yyyy-MM-dd HH:mm:ss');
}

export function toUnixSeconds(isoOrDate: string | Date): number {
  const dt =
    typeof isoOrDate === 'string'
      ? DateTime.fromISO(isoOrDate, { zone: 'Asia/Shanghai' })
      : DateTime.fromJSDate(isoOrDate);
  if (!dt.isValid) {
    throw new Error(`无法解析时间：${String(isoOrDate)}`);
  }
  return Math.floor(dt.toSeconds());
}

export function toUnixMillis(isoOrDate: string | Date): number {
  const dt =
    typeof isoOrDate === 'string'
      ? DateTime.fromISO(isoOrDate, { zone: 'Asia/Shanghai' })
      : DateTime.fromJSDate(isoOrDate);
  if (!dt.isValid) {
    throw new Error(`无法解析时间：${String(isoOrDate)}`);
  }
  return Math.floor(dt.toMillis());
}

/**
 * 6 个国内电商平台协议元信息（源自 TonyWang-hub/mcp-cn-commerce MIT 仓库 2026-09 核验记录）
 */
export const DOMESTIC_PLATFORM_SPECS: DomesticPlatformSpec[] = [
  {
    id: 'taobao',
    name: '淘宝 / 天猫（TOP 开放平台）',
    gatewayUrl: 'https://eco.taobao.com/router/rest',
    signAlgorithm: 'MD5 大写（含 sign_method，GMT+8 时间戳，卖家 session）',
    contractStatus: 'DOCUMENTED',
    upstreamSource: 'TonyWang-hub/mcp-cn-commerce (MIT) · servers/taobao',
    requiredCredFields: ['appKey', 'appSecret', 'accessToken'],
    orderEndpoints: ['taobao.trades.sold.get', 'taobao.trades.sold.increment.get', 'taobao.trade.fullinfo.get'],
    refundEndpoints: ['taobao.refunds.receive.get', 'taobao.refund.get'],
    authGateWarning: '商家后台系统自用应用要求企业天猫商家主体、软件著作权，且生产调用涉及聚石塔部署要求。',
    caveats: [
      '订单列表单页最多 100 条、仅近 3 个月；增量接口时间窗不得超过 1 天（已内置自动翻页与 1 天切片 increment_sliced）。',
      '已对齐千牛核心字段（consign_time、sku_properties_name、refund_phase、has_good_return、good_status、cs_status），并强制拦截 receiver_*/buyer_nick 等买家 PII。',
      '退款成功时间严格取 end_time，绝不冒用 modified；已通过淘宝官方固定 MD5 测试向量 66987CB115214E59E6EC978214934FB8 校验。',
    ],
  },
  {
    id: 'doudian',
    name: '抖店（抖音电商开放平台）',
    gatewayUrl: 'https://openapi-fxg.jinritemai.com/',
    signAlgorithm: 'HMAC-SHA256 小写（app_key+method+param_json+timestamp+v 固定顺序）',
    contractStatus: 'DOCUMENTED',
    upstreamSource: 'TonyWang-hub/mcp-cn-commerce (MIT) · servers/doudian',
    requiredCredFields: ['appKey', 'appSecret', 'accessToken', 'shopId'],
    orderEndpoints: ['order/searchList', 'order/orderDetail'],
    refundEndpoints: ['afterSale/List', 'afterSale/Detail'],
    authGateWarning: '自用型应用要求与店铺主体一致或强关联及软著，且单店只能授权一个商家后台系统应用；多店必须传 shop_id。',
    caveats: [
      'page 从 0 开始、size 最大 100；售后列表 page * size 上限 50000，超限时需拆分时间窗。',
      '售后列表只返回申请金额，实际退款成功金额与完成时间须结合 afterSale/Detail 核对。',
      '金额单位为分（fen），归一化层自动换算为元（CNY）。',
    ],
  },
  {
    id: 'jd',
    name: '京东（JD POP / JOS 开放平台）',
    gatewayUrl: 'https://api.jd.com/routerjson',
    signAlgorithm: 'MD5 大写（360buy_param_json 排序 JSON + GMT+8 时间戳）',
    contractStatus: 'DOCUMENTED',
    upstreamSource: 'TonyWang-hub/mcp-cn-commerce (MIT) · servers/jd',
    requiredCredFields: ['appKey', 'appSecret', 'accessToken', 'sourceId'],
    orderEndpoints: ['jingdong.pop.order.search', 'jingdong.pop.order.get', 'jingdong.vender.shop.query'],
    refundEndpoints: ['jingdong.asc.serviceAndRefund.view', 'jingdong.b2c.shop.aftersales.refund.get'],
    authGateWarning: '需在京东零售开放平台核对商家自用/服务商应用权限包并显式传入 source_id（官方默认 JOS）。',
    caveats: [
      'POP 订单查询窗口不得超过 1 个自然月；售后列表申请窗 ≤ 7 天、审批窗 ≤ 10 天。',
      '上游核验提示：jingdong.asc.serviceAndRefund.view 不覆盖未发货取消订单的完成退款，对账时须单列核实。',
    ],
  },
  {
    id: 'pinduoduo',
    name: '拼多多（PDD 开放平台）',
    gatewayUrl: 'https://gw-api.pinduoduo.com/api/router',
    signAlgorithm: 'MD5 大写（全部公共+业务参数排序拼接，Unix 秒时间戳）',
    contractStatus: 'PARTIAL_SCHEMA_LOGIN_REQUIRED',
    upstreamSource: 'TonyWang-hub/mcp-cn-commerce (MIT) · servers/pinduoduo',
    requiredCredFields: ['appKey', 'appSecret', 'accessToken'],
    orderEndpoints: ['pdd.order.list.get（需登录后核实完整字段）', 'pdd.order.number.list.increment.get'],
    refundEndpoints: ['pdd.refund.list.increment.get（需登录后核实完整字段）', 'pdd.refund.information.get'],
    authGateWarning: '仅店铺主账号可授权；公共签名与授权接口已确认，但订单/售后完整字段文档需开发者登录控制台或下载官方 Java SDK 后核对。',
    caveats: [
      '必须使用商家经营权限包，不可用多多进宝推手权限代替。',
      '严禁业务参数覆盖 type/client_id/access_token/sign/timestamp 等协议字段。',
    ],
  },
  {
    id: 'xiaohongshu',
    name: '小红书（XHS 商家开放平台）',
    gatewayUrl: 'https://ark.xiaohongshu.com/ark/open_api/v3/common_controller',
    signAlgorithm: 'MD5 小写（仅签 method?appId&timestamp&version + appSecret）',
    contractStatus: 'DOCUMENTED',
    upstreamSource: 'TonyWang-hub/mcp-cn-commerce (MIT) · servers/xiaohongshu',
    requiredCredFields: ['appKey', 'appSecret', 'accessToken'],
    orderEndpoints: ['order.getOrderList', 'order.getOrderDetail'],
    refundEndpoints: ['afterSale.listAfterSaleInfos', 'afterSale.getAfterSaleInfo'],
    authGateWarning: '自研应用仅限授权同主体或关联主体最多 10 个企业店铺；服务商走 OAuth code 换 token。',
    caveats: [
      '售后列表创建时间窗 ≤ 24 小时、更新时间窗 ≤ 30 分钟；状态 4=已完成。',
      '售后列表仅返回 expectedRefundAmountYuan 和 updatedAt，实际退款完成时间需查详情对账。',
    ],
  },
  {
    id: 'weixin_store',
    name: '微信小店（视频号小店）',
    gatewayUrl: 'https://api.weixin.qq.com',
    signAlgorithm: 'OAuth2 access_token（无单次签名，支持 managed 自动换票与过期自动重试）',
    contractStatus: 'DOCUMENTED',
    upstreamSource: 'TonyWang-hub/mcp-cn-commerce (MIT) · servers/weixin_store',
    requiredCredFields: ['appKey', 'appSecret', 'accessToken', 'tokenMode'],
    orderEndpoints: ['POST /channels/ec/order/list/get', 'POST /channels/ec/order/get', 'GET /channels/ec/basics/info/get'],
    refundEndpoints: ['POST /channels/ec/aftersale/getaftersalelist', 'POST /channels/ec/aftersale/getaftersaleorder'],
    authGateWarning: '本店自用可使用 appid+secret 调 /cgi-bin/token（需配 IP 白名单）；第三方服务商须走权限集 131 静态传入 authorizer_access_token。',
    caveats: [
      '订单列表时间窗 ≤ 7 天、售后列表 ≤ 24 小时，均返回 ID 列表 + next_key 游标，需逐单拉详情。',
      '订单列表按创建/更新时间查询，不自动等价于付款日完整覆盖。',
    ],
  },
];

export function getDomesticSpec(id: DomesticPlatformId): DomesticPlatformSpec {
  const found = DOMESTIC_PLATFORM_SPECS.find((p) => p.id === id);
  if (!found) {
    throw new Error(`不支持的国内电商平台：${id}`);
  }
  return found;
}
