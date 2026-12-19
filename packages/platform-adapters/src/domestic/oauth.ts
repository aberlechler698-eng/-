import {
  DomesticApiError,
  DomesticConfigError,
  DomesticPlatformId,
  FetchLike,
  hmacSha256Hex,
  md5Lower,
  md5Upper,
  stableJsonStringify,
} from './common.js';
import { PDD_BASE_URL, XHS_BASE_URL, WEIXIN_STORE_BASE_URL } from './other-platforms.js';
import { DOUDIAN_BASE_URL } from './doudian.js';

export type OAuthGrantMode = 'authorization_code' | 'authorization_self' | 'client_credential';

export interface DomesticOAuthAppConfig {
  platform: DomesticPlatformId;
  appKey: string;
  appSecret: string;
  redirectUri: string;
  scope?: string;
  /** 抖店工具型服务 ID */
  serviceId?: string;
  /** 授权模式：授权码 / 抖店自用型 / 微信小店自研 client_credential */
  grantMode: OAuthGrantMode;
}

export interface DomesticOAuthTokenBundle {
  platform: DomesticPlatformId;
  accessToken: string;
  refreshToken: string;
  expiresAtUtc: string | null;
  refreshExpiresAtUtc: string | null;
  externalSubjectId: string;
  externalSubjectName: string;
  scopes: string[];
  tokenObtainedAtUtc: string;
  rawSummary: string;
}

export interface DomesticOAuthMeta {
  platform: DomesticPlatformId;
  name: string;
  defaultGrantMode: OAuthGrantMode;
  supportedGrantModes: OAuthGrantMode[];
  authorizeBaseUrl: string | null;
  tokenEndpoint: string;
  refreshEndpoint: string;
  requiresBrowserRedirect: boolean;
  defaultScope: string;
  refreshRuleNote: string;
  docReference: string;
  /** 商家后台工作台登录页（千牛 / 抖店 / 京麦 / 拼多多 / 千帆 / 微信小店） */
  merchantLoginUrl: string;
  /** 开放平台开发者控制台（查看 AppKey / AppSecret / 回调白名单） */
  developerConsoleUrl: string;
}

export const DOMESTIC_OAUTH_META: Record<DomesticPlatformId, DomesticOAuthMeta> = {
  taobao: {
    platform: 'taobao',
    name: '淘宝 / 天猫（TOP OAuth2）',
    defaultGrantMode: 'authorization_code',
    supportedGrantModes: ['authorization_code'],
    authorizeBaseUrl: 'https://oauth.taobao.com/authorize',
    tokenEndpoint: 'https://oauth.taobao.com/token',
    refreshEndpoint: 'https://oauth.taobao.com/token',
    requiresBrowserRedirect: true,
    defaultScope: '',
    refreshRuleNote: '通过 refresh_token 换取新会话；主体身份使用 taobao_user_id（非数字店铺 ID）。',
    docReference: 'https://developer.alibaba.com/docs/doc.htm?articleId=101617&docType=1',
    merchantLoginUrl: 'https://myseller.taobao.com/',
    developerConsoleUrl: 'https://open.taobao.com/console/index.htm',
  },
  doudian: {
    platform: 'doudian',
    name: '抖店（自用型直签 / 工具型 OAuth2）',
    defaultGrantMode: 'authorization_self',
    supportedGrantModes: ['authorization_self', 'authorization_code'],
    authorizeBaseUrl: 'https://fuwu.jinritemai.com/authorize',
    tokenEndpoint: 'https://openapi-fxg.jinritemai.com/token/create',
    refreshEndpoint: 'https://openapi-fxg.jinritemai.com/token/refresh',
    requiresBrowserRedirect: false,
    defaultScope: '',
    refreshRuleNote: '自用型必传 shop_id，默认 AT 有效 7 天；建议到期前调用 /token/refresh 刷新，避免每次请求重取。',
    docReference: 'https://op.jinritemai.com/docs/guide-docs/140/583',
    merchantLoginUrl: 'https://fxg.jinritemai.com/',
    developerConsoleUrl: 'https://op.jinritemai.com/console',
  },
  jd: {
    platform: 'jd',
    name: '京东（JD POP / JOS OAuth2）',
    defaultGrantMode: 'authorization_code',
    supportedGrantModes: ['authorization_code'],
    authorizeBaseUrl: 'https://open-oauth.jd.com/oauth2/to_login',
    tokenEndpoint: 'https://open-oauth.jd.com/oauth2/access_token',
    refreshEndpoint: 'https://open-oauth.jd.com/oauth2/refresh_token',
    requiresBrowserRedirect: true,
    defaultScope: 'snsapi_base',
    refreshRuleNote: '官方要求在到期前 24 小时内刷新，过期后无法刷新；返回的 xid 不等同店铺 ID，须调 vender.shop.query 核验。',
    docReference: 'https://jos.jd.com/commondoc?listId=32',
    merchantLoginUrl: 'https://shop.jd.com/',
    developerConsoleUrl: 'https://open.jd.com/',
  },
  pinduoduo: {
    platform: 'pinduoduo',
    name: '拼多多（商家 OAuth2）',
    defaultGrantMode: 'authorization_code',
    supportedGrantModes: ['authorization_code'],
    authorizeBaseUrl: 'https://fuwu.pinduoduo.com/service-market/auth',
    tokenEndpoint: 'https://gw-api.pinduoduo.com/api/router (pdd.pop.auth.token.create)',
    refreshEndpoint: 'https://gw-api.pinduoduo.com/api/router (pdd.pop.auth.token.refresh)',
    requiresBrowserRedirect: true,
    defaultScope: '',
    refreshRuleNote: '仅店铺主账号可授权；code 有效 10 分钟；重复授权立即作废旧令牌；过期时间取绝对值与相对值较早者。',
    docReference: 'https://open.pinduoduo.com/application/document/browse?idStr=BD3A776A4D41D5F5',
    merchantLoginUrl: 'https://mms.pinduoduo.com/',
    developerConsoleUrl: 'https://open.pinduoduo.com/',
  },
  xiaohongshu: {
    platform: 'xiaohongshu',
    name: '小红书（ARK 商家 OAuth v2）',
    defaultGrantMode: 'authorization_code',
    supportedGrantModes: ['authorization_code'],
    authorizeBaseUrl: 'https://ark.xiaohongshu.com/ark/authorization',
    tokenEndpoint: 'https://ark.xiaohongshu.com/ark/open_api/v3/common_controller (oauth.getAccessToken)',
    refreshEndpoint: 'https://ark.xiaohongshu.com/ark/open_api/v3/common_controller (oauth.refreshToken)',
    requiresBrowserRedirect: true,
    defaultScope: '',
    refreshRuleNote: 'AT 默认 7 天、RT 默认 14 天；AT 剩余 ≤30 分钟或过期后可刷新；主体使用 data.sellerId。',
    docReference: 'https://open.xiaohongshu.com/document/developer/file/38',
    merchantLoginUrl: 'https://ark.xiaohongshu.com/',
    developerConsoleUrl: 'https://open.xiaohongshu.com/',
  },
  weixin_store: {
    platform: 'weixin_store',
    name: '微信小店（自研稳定版 Token）',
    defaultGrantMode: 'client_credential',
    supportedGrantModes: ['client_credential'],
    authorizeBaseUrl: null,
    tokenEndpoint: 'https://api.weixin.qq.com/cgi-bin/stable_token',
    refreshEndpoint: 'https://api.weixin.qq.com/cgi-bin/stable_token (force_refresh=true)',
    requiresBrowserRedirect: false,
    defaultScope: '',
    refreshRuleNote: '商家自研无需浏览器跳转，直接用小店 AppID/AppSecret 换取稳定版 token（约 7200 秒，须配出口 IP 白名单）。',
    docReference: 'https://developers.weixin.qq.com/doc/store/shop/API/apimgnt/common/api_getstableaccesstoken.html',
    merchantLoginUrl: 'https://store.weixin.qq.com/',
    developerConsoleUrl: 'https://mp.weixin.qq.com/',
  },
};

export function listDomesticOAuthMeta(): DomesticOAuthMeta[] {
  return Object.values(DOMESTIC_OAUTH_META);
}

function addSecondsIso(nowMs: number, sec: unknown): string | null {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(nowMs + n * 1000).toISOString();
}

function earlierIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function unixSecondsToIso(sec: unknown): string | null {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

function unixMillisToIso(ms: unknown): string | null {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n).toISOString();
}

function requireAppCreds(config: DomesticOAuthAppConfig, needSecret = false) {
  const missing: string[] = [];
  if (!config.appKey?.trim()) missing.push('appKey');
  if (needSecret && !config.appSecret?.trim()) missing.push('appSecret');
  if (missing.length > 0) {
    throw new DomesticConfigError(config.platform, missing);
  }
}

/**
 * 构造中国区 6 大平台的官方 OAuth 网页授权跳转地址。
 * 对于无需网页跳转的模式（抖店自用型 authorization_self、微信小店自研 client_credential），
 * 返回 requiresBrowserRedirect=false 并提示直接调用换票接口。
 */
export function buildDomesticAuthorizeUrl(
  config: DomesticOAuthAppConfig,
  state: string,
): {
  authorizeUrl: string | null;
  requiresBrowserRedirect: boolean;
  grantMode: OAuthGrantMode;
  hint: string;
} {
  requireAppCreds(config, false);
  const { platform, appKey, redirectUri, scope, serviceId, grantMode } = config;

  if (platform === 'taobao') {
    if (!redirectUri?.trim()) throw new DomesticConfigError('taobao', ['redirectUri']);
    const qs = new URLSearchParams({
      response_type: 'code',
      client_id: appKey.trim(),
      redirect_uri: redirectUri.trim(),
      state,
      view: 'web',
    });
    return {
      authorizeUrl: `https://oauth.taobao.com/authorize?${qs.toString()}`,
      requiresBrowserRedirect: true,
      grantMode: 'authorization_code',
      hint: '请由淘宝/天猫店铺主账号登录并确认授权，回调将携带 code 与防重放 state。',
    };
  }

  if (platform === 'jd') {
    if (!redirectUri?.trim()) throw new DomesticConfigError('jd', ['redirectUri']);
    const qs = new URLSearchParams({
      app_key: appKey.trim(),
      response_type: 'code',
      redirect_uri: redirectUri.trim(),
      state,
      scope: scope?.trim() || 'snsapi_base',
    });
    return {
      authorizeUrl: `https://open-oauth.jd.com/oauth2/to_login?${qs.toString()}`,
      requiresBrowserRedirect: true,
      grantMode: 'authorization_code',
      hint: '请由京东商家账号登录授权；回调换票后请再核对 jingdong.vender.shop.query 店铺身份。',
    };
  }

  if (platform === 'pinduoduo') {
    if (!redirectUri?.trim()) throw new DomesticConfigError('pinduoduo', ['redirectUri']);
    const qs = new URLSearchParams({
      response_type: 'code',
      client_id: appKey.trim(),
      redirect_uri: redirectUri.trim(),
      state,
    });
    return {
      authorizeUrl: `https://fuwu.pinduoduo.com/service-market/auth?${qs.toString()}`,
      requiresBrowserRedirect: true,
      grantMode: 'authorization_code',
      hint: '仅拼多多店铺主账号可扫码/登录授权；code 有效期 10 分钟，重复授权将作废旧令牌。',
    };
  }

  if (platform === 'xiaohongshu') {
    if (!redirectUri?.trim()) throw new DomesticConfigError('xiaohongshu', ['redirectUri']);
    const qs = new URLSearchParams({
      appId: appKey.trim(),
      redirectUri: redirectUri.trim(),
      state,
    });
    return {
      authorizeUrl: `https://ark.xiaohongshu.com/ark/authorization?${qs.toString()}`,
      requiresBrowserRedirect: true,
      grantMode: 'authorization_code',
      hint: '请由小红书千帆/ARK 店铺主账号确认授权（测试店请在控制台申请测试 code 后手动换票）。',
    };
  }

  if (platform === 'doudian') {
    if (grantMode === 'authorization_code') {
      if (!serviceId?.trim()) {
        throw new DomesticConfigError('doudian', ['serviceId（工具型应用必填）']);
      }
      const qs = new URLSearchParams({
        service_id: serviceId.trim(),
        state,
      });
      return {
        authorizeUrl: `https://fuwu.jinritemai.com/authorize?${qs.toString()}`,
        requiresBrowserRedirect: true,
        grantMode: 'authorization_code',
        hint: '抖店工具型应用跳转授权，回调 code 后通过签名请求 /token/create 换取店铺令牌。',
      };
    }
    return {
      authorizeUrl: null,
      requiresBrowserRedirect: false,
      grantMode: 'authorization_self',
      hint: '抖店自用型应用无需浏览器跳转，请填写目标 shop_id 后直接点击“直签换取令牌”（POST /token/create）。',
    };
  }

  // weixin_store
  return {
    authorizeUrl: null,
    requiresBrowserRedirect: false,
    grantMode: 'client_credential',
    hint: '微信小店商家自研模式无需浏览器跳转，请直接点击“换取稳定版 Token”（POST /cgi-bin/stable_token）。',
  };
}

/**
 * 抖店 /token/create 与 /token/refresh 签名请求辅助（与业务接口一致的 HMAC-SHA256 协议）
 */
async function callDoudianTokenApi(
  config: DomesticOAuthAppConfig,
  path: 'token/create' | 'token/refresh',
  bizParams: Record<string, unknown>,
  fetchImpl: FetchLike,
  timestampOverride?: string,
): Promise<Record<string, unknown>> {
  const method = path.replace(/\//g, '.');
  const paramJson = stableJsonStringify(bizParams);
  const timestamp = timestampOverride ?? String(Math.floor(Date.now() / 1000));
  const v = '2';
  const raw =
    config.appSecret +
    `app_key${config.appKey}` +
    `method${method}` +
    `param_json${paramJson}` +
    `timestamp${timestamp}` +
    `v${v}` +
    config.appSecret;
  const sign = hmacSha256Hex(config.appSecret, raw);
  const qs = new URLSearchParams({
    app_key: config.appKey,
    method,
    timestamp,
    v,
    sign_method: 'hmac-sha256',
    sign,
  }).toString();

  const resp = await fetchImpl(`${DOUDIAN_BASE_URL.replace(/\/+$/, '')}/${path}?${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: paramJson,
  });
  const payload = (await resp.json()) as Record<string, unknown>;
  if (String(payload.code ?? 10000) !== '10000') {
    throw new DomesticApiError(
      'doudian',
      String(payload.code ?? -1),
      String(payload.msg ?? '抖店令牌接口错误'),
      payload.sub_code ? String(payload.sub_code) : undefined,
      payload.sub_msg ? String(payload.sub_msg) : undefined,
    );
  }
  return (payload.data as Record<string, unknown>) ?? payload;
}

/**
 * 拼多多路由签名调用（pdd.pop.auth.token.create / refresh）
 */
async function callPddAuthRouter(
  config: DomesticOAuthAppConfig,
  apiType: 'pdd.pop.auth.token.create' | 'pdd.pop.auth.token.refresh',
  bizParams: Record<string, string>,
  fetchImpl: FetchLike,
  timestampOverride?: string,
): Promise<Record<string, unknown>> {
  const params: Record<string, string> = {
    type: apiType,
    client_id: config.appKey,
    timestamp: timestampOverride ?? String(Math.floor(Date.now() / 1000)),
    data_type: 'JSON',
    ...bizParams,
  };
  const body = Object.entries(params)
    .filter(([k, v]) => k !== 'sign' && v !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}${v}`)
    .join('');
  params.sign = md5Upper(`${config.appSecret}${body}${config.appSecret}`);

  const resp = await fetchImpl(PDD_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body: new URLSearchParams(params).toString(),
  });
  const payload = (await resp.json()) as Record<string, unknown>;
  if (payload.error_response && typeof payload.error_response === 'object') {
    const err = payload.error_response as Record<string, unknown>;
    throw new DomesticApiError(
      'pinduoduo',
      String(err.error_code ?? err.code ?? -1),
      String(err.error_msg ?? err.msg ?? '拼多多换票错误'),
      err.sub_code ? String(err.sub_code) : undefined,
      err.sub_msg ? String(err.sub_msg) : undefined,
    );
  }
  return payload;
}

/**
 * 小红书 OAuth 网关签名调用（oauth.getAccessToken / oauth.refreshToken）
 */
async function callXhsAuthGateway(
  config: DomesticOAuthAppConfig,
  method: 'oauth.getAccessToken' | 'oauth.refreshToken',
  bizParams: Record<string, unknown>,
  fetchImpl: FetchLike,
  timestampOverride?: string,
): Promise<Record<string, unknown>> {
  const timestamp = timestampOverride ?? String(Math.floor(Date.now() / 1000));
  const version = '2.0';
  const sign = md5Lower(`${method}?appId=${config.appKey}&timestamp=${timestamp}&version=${version}${config.appSecret}`);
  const body = {
    ...bizParams,
    method,
    appId: config.appKey,
    timestamp,
    version,
    sign,
  };
  const resp = await fetchImpl(XHS_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await resp.json()) as Record<string, unknown>;
  if (payload.success === false || (payload.error_code !== undefined && Number(payload.error_code) !== 0)) {
    throw new DomesticApiError(
      'xiaohongshu',
      String(payload.error_code ?? -1),
      String(payload.error_msg ?? payload.msg ?? '小红书换票失败'),
    );
  }
  return (payload.data as Record<string, unknown>) ?? payload;
}

/**
 * 执行中国区 6 大平台 OAuth 换取令牌（支持 authorization_code、抖店自用型 authorization_self、微信小店 stable_token）
 */
export async function exchangeDomesticOAuthToken(params: {
  config: DomesticOAuthAppConfig;
  code?: string;
  shopId?: string;
  fetchImpl?: FetchLike;
  nowMs?: number;
}): Promise<DomesticOAuthTokenBundle> {
  const { config, code, shopId } = params;
  const fetchImpl = params.fetchImpl ?? fetch;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  requireAppCreds(config, true);

  if (config.platform === 'taobao') {
    if (!code?.trim()) throw new DomesticConfigError('taobao', ['code']);
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.appKey,
      client_secret: config.appSecret,
      code: code.trim(),
      redirect_uri: config.redirectUri,
      view: 'web',
    });
    const resp = await fetchImpl('https://oauth.taobao.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: form.toString(),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (payload.error || !payload.access_token) {
      throw new DomesticApiError(
        'taobao',
        String(payload.error ?? -1),
        String(payload.error_description ?? '淘宝 OAuth 换票失败'),
      );
    }
    return {
      platform: 'taobao',
      accessToken: String(payload.access_token),
      refreshToken: String(payload.refresh_token ?? ''),
      expiresAtUtc: addSecondsIso(nowMs, payload.expires_in),
      refreshExpiresAtUtc: addSecondsIso(nowMs, payload.re_expires_in),
      externalSubjectId: String(payload.taobao_user_id ?? payload.taobao_open_uid ?? ''),
      externalSubjectName: String(payload.taobao_user_nick ?? ''),
      scopes: [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `taobao_user_id=${String(payload.taobao_user_id ?? '')}, expires_in=${String(payload.expires_in ?? '')}s`,
    };
  }

  if (config.platform === 'doudian') {
    const isSelf = config.grantMode === 'authorization_self';
    const biz: Record<string, unknown> = isSelf
      ? { grant_type: 'authorization_self', shop_id: shopId?.trim() || '' }
      : { grant_type: 'authorization_code', code: code?.trim() || '' };
    if (isSelf && !biz.shop_id) {
      throw new DomesticConfigError('doudian', ['shopId（抖店自用型换票必传）']);
    }
    if (!isSelf && !biz.code) {
      throw new DomesticConfigError('doudian', ['code']);
    }
    const data = await callDoudianTokenApi(config, 'token/create', biz, fetchImpl);
    if (!data.access_token) {
      throw new DomesticApiError('doudian', -1, '抖店 /token/create 响应缺少 access_token');
    }
    const scopeStr = String(data.scope ?? '');
    return {
      platform: 'doudian',
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token ?? ''),
      expiresAtUtc: addSecondsIso(nowMs, data.expires_in),
      refreshExpiresAtUtc: null,
      externalSubjectId: String(data.shop_id ?? shopId ?? ''),
      externalSubjectName: String(data.shop_name ?? ''),
      scopes: scopeStr ? scopeStr.split(',').map((s) => s.trim()).filter(Boolean) : [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `shop_id=${String(data.shop_id ?? shopId ?? '')}, shop_name=${String(data.shop_name ?? '')}, expires_in=${String(data.expires_in ?? '')}s`,
    };
  }

  if (config.platform === 'jd') {
    if (!code?.trim()) throw new DomesticConfigError('jd', ['code']);
    const qs = new URLSearchParams({
      app_key: config.appKey,
      app_secret: config.appSecret,
      grant_type: 'authorization_code',
      code: code.trim(),
    });
    const resp = await fetchImpl('https://open-oauth.jd.com/oauth2/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: qs.toString(),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if ((payload.code !== undefined && String(payload.code) !== '0') || !payload.access_token) {
      throw new DomesticApiError(
        'jd',
        String(payload.code ?? -1),
        String(payload.msg ?? payload.error_description ?? '京东 OAuth 换票失败'),
      );
    }
    const scopeStr = String(payload.scope ?? '');
    return {
      platform: 'jd',
      accessToken: String(payload.access_token),
      refreshToken: String(payload.refresh_token ?? ''),
      expiresAtUtc: addSecondsIso(nowMs, payload.expires_in),
      refreshExpiresAtUtc: null,
      externalSubjectId: String(payload.xid ?? payload.xId ?? payload.uid ?? ''),
      externalSubjectName: String(payload.user_nick ?? ''),
      scopes: scopeStr ? scopeStr.split(',').map((s) => s.trim()).filter(Boolean) : [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `xid=${String(payload.xid ?? payload.xId ?? '')}, expires_in=${String(payload.expires_in ?? '')}s`,
    };
  }

  if (config.platform === 'pinduoduo') {
    if (!code?.trim()) throw new DomesticConfigError('pinduoduo', ['code']);
    const payload = await callPddAuthRouter(
      config,
      'pdd.pop.auth.token.create',
      { code: code.trim() },
      fetchImpl,
    );
    const wrap = payload.pop_auth_token_create_response as Record<string, unknown> | undefined;
    if (!wrap || !wrap.access_token) {
      throw new DomesticApiError('pinduoduo', -1, '拼多多响应缺少 pop_auth_token_create_response.access_token');
    }
    // 严格遵守官方合同：取绝对期限与相对期限的较早者
    const atExp = earlierIso(unixSecondsToIso(wrap.expires_at), addSecondsIso(nowMs, wrap.expires_in));
    const rtExp = earlierIso(
      unixSecondsToIso(wrap.refresh_token_expires_at),
      addSecondsIso(nowMs, wrap.refresh_token_expires_in),
    );
    return {
      platform: 'pinduoduo',
      accessToken: String(wrap.access_token),
      refreshToken: String(wrap.refresh_token ?? ''),
      expiresAtUtc: atExp,
      refreshExpiresAtUtc: rtExp,
      externalSubjectId: String(wrap.owner_id ?? ''),
      externalSubjectName: String(wrap.owner_name ?? ''),
      scopes: Array.isArray(wrap.scope) ? wrap.scope.map((s) => String(s)) : [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `owner_id=${String(wrap.owner_id ?? '')}, scopes=${Array.isArray(wrap.scope) ? wrap.scope.length : 0}`,
    };
  }

  if (config.platform === 'xiaohongshu') {
    if (!code?.trim()) throw new DomesticConfigError('xiaohongshu', ['code']);
    const data = await callXhsAuthGateway(config, 'oauth.getAccessToken', { code: code.trim() }, fetchImpl);
    if (!data.accessToken) {
      throw new DomesticApiError('xiaohongshu', -1, '小红书 oauth.getAccessToken 响应缺少 accessToken');
    }
    return {
      platform: 'xiaohongshu',
      accessToken: String(data.accessToken),
      refreshToken: String(data.refreshToken ?? ''),
      expiresAtUtc: unixMillisToIso(data.accessTokenExpiresAt),
      refreshExpiresAtUtc: unixMillisToIso(data.refreshTokenExpiresAt),
      externalSubjectId: String(data.sellerId ?? ''),
      externalSubjectName: String(data.sellerName ?? ''),
      scopes: [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `sellerId=${String(data.sellerId ?? '')}`,
    };
  }

  // weixin_store: 官方推荐稳定版 POST /cgi-bin/stable_token
  const resp = await fetchImpl(`${WEIXIN_STORE_BASE_URL}/cgi-bin/stable_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credential',
      appid: config.appKey,
      secret: config.appSecret,
      force_refresh: false,
    }),
  });
  const payload = (await resp.json()) as Record<string, unknown>;
  if ((payload.errcode && Number(payload.errcode) !== 0) || !payload.access_token) {
    throw new DomesticApiError(
      'weixin_store',
      String(payload.errcode ?? -1),
      String(payload.errmsg ?? '微信小店 stable_token 获取失败'),
    );
  }
  return {
    platform: 'weixin_store',
    accessToken: String(payload.access_token),
    refreshToken: '',
    expiresAtUtc: addSecondsIso(nowMs, payload.expires_in),
    refreshExpiresAtUtc: null,
    externalSubjectId: config.appKey,
    externalSubjectName: '微信小店自研应用',
    scopes: [],
    tokenObtainedAtUtc: nowIso,
    rawSummary: `stable_token expires_in=${String(payload.expires_in ?? '')}s`,
  };
}

/**
 * 刷新中国区 6 大平台 OAuth 令牌
 */
export async function refreshDomesticOAuthToken(params: {
  config: DomesticOAuthAppConfig;
  refreshToken: string;
  fetchImpl?: FetchLike;
  nowMs?: number;
}): Promise<DomesticOAuthTokenBundle> {
  const { config, refreshToken } = params;
  const fetchImpl = params.fetchImpl ?? fetch;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  requireAppCreds(config, true);

  if (config.platform === 'weixin_store') {
    const resp = await fetchImpl(`${WEIXIN_STORE_BASE_URL}/cgi-bin/stable_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credential',
        appid: config.appKey,
        secret: config.appSecret,
        force_refresh: true,
      }),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if ((payload.errcode && Number(payload.errcode) !== 0) || !payload.access_token) {
      throw new DomesticApiError(
        'weixin_store',
        String(payload.errcode ?? -1),
        String(payload.errmsg ?? '微信小店刷新稳定版 token 失败'),
      );
    }
    return {
      platform: 'weixin_store',
      accessToken: String(payload.access_token),
      refreshToken: '',
      expiresAtUtc: addSecondsIso(nowMs, payload.expires_in),
      refreshExpiresAtUtc: null,
      externalSubjectId: config.appKey,
      externalSubjectName: '微信小店自研应用',
      scopes: [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `force_refresh stable_token expires_in=${String(payload.expires_in ?? '')}s`,
    };
  }

  if (!refreshToken?.trim()) {
    throw new DomesticConfigError(config.platform, ['refreshToken']);
  }

  if (config.platform === 'taobao') {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: config.appKey,
      client_secret: config.appSecret,
      refresh_token: refreshToken.trim(),
    });
    const resp = await fetchImpl('https://oauth.taobao.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: form.toString(),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if (payload.error || !payload.access_token) {
      throw new DomesticApiError(
        'taobao',
        String(payload.error ?? -1),
        String(payload.error_description ?? '淘宝刷新令牌失败'),
      );
    }
    return {
      platform: 'taobao',
      accessToken: String(payload.access_token),
      refreshToken: String(payload.refresh_token ?? refreshToken),
      expiresAtUtc: addSecondsIso(nowMs, payload.expires_in),
      refreshExpiresAtUtc: addSecondsIso(nowMs, payload.re_expires_in),
      externalSubjectId: String(payload.taobao_user_id ?? ''),
      externalSubjectName: String(payload.taobao_user_nick ?? ''),
      scopes: [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `refreshed expires_in=${String(payload.expires_in ?? '')}s`,
    };
  }

  if (config.platform === 'doudian') {
    const data = await callDoudianTokenApi(
      config,
      'token/refresh',
      { grant_type: 'refresh_token', refresh_token: refreshToken.trim() },
      fetchImpl,
    );
    if (!data.access_token) {
      throw new DomesticApiError('doudian', -1, '抖店刷新响应缺少 access_token');
    }
    const scopeStr = String(data.scope ?? '');
    return {
      platform: 'doudian',
      accessToken: String(data.access_token),
      refreshToken: String(data.refresh_token ?? refreshToken),
      expiresAtUtc: addSecondsIso(nowMs, data.expires_in),
      refreshExpiresAtUtc: null,
      externalSubjectId: String(data.shop_id ?? ''),
      externalSubjectName: String(data.shop_name ?? ''),
      scopes: scopeStr ? scopeStr.split(',').map((s) => s.trim()).filter(Boolean) : [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `refreshed shop_id=${String(data.shop_id ?? '')}, expires_in=${String(data.expires_in ?? '')}s`,
    };
  }

  if (config.platform === 'jd') {
    const form = new URLSearchParams({
      app_key: config.appKey,
      app_secret: config.appSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken.trim(),
    });
    const resp = await fetchImpl('https://open-oauth.jd.com/oauth2/refresh_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: form.toString(),
    });
    const payload = (await resp.json()) as Record<string, unknown>;
    if ((payload.code !== undefined && String(payload.code) !== '0') || !payload.access_token) {
      throw new DomesticApiError(
        'jd',
        String(payload.code ?? -1),
        String(payload.msg ?? payload.error_description ?? '京东刷新令牌失败（注意：官方仅允许到期前 24 小时内刷新）'),
      );
    }
    const scopeStr = String(payload.scope ?? '');
    return {
      platform: 'jd',
      accessToken: String(payload.access_token),
      refreshToken: String(payload.refresh_token ?? refreshToken),
      expiresAtUtc: addSecondsIso(nowMs, payload.expires_in),
      refreshExpiresAtUtc: null,
      externalSubjectId: String(payload.xid ?? payload.xId ?? ''),
      externalSubjectName: String(payload.user_nick ?? ''),
      scopes: scopeStr ? scopeStr.split(',').map((s) => s.trim()).filter(Boolean) : [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `refreshed expires_in=${String(payload.expires_in ?? '')}s`,
    };
  }

  if (config.platform === 'pinduoduo') {
    const payload = await callPddAuthRouter(
      config,
      'pdd.pop.auth.token.refresh',
      { refresh_token: refreshToken.trim() },
      fetchImpl,
    );
    const wrap = payload.pop_auth_token_refresh_response as Record<string, unknown> | undefined;
    if (!wrap || !wrap.access_token) {
      throw new DomesticApiError('pinduoduo', -1, '拼多多刷新响应缺少 pop_auth_token_refresh_response.access_token');
    }
    const atExp = earlierIso(unixSecondsToIso(wrap.expires_at), addSecondsIso(nowMs, wrap.expires_in));
    const rtExp = earlierIso(
      unixSecondsToIso(wrap.refresh_token_expires_at),
      addSecondsIso(nowMs, wrap.refresh_token_expires_in),
    );
    return {
      platform: 'pinduoduo',
      accessToken: String(wrap.access_token),
      refreshToken: String(wrap.refresh_token ?? refreshToken),
      expiresAtUtc: atExp,
      refreshExpiresAtUtc: rtExp,
      externalSubjectId: String(wrap.owner_id ?? ''),
      externalSubjectName: String(wrap.owner_name ?? ''),
      scopes: Array.isArray(wrap.scope) ? wrap.scope.map((s) => String(s)) : [],
      tokenObtainedAtUtc: nowIso,
      rawSummary: `refreshed owner_id=${String(wrap.owner_id ?? '')}`,
    };
  }

  // xiaohongshu
  const data = await callXhsAuthGateway(
    config,
    'oauth.refreshToken',
    { refreshToken: refreshToken.trim() },
    fetchImpl,
  );
  if (!data.accessToken) {
    throw new DomesticApiError('xiaohongshu', -1, '小红书刷新响应缺少 accessToken');
  }
  return {
    platform: 'xiaohongshu',
    accessToken: String(data.accessToken),
    refreshToken: String(data.refreshToken ?? refreshToken),
    expiresAtUtc: unixMillisToIso(data.accessTokenExpiresAt),
    refreshExpiresAtUtc: unixMillisToIso(data.refreshTokenExpiresAt),
    externalSubjectId: String(data.sellerId ?? ''),
    externalSubjectName: String(data.sellerName ?? ''),
    scopes: [],
    tokenObtainedAtUtc: nowIso,
    rawSummary: `refreshed sellerId=${String(data.sellerId ?? '')}`,
  };
}
