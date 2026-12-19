import { randomUUID } from 'node:crypto';
import { OrderLine, RefundEvent, Shop } from '@inspector/core-engine';
import {
  buildDomesticAuthorizeUrl,
  buildPlatformShopSummary,
  buildQianniuShopSummary,
  DOMESTIC_OAUTH_META,
  DOMESTIC_PLATFORM_SPECS,
  DomesticCredentials,
  DomesticOAuthAppConfig,
  DomesticPlatformId,
  exchangeDomesticOAuthToken,
  FetchLike,
  getDomesticSpec,
  listDomesticOAuthMeta,
  OAuthGrantMode,
  PLATFORM_TOKEN_REFRESH_POLICIES,
  QIANNIU_FIELD_MAPPINGS,
  refreshDomesticOAuthToken,
  syncDomesticShop,
  TaobaoFetchStrategy,
  testDomesticConnection,
} from '@inspector/platform-adapters';
import { CredentialCipher, maskSecret } from '../crypto.js';
import { hashString } from '../demo-seed.js';
import { BadRequestError, NotFoundError } from '../errors.js';
import { InspectorRepository } from '../storage/repository.js';
import { SnapshotRecord, UserAccount } from '../types.js';

export interface DomesticOAuthServiceDeps {
  repo: InspectorRepository;
  cipher: CredentialCipher;
  listShops: (userId: string) => Shop[];
  assertShopAccess: (userId: string, shopId: string) => UserAccount;
  assertManager: (userId: string, actionLabel: string) => UserAccount;
  recomputeShop: (shopId: string, actorName: string) => SnapshotRecord;
}

/**
 * 基于标准化订单/退款核心内容计算确定性 SHA-256 指纹（修复旧版只按条数和当前毫秒导致重复入库或漏更正的缺陷）。
 */
function computeOrdersFingerprint(shopId: string, mode: string, orders: OrderLine[]): string {
  const canonical = orders
    .map((o) =>
      [
        o.subOrderId,
        o.orderId,
        o.sku,
        o.paidAtUtc,
        o.paymentStatus,
        o.isPaid ? 1 : 0,
        o.amount ?? '',
        o.currency,
        o.platformMeta?.consignTime ?? '',
        o.platformMeta?.tradeStatus ?? '',
      ].join('|'),
    )
    .sort()
    .join('\n');
  return hashString(`ord:${shopId}:${mode}:${canonical}`);
}

function computeRefundsFingerprint(shopId: string, mode: string, refunds: RefundEvent[]): string {
  const canonical = refunds
    .map((r) =>
      [
        r.subOrderId,
        r.refundId,
        r.refundStatusRaw,
        r.refundOutcome,
        r.refundSuccessAtUtc ?? '',
        r.refundAmount ?? '',
        r.currency,
        r.platformMeta?.refundPhase ?? '',
        r.platformMeta?.hasGoodReturn ?? '',
        r.platformMeta?.csStatus ?? '',
      ].join('|'),
    )
    .sort()
    .join('\n');
  return hashString(`ref:${shopId}:${mode}:${canonical}`);
}

/**
 * 中国区 6 大电商平台 OAuth 授权中心与千牛工作台内容同步服务。
 * 从 InspectorService 独立拆出，职责聚焦：平台应用配置、防重放 state、换票/刷新/撤销、凭据加密、连通测试、内容指纹幂等同步与千牛概览聚合。
 */
export class DomesticOAuthService {
  constructor(private readonly deps: DomesticOAuthServiceDeps) {}

  private computeLiveAuthStatus(row: ReturnType<InspectorRepository['findShopApiCredential']>) {
    if (!row) return 'UNBOUND' as const;
    if (row.authStatus === 'REVOKED' || row.authStatus === 'UNBOUND') return row.authStatus;
    if (row.expiresAtUtc) {
      const remMs = Date.parse(row.expiresAtUtc) - Date.now();
      if (remMs <= 0) return 'EXPIRED' as const;
      if (remMs <= 3600 * 1000) return 'EXPIRING_SOON' as const;
    }
    return 'AUTHORIZED' as const;
  }

  private resolvePlatformAppConfig(
    platform: DomesticPlatformId,
    defaultOrigin = 'http://127.0.0.1:3080',
  ): DomesticOAuthAppConfig {
    const meta = DOMESTIC_OAUTH_META[platform];
    const saved = this.deps.repo.findPlatformApp(platform);
    if (!saved) {
      throw new BadRequestError(`请先在“平台应用配置”中保存 ${meta.name} 的 AppKey 与 AppSecret。`);
    }
    const secretObj = this.deps.cipher.decryptJson<{ appSecret: string }>(saved.encryptedAppSecret);
    return {
      platform,
      appKey: saved.appKey,
      appSecret: secretObj.appSecret,
      redirectUri: saved.redirectUri || `${defaultOrigin}/api/domestic/oauth/${platform}/callback`,
      scope: saved.scope || meta.defaultScope,
      serviceId: saved.serviceId || undefined,
      grantMode: (saved.grantMode as OAuthGrantMode) || meta.defaultGrantMode,
    };
  }

  listDomesticPlatforms(userId: string) {
    const shops = this.deps.listShops(userId);
    const credRows = this.deps.repo.listShopApiCredentials();
    const credMap = new Map(credRows.map((c) => [c.shopId, c]));
    const domesticIds = new Set<string>(DOMESTIC_PLATFORM_SPECS.map((s) => s.id));
    const appRows = this.deps.repo.listPlatformApps();
    const appMap = new Map(appRows.map((a) => [a.platform, a]));

    const domesticShops = shops
      .filter((s) => domesticIds.has(s.platform))
      .map((shop) => {
        const cred = credMap.get(shop.id) ?? null;
        return {
          shop,
          hasCredentials: Boolean(cred && cred.authStatus !== 'REVOKED'),
          authStatus: this.computeLiveAuthStatus(cred),
          expiresAtUtc: cred?.expiresAtUtc ?? null,
          refreshExpiresAtUtc: cred?.refreshExpiresAtUtc ?? null,
          externalSubjectId: cred?.externalSubjectId ?? '',
          externalSubjectName: cred?.externalSubjectName ?? '',
          scopes: cred ? (JSON.parse(cred.scopesJson || '[]') as string[]) : [],
          grantMode:
            cred?.grantMode ??
            DOMESTIC_OAUTH_META[shop.platform as DomesticPlatformId]?.defaultGrantMode ??
            'authorization_code',
          lastTestStatus: cred ? cred.lastTestStatus : 'UNTESTED',
          lastTestMessage: cred ? cred.lastTestMessage : '',
          lastTestedAt: cred?.lastTestedAt ?? null,
        };
      });

    const oauthApps = listDomesticOAuthMeta().map((meta) => {
      const saved = appMap.get(meta.platform);
      let maskedSecret = '';
      if (saved) {
        try {
          const dec = this.deps.cipher.decryptJson<{ appSecret: string }>(saved.encryptedAppSecret);
          maskedSecret = maskSecret(dec.appSecret);
        } catch {
          maskedSecret = '****';
        }
      }
      return {
        meta,
        configured: Boolean(saved && saved.appKey),
        appKeyMasked: saved ? maskSecret(saved.appKey) : '',
        appKeyRaw: saved ? saved.appKey : '',
        appSecretMasked: maskedSecret,
        redirectUri: saved?.redirectUri || `http://127.0.0.1:3080/api/domestic/oauth/${meta.platform}/callback`,
        scope: saved?.scope ?? meta.defaultScope,
        serviceId: saved?.serviceId ?? '',
        grantMode: (saved?.grantMode as OAuthGrantMode) ?? meta.defaultGrantMode,
        updatedAt: saved?.updatedAt ?? null,
      };
    });

    return {
      specs: DOMESTIC_PLATFORM_SPECS,
      oauthApps,
      domesticShops,
    };
  }

  saveDomesticOAuthApp(
    userId: string,
    platform: DomesticPlatformId,
    payload: {
      appKey?: string;
      appSecret?: string;
      redirectUri?: string;
      scope?: string;
      serviceId?: string;
      grantMode?: OAuthGrantMode;
    },
  ) {
    const user = this.deps.assertManager(userId, '配置中国区平台 OAuth 应用信息');
    const meta = DOMESTIC_OAUTH_META[platform];
    if (!meta) throw new BadRequestError(`不支持的中国区平台：${platform}`);

    const prev = this.deps.repo.findPlatformApp(platform);
    const prevSecret = prev
      ? this.deps.cipher.decryptJson<{ appSecret: string }>(prev.encryptedAppSecret).appSecret
      : '';

    const appKey = payload.appKey?.trim() || prev?.appKey || '';
    const appSecret = payload.appSecret?.trim() || prevSecret;
    if (!appKey || !appSecret) {
      throw new BadRequestError('AppKey 与 AppSecret 为必填项（首次配置不可留空）。');
    }

    const grantMode: OAuthGrantMode =
      payload.grantMode && meta.supportedGrantModes.includes(payload.grantMode)
        ? payload.grantMode
        : ((prev?.grantMode as OAuthGrantMode) || meta.defaultGrantMode);

    this.deps.repo.upsertPlatformApp({
      platform,
      appKey,
      encryptedAppSecret: this.deps.cipher.encryptJson({ appSecret }),
      redirectUri:
        payload.redirectUri?.trim() ||
        prev?.redirectUri ||
        `http://127.0.0.1:3080/api/domestic/oauth/${platform}/callback`,
      scope: payload.scope !== undefined ? payload.scope.trim() : prev?.scope ?? meta.defaultScope,
      serviceId: payload.serviceId !== undefined ? payload.serviceId.trim() : prev?.serviceId ?? '',
      grantMode,
      updatedBy: user.displayName,
      updatedAt: new Date().toISOString(),
    });

    return this.listDomesticPlatforms(userId).oauthApps.find((a) => a.meta.platform === platform);
  }

  createDomesticAuthorizeUrl(
    userId: string,
    shopId: string,
    options?: { externalShopId?: string; baseOrigin?: string },
  ) {
    const user = this.deps.assertShopAccess(userId, shopId);
    const shop = this.deps.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');
    const platform = shop.platform as DomesticPlatformId;
    const config = this.resolvePlatformAppConfig(platform, options?.baseOrigin);

    const state = `st_${randomUUID().replace(/-/g, '')}`;
    const now = Date.now();
    this.deps.repo.insertOAuthState({
      state,
      shopId: shop.id,
      platform,
      grantMode: config.grantMode,
      externalShopId: options?.externalShopId?.trim() || '',
      initiatedBy: user.displayName,
      createdAt: new Date(now).toISOString(),
      expiresAtUtc: new Date(now + 10 * 60 * 1000).toISOString(),
      consumedAtUtc: null,
    });

    const built = buildDomesticAuthorizeUrl(config, state);
    return {
      shopId: shop.id,
      shopName: shop.name,
      platform,
      state,
      callbackUrl: config.redirectUri,
      ...built,
    };
  }

  private persistOAuthTokenBundle(params: {
    shopId: string;
    platform: DomesticPlatformId;
    appConfig: DomesticOAuthAppConfig;
    externalShopId?: string;
    bundle: Awaited<ReturnType<typeof exchangeDomesticOAuthToken>>;
    actorName: string;
    actionLabel: string;
  }) {
    const { shopId, platform, appConfig, externalShopId, bundle, actorName, actionLabel } = params;
    const prevRow = this.deps.repo.findShopApiCredential(shopId);
    const prevCreds = prevRow
      ? this.deps.cipher.decryptJson<DomesticCredentials & { refreshToken?: string }>(prevRow.encryptedPayload)
      : undefined;

    const storedPayload: DomesticCredentials & { refreshToken?: string } = {
      appKey: appConfig.appKey,
      appSecret: appConfig.appSecret,
      accessToken: bundle.accessToken,
      refreshToken: bundle.refreshToken || prevCreds?.refreshToken || '',
      shopId: externalShopId || bundle.externalSubjectId || prevCreds?.shopId,
      tokenMode: platform === 'weixin_store' ? 'static' : prevCreds?.tokenMode ?? 'static',
      sourceId: prevCreds?.sourceId ?? 'JOS',
    };

    const now = new Date().toISOString();
    this.deps.repo.upsertShopApiCredential({
      shopId,
      platform,
      encryptedPayload: this.deps.cipher.encryptJson(storedPayload),
      authStatus: 'AUTHORIZED',
      expiresAtUtc: bundle.expiresAtUtc,
      refreshExpiresAtUtc: bundle.refreshExpiresAtUtc,
      externalSubjectId: bundle.externalSubjectId || prevRow?.externalSubjectId || '',
      externalSubjectName: bundle.externalSubjectName || prevRow?.externalSubjectName || '',
      scopesJson: JSON.stringify(bundle.scopes),
      grantMode: appConfig.grantMode,
      lastTestStatus: 'OAUTH_OK',
      lastTestMessage: `${actionLabel}成功（${bundle.rawSummary}）`,
      updatedBy: actorName,
      updatedAt: now,
    });
  }

  async handleDomesticOAuthCallback(
    platform: DomesticPlatformId,
    query: { code?: string; state?: string; error?: string; errorDescription?: string },
    fetchImpl?: FetchLike,
    baseOrigin = 'http://127.0.0.1:3080',
  ) {
    if (query.error) {
      throw new BadRequestError(`平台拒绝授权：${query.error} ${query.errorDescription ?? ''}`.trim());
    }
    if (!query.state?.trim()) {
      throw new BadRequestError('回调缺少防重放 state 参数，已拒绝处理。');
    }
    const stateRow = this.deps.repo.findOAuthState(query.state.trim());
    if (!stateRow || stateRow.platform !== platform) {
      throw new BadRequestError('无效或平台不匹配的 OAuth state 参数。');
    }
    if (stateRow.consumedAtUtc) {
      throw new BadRequestError('该 OAuth state 已被使用（防重放拦截），请重新发起授权。');
    }
    if (Date.parse(stateRow.expiresAtUtc) <= Date.now()) {
      throw new BadRequestError('该 OAuth 授权会话已超时（超过 10 分钟），请重新发起授权。');
    }
    if (!query.code?.trim()) {
      throw new BadRequestError('回调缺少授权码 code。');
    }

    const appConfig = this.resolvePlatformAppConfig(platform, baseOrigin);
    const bundle = await exchangeDomesticOAuthToken({
      config: appConfig,
      code: query.code.trim(),
      shopId: stateRow.externalShopId || undefined,
      fetchImpl,
    });

    this.deps.repo.markOAuthStateConsumed(stateRow.state, new Date().toISOString());
    this.persistOAuthTokenBundle({
      shopId: stateRow.shopId,
      platform,
      appConfig,
      externalShopId: stateRow.externalShopId || undefined,
      bundle,
      actorName: stateRow.initiatedBy,
      actionLabel: 'OAuth 回调换票',
    });

    const shop = this.deps.repo.findShopById(stateRow.shopId);
    return {
      ok: true,
      shopId: stateRow.shopId,
      shopName: shop?.name ?? stateRow.shopId,
      platform,
      externalSubjectId: bundle.externalSubjectId,
      externalSubjectName: bundle.externalSubjectName,
      expiresAtUtc: bundle.expiresAtUtc,
      scopes: bundle.scopes,
    };
  }

  async exchangeDomesticOAuthManual(
    userId: string,
    shopId: string,
    payload: { code?: string; externalShopId?: string },
    fetchImpl?: FetchLike,
    baseOrigin = 'http://127.0.0.1:3080',
  ) {
    const user = this.deps.assertShopAccess(userId, shopId);
    const shop = this.deps.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');
    const platform = shop.platform as DomesticPlatformId;
    const appConfig = this.resolvePlatformAppConfig(platform, baseOrigin);

    const bundle = await exchangeDomesticOAuthToken({
      config: appConfig,
      code: payload.code?.trim(),
      shopId: payload.externalShopId?.trim(),
      fetchImpl,
    });

    this.persistOAuthTokenBundle({
      shopId: shop.id,
      platform,
      appConfig,
      externalShopId: payload.externalShopId?.trim(),
      bundle,
      actorName: user.displayName,
      actionLabel:
        appConfig.grantMode === 'authorization_self'
          ? '自用型直签取票'
          : appConfig.grantMode === 'client_credential'
            ? '稳定版 Token 获取'
            : '授权码手动换票',
    });

    return this.getMaskedDomesticCredentials(userId, shop.id);
  }

  async refreshDomesticShopToken(userId: string, shopId: string, fetchImpl?: FetchLike) {
    const user = this.deps.assertShopAccess(userId, shopId);
    const shop = this.deps.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');
    const platform = shop.platform as DomesticPlatformId;
    const appConfig = this.resolvePlatformAppConfig(platform);

    const prevRow = this.deps.repo.findShopApiCredential(shopId);
    const prevCreds = prevRow
      ? this.deps.cipher.decryptJson<DomesticCredentials & { refreshToken?: string }>(prevRow.encryptedPayload)
      : undefined;

    const bundle = await refreshDomesticOAuthToken({
      config: appConfig,
      refreshToken: prevCreds?.refreshToken ?? '',
      fetchImpl,
    });

    this.persistOAuthTokenBundle({
      shopId: shop.id,
      platform,
      appConfig,
      externalShopId: prevCreds?.shopId,
      bundle,
      actorName: user.displayName,
      actionLabel: 'OAuth 令牌刷新',
    });

    return this.getMaskedDomesticCredentials(userId, shop.id);
  }

  /**
   * 撤销店铺授权：立即清空加密访问令牌与刷新令牌并标记 REVOKED 停采，
   * 同时保留原店铺平台对应的 grantMode（修复旧版硬编码重置为 authorization_code 的问题）。
   */
  revokeDomesticShopAuth(userId: string, shopId: string) {
    const user = this.deps.assertShopAccess(userId, shopId);
    const shop = this.deps.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');
    const prevRow = this.deps.repo.findShopApiCredential(shopId);
    const preservedGrantMode =
      prevRow?.grantMode ??
      DOMESTIC_OAUTH_META[shop.platform as DomesticPlatformId]?.defaultGrantMode ??
      'authorization_code';

    const now = new Date().toISOString();
    this.deps.repo.upsertShopApiCredential({
      shopId: shop.id,
      platform: shop.platform,
      encryptedPayload: this.deps.cipher.encryptJson({ appKey: '', appSecret: '', accessToken: '', refreshToken: '' }),
      authStatus: 'REVOKED',
      expiresAtUtc: null,
      refreshExpiresAtUtc: null,
      externalSubjectId: '',
      externalSubjectName: '',
      scopesJson: '[]',
      grantMode: preservedGrantMode,
      lastTestStatus: 'REVOKED',
      lastTestMessage: '已撤销授权并清除本地令牌凭据（已停采）',
      updatedBy: user.displayName,
      updatedAt: now,
    });
    return this.getMaskedDomesticCredentials(userId, shop.id);
  }

  getMaskedDomesticCredentials(userId: string, shopId: string) {
    this.deps.assertShopAccess(userId, shopId);
    const row = this.deps.repo.findShopApiCredential(shopId);
    if (!row) {
      return { configured: false, authStatus: 'UNBOUND', masked: null };
    }
    const creds = this.deps.cipher.decryptJson<DomesticCredentials & { refreshToken?: string }>(row.encryptedPayload);
    return {
      configured: row.authStatus !== 'REVOKED' && Boolean(creds.accessToken || creds.appKey),
      platform: row.platform,
      authStatus: this.computeLiveAuthStatus(row),
      expiresAtUtc: row.expiresAtUtc,
      refreshExpiresAtUtc: row.refreshExpiresAtUtc,
      externalSubjectId: row.externalSubjectId,
      externalSubjectName: row.externalSubjectName,
      scopes: JSON.parse(row.scopesJson || '[]') as string[],
      grantMode: row.grantMode,
      lastTestStatus: row.lastTestStatus,
      lastTestMessage: row.lastTestMessage,
      lastTestedAt: row.lastTestedAt,
      masked: {
        appKey: maskSecret(creds.appKey),
        appSecret: maskSecret(creds.appSecret),
        accessToken: maskSecret(creds.accessToken),
        refreshToken: maskSecret(creds.refreshToken),
        shopId: creds.shopId ?? '',
        tokenMode: creds.tokenMode ?? 'static',
        sourceId: creds.sourceId ?? 'JOS',
      },
    };
  }

  saveDomesticCredentials(
    userId: string,
    shopId: string,
    platform: DomesticPlatformId,
    creds: DomesticCredentials & { refreshToken?: string },
  ) {
    const user = this.deps.assertShopAccess(userId, shopId);
    getDomesticSpec(platform);
    const prevRow = this.deps.repo.findShopApiCredential(shopId);
    const prevCreds = prevRow
      ? this.deps.cipher.decryptJson<DomesticCredentials & { refreshToken?: string }>(prevRow.encryptedPayload)
      : undefined;

    const merged: DomesticCredentials & { refreshToken?: string } = {
      appKey: creds.appKey?.trim() || prevCreds?.appKey || '',
      appSecret: creds.appSecret?.trim() || prevCreds?.appSecret || '',
      accessToken: creds.accessToken?.trim() || prevCreds?.accessToken || '',
      refreshToken: creds.refreshToken?.trim() || prevCreds?.refreshToken || '',
      shopId: creds.shopId !== undefined ? creds.shopId.trim() : prevCreds?.shopId,
      tokenMode: creds.tokenMode ?? prevCreds?.tokenMode ?? 'static',
      sourceId: creds.sourceId?.trim() || prevCreds?.sourceId || 'JOS',
    };

    const encryptedPayload = this.deps.cipher.encryptJson(merged);
    const now = new Date().toISOString();
    this.deps.repo.upsertShopApiCredential({
      shopId,
      platform,
      encryptedPayload,
      authStatus: merged.accessToken ? 'AUTHORIZED' : 'UNBOUND',
      expiresAtUtc: prevRow?.expiresAtUtc ?? null,
      refreshExpiresAtUtc: prevRow?.refreshExpiresAtUtc ?? null,
      externalSubjectId: merged.shopId || prevRow?.externalSubjectId || '',
      externalSubjectName: prevRow?.externalSubjectName ?? '',
      scopesJson: prevRow?.scopesJson ?? '[]',
      grantMode: prevRow?.grantMode ?? DOMESTIC_OAUTH_META[platform].defaultGrantMode,
      lastTestStatus: 'SAVED_UNTESTED',
      lastTestMessage: '已 AES-256-GCM 加密保存，待连通测试',
      updatedBy: user.displayName,
      updatedAt: now,
    });
    return this.getMaskedDomesticCredentials(userId, shopId);
  }

  async testDomesticShopConnection(
    userId: string,
    payload: {
      platform: DomesticPlatformId;
      shopId?: string;
      mode: 'DRY_RUN_SIGN' | 'LIVE_CALL';
      credsOverride?: Partial<DomesticCredentials>;
    },
  ) {
    let creds: DomesticCredentials = {
      appKey: payload.credsOverride?.appKey?.trim() || '',
      appSecret: payload.credsOverride?.appSecret?.trim() || '',
      accessToken: payload.credsOverride?.accessToken?.trim() || '',
      shopId: payload.credsOverride?.shopId?.trim(),
      tokenMode: payload.credsOverride?.tokenMode,
      sourceId: payload.credsOverride?.sourceId?.trim(),
    };

    if (payload.shopId) {
      this.deps.assertShopAccess(userId, payload.shopId);
      const row = this.deps.repo.findShopApiCredential(payload.shopId);
      if (row) {
        const saved = this.deps.cipher.decryptJson<DomesticCredentials>(row.encryptedPayload);
        creds = {
          appKey: creds.appKey || saved.appKey,
          appSecret: creds.appSecret || saved.appSecret,
          accessToken: creds.accessToken || saved.accessToken,
          shopId: creds.shopId || saved.shopId,
          tokenMode: creds.tokenMode ?? saved.tokenMode,
          sourceId: creds.sourceId || saved.sourceId,
        };
      }
    }

    const result = await testDomesticConnection({
      platform: payload.platform,
      creds,
      mode: payload.mode,
    });

    if (payload.shopId && this.deps.repo.findShopApiCredential(payload.shopId)) {
      this.deps.repo.updateShopApiCredentialTestResult(
        payload.shopId,
        result.ok ? (payload.mode === 'LIVE_CALL' ? 'LIVE_OK' : 'SIGN_OK') : 'FAILED',
        result.message.slice(0, 240),
        new Date().toISOString(),
      );
    }

    return result;
  }

  async syncDomesticShopData(
    userId: string,
    shopId: string,
    params: {
      mode: 'LIVE' | 'CONTRACT_MOCK';
      coverageStartUtc?: string;
      coverageEndUtc?: string;
      taobaoStrategy?: TaobaoFetchStrategy;
      includeQianniuWorkflowStates?: boolean;
    },
    fetchImpl?: FetchLike,
  ) {
    const user = this.deps.assertShopAccess(userId, shopId);
    const shop = this.deps.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');

    const platform = shop.platform as DomesticPlatformId;
    getDomesticSpec(platform);

    let creds: DomesticCredentials = { appKey: '', appSecret: '', accessToken: '' };
    const credRow = this.deps.repo.findShopApiCredential(shopId);
    if (credRow) {
      creds = this.deps.cipher.decryptJson<DomesticCredentials>(credRow.encryptedPayload);
    }

    const batchIdOrders = `api_ord_${randomUUID().slice(0, 8)}`;
    const batchIdRefunds = `api_ref_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const defaultEnd = new Date().toISOString();
    const defaultStart = new Date(Date.now() - 21 * 86400 * 1000).toISOString();

    const syncRes = await syncDomesticShop({
      platform,
      shop,
      creds,
      batchIdOrders,
      batchIdRefunds,
      coverageStartUtc: params.coverageStartUtc || defaultStart,
      coverageEndUtc: params.coverageEndUtc || defaultEnd,
      mode: params.mode,
      fetchImpl,
      taobaoStrategy: params.taobaoStrategy,
      includeQianniuWorkflowStates: params.includeQianniuWorkflowStates,
    });

    const ordHash = computeOrdersFingerprint(shopId, syncRes.mode, syncRes.orders);
    const refHash = computeRefundsFingerprint(shopId, syncRes.mode, syncRes.refunds);

    let duplicateOrders = false;
    let duplicateRefunds = false;

    this.deps.repo.runInTransaction(() => {
      const dupOrd = this.deps.repo.findDuplicateBatch({
        shopId: shop.id,
        dataType: 'orders',
        fileHash: ordHash,
        coverageStartUtc: syncRes.coverageStartUtc,
        coverageEndUtc: syncRes.coverageEndUtc,
      });
      if (!dupOrd) {
        this.deps.repo.insertImportBatch({
          id: batchIdOrders,
          shopId: shop.id,
          dataType: 'orders',
          sourceType: 'PLATFORM_API',
          dataOrigin: syncRes.dataOrigin,
          fileName: `${platform}_${syncRes.mode}_orders`,
          fileHash: ordHash,
          coverageStartUtc: syncRes.coverageStartUtc,
          coverageEndUtc: syncRes.coverageEndUtc,
          isCoverageVerified: true,
          rowCount: syncRes.orders.length,
          validRowCount: syncRes.orders.length,
          issueRowCount: 0,
          importedBy: user.displayName,
          importedAt: now,
        });
        this.deps.repo.insertOrderLines(batchIdOrders, syncRes.orders);
      } else {
        duplicateOrders = true;
      }

      const dupRef = this.deps.repo.findDuplicateBatch({
        shopId: shop.id,
        dataType: 'refunds',
        fileHash: refHash,
        coverageStartUtc: syncRes.coverageStartUtc,
        coverageEndUtc: syncRes.coverageEndUtc,
      });
      if (!dupRef) {
        this.deps.repo.insertImportBatch({
          id: batchIdRefunds,
          shopId: shop.id,
          dataType: 'refunds',
          sourceType: 'PLATFORM_API',
          dataOrigin: syncRes.dataOrigin,
          fileName: `${platform}_${syncRes.mode}_refunds`,
          fileHash: refHash,
          coverageStartUtc: syncRes.coverageStartUtc,
          coverageEndUtc: syncRes.coverageEndUtc,
          isCoverageVerified: true,
          rowCount: syncRes.refunds.length,
          validRowCount: syncRes.refunds.length,
          issueRowCount: 0,
          importedBy: user.displayName,
          importedAt: now,
        });
        this.deps.repo.insertRefundEvents(batchIdRefunds, syncRes.refunds);
      } else {
        duplicateRefunds = true;
      }
    });

    const snapshot = this.deps.recomputeShop(shop.id, user.displayName);
    return {
      shop,
      mode: syncRes.mode,
      dataOrigin: syncRes.dataOrigin,
      ordersCount: syncRes.orders.length,
      refundsCount: syncRes.refunds.length,
      duplicateOrders,
      duplicateRefunds,
      warnings: syncRes.warnings,
      signedPreview: syncRes.signedPreview,
      syncMeta: syncRes.syncMeta,
      qianniuSummary: syncRes.qianniuSummary,
      snapshot,
    };
  }

  /**
   * 千牛工作台同步总览：汇总当前账号已授权的全部淘宝/天猫店铺的授权状态、订单状态分布、
   * 售中/售后、仅退款/退货退款、发货前/发货后、小二介入计数、待商家处理计数与同步水位。
   */
  getQianniuOverview(userId: string) {
    const shops = this.deps.listShops(userId).filter((s) => s.platform === 'taobao');
    const credRows = this.deps.repo.listShopApiCredentials();
    const credMap = new Map(credRows.map((c) => [c.shopId, c]));
    const appRow = this.deps.repo.findPlatformApp('taobao');

    const shopCards = shops.map((shop) => {
      const orders = this.deps.repo.listOrderLinesByShop(shop.id);
      const refunds = this.deps.repo.listRefundEventsByShop(shop.id);
      const batches = this.deps.repo.listBatchesByShop(shop.id, 'desc');
      const cred = credMap.get(shop.id) ?? null;
      const latestSnap = this.deps.repo.findLatestSnapshot(shop.id);
      const summary = buildQianniuShopSummary({
        shopId: shop.id,
        shopName: shop.name,
        shopCode: shop.code,
        orders,
        refunds,
      });

      return {
        shop,
        authStatus: this.computeLiveAuthStatus(cred),
        externalSubjectId: cred?.externalSubjectId ?? '',
        externalSubjectName: cred?.externalSubjectName ?? '',
        expiresAtUtc: cred?.expiresAtUtc ?? null,
        lastTestedAt: cred?.lastTestedAt ?? null,
        lastTestStatus: cred?.lastTestStatus ?? 'UNTESTED',
        lastTestMessage: cred?.lastTestMessage ?? '',
        lastSyncAt: batches[0]?.importedAt ?? null,
        lastSourceType: batches[0]?.sourceType ?? null,
        coverageStartUtc: batches[0]?.coverageStartUtc ?? null,
        coverageEndUtc: batches[0]?.coverageEndUtc ?? null,
        batchCount: batches.length,
        dataOrigin: latestSnap?.dataOrigin ?? 'DEMO',
        snapshotStatus: latestSnap?.status ?? 'DATA_ISSUE',
        currNumer: latestSnap?.currNumer ?? 0,
        currDenom: latestSnap?.currDenom ?? 0,
        prevNumer: latestSnap?.prevNumer ?? 0,
        prevDenom: latestSnap?.prevDenom ?? 0,
        deltaPctPoints: latestSnap?.deltaPctPoints ?? null,
        summary,
      };
    });

    const totals = shopCards.reduce(
      (acc, card) => {
        acc.shopCount += 1;
        if (card.authStatus === 'AUTHORIZED' || card.authStatus === 'EXPIRING_SOON') {
          acc.authorizedShopCount += 1;
        }
        acc.tradeTotal += card.summary.tradeTotal;
        acc.toShip += card.summary.tradeStatusCounts.toShip;
        acc.shipped += card.summary.tradeStatusCounts.shipped;
        acc.finished += card.summary.tradeStatusCounts.finished;
        acc.closedPaid += card.summary.tradeStatusCounts.closedPaid;
        acc.refundTotal += card.summary.refundTotal;
        acc.needsSellerAction += card.summary.refundBreakdown.needsSellerActionCount;
        acc.csIntervened += card.summary.refundBreakdown.csIntervenedCount;
        acc.onsale += card.summary.refundBreakdown.onsaleCount;
        acc.aftersale += card.summary.refundBreakdown.aftersaleCount;
        acc.refundOnly += card.summary.refundBreakdown.refundOnlyCount;
        acc.returnRefund += card.summary.refundBreakdown.returnRefundCount;
        acc.beforeShip += card.summary.refundBreakdown.beforeShipCount;
        acc.afterShip += card.summary.refundBreakdown.afterShipCount;
        return acc;
      },
      {
        shopCount: 0,
        authorizedShopCount: 0,
        tradeTotal: 0,
        toShip: 0,
        shipped: 0,
        finished: 0,
        closedPaid: 0,
        refundTotal: 0,
        needsSellerAction: 0,
        csIntervened: 0,
        onsale: 0,
        aftersale: 0,
        refundOnly: 0,
        returnRefund: 0,
        beforeShip: 0,
        afterShip: 0,
      },
    );

    const taobaoSpec = getDomesticSpec('taobao');
    return {
      appConfigured: Boolean(appRow && appRow.appKey),
      redirectUri:
        appRow?.redirectUri || 'http://127.0.0.1:3080/api/domestic/oauth/taobao/callback',
      spec: taobaoSpec,
      totals,
      shops: shopCards,
      fieldMappings: QIANNIU_FIELD_MAPPINGS,
      syncBoundaries: [
        '当前默认演示数据与契约回放均为 DEMO，未绑定真实千牛店铺前不视为实网同步完成。',
        '所有 TOP 请求字段已强制通过 PII 黑名单校验，绝不拉取收货人姓名、手机号、地址或买家昵称。',
        '退款成功时间严格取 end_time，绝不使用 modified 替代，防止把协商更新误计入 168 小时窗口。',
        '支持自动翻页（use_has_next）与 1 天窗口增量切片（increment_sliced），贴合淘宝官方限制。',
      ],
    };
  }

  getQianniuFieldMap() {
    return {
      platform: 'taobao',
      name: '千牛工作台（淘宝 / 天猫卖家中心）字段与口径对照表',
      fields: QIANNIU_FIELD_MAPPINGS,
    };
  }

  hasShopRefreshToken(shopId: string): boolean {
    const row = this.deps.repo.findShopApiCredential(shopId);
    if (!row) return false;
    if (row.platform === 'weixin_store') return true;
    try {
      const creds = this.deps.cipher.decryptJson<DomesticCredentials & { refreshToken?: string }>(row.encryptedPayload);
      return Boolean(creds.refreshToken?.trim());
    } catch {
      return false;
    }
  }

  resetShopRetryState(userId: string, shopId: string) {
    this.deps.assertShopAccess(userId, shopId);
    const now = new Date().toISOString();
    const prev = this.deps.repo.findShopSyncState(shopId);
    const updated = {
      shopId,
      consecutiveFailures: 0,
      nextRetryAtUtc: null,
      retryPaused: false,
      lastError: '',
      lastTokenRefreshAtUtc: prev?.lastTokenRefreshAtUtc ?? null,
      lastTokenRefreshStatus: prev?.lastTokenRefreshStatus ?? '',
      lastSuccessAtUtc: prev?.lastSuccessAtUtc ?? null,
      updatedAtUtc: now,
    };
    this.deps.repo.upsertShopSyncState(updated);
    return updated;
  }

  /**
   * 全 6 大国内平台统一同步总览（淘宝/千牛、抖店、京东 POP、拼多多、小红书、微信小店）：
   * 汇总各平台店铺授权状态、Token 自动续期策略、指数退避状态、订单/退款状态分布与最近同步水位。
   */
  getDomesticOverview(userId: string, platformFilter?: DomesticPlatformId) {
    const domesticIds = new Set<string>(DOMESTIC_PLATFORM_SPECS.map((s) => s.id));
    const allShops = this.deps
      .listShops(userId)
      .filter((s) => domesticIds.has(s.platform) && (!platformFilter || s.platform === platformFilter));
    const credMap = new Map(this.deps.repo.listShopApiCredentials().map((c) => [c.shopId, c]));
    const syncStateMap = new Map(this.deps.repo.listShopSyncStates().map((st) => [st.shopId, st]));
    const appMap = new Map(this.deps.repo.listPlatformApps().map((a) => [a.platform, a]));

    const shopCards = allShops.map((shop) => {
      const pid = shop.platform as DomesticPlatformId;
      const orders = this.deps.repo.listOrderLinesByShop(shop.id);
      const refunds = this.deps.repo.listRefundEventsByShop(shop.id);
      const batches = this.deps.repo.listBatchesByShop(shop.id, 'desc');
      const cred = credMap.get(shop.id) ?? null;
      const syncState = syncStateMap.get(shop.id) ?? null;
      const latestSnap = this.deps.repo.findLatestSnapshot(shop.id);
      const summary = buildPlatformShopSummary({
        platform: pid,
        shopId: shop.id,
        shopName: shop.name,
        shopCode: shop.code,
        orders,
        refunds,
      });

      const meta = DOMESTIC_OAUTH_META[pid];
      return {
        shop,
        platform: pid,
        authStatus: this.computeLiveAuthStatus(cred),
        externalSubjectId: cred?.externalSubjectId ?? '',
        externalSubjectName: cred?.externalSubjectName ?? '',
        expiresAtUtc: cred?.expiresAtUtc ?? null,
        lastSyncAt: batches[0]?.importedAt ?? null,
        lastSourceType: batches[0]?.sourceType ?? null,
        batchCount: batches.length,
        dataOrigin: latestSnap?.dataOrigin ?? 'DEMO',
        snapshotStatus: latestSnap?.status ?? 'DATA_ISSUE',
        currNumer: latestSnap?.currNumer ?? 0,
        currDenom: latestSnap?.currDenom ?? 0,
        prevNumer: latestSnap?.prevNumer ?? 0,
        prevDenom: latestSnap?.prevDenom ?? 0,
        deltaPctPoints: latestSnap?.deltaPctPoints ?? null,
        syncState,
        tokenPolicy: PLATFORM_TOKEN_REFRESH_POLICIES[pid],
        links: {
          loginRedirectUrl: `/api/domestic/oauth/${encodeURIComponent(shop.id)}/login-redirect?userId=${encodeURIComponent(userId)}`,
          merchantLoginUrl: meta.merchantLoginUrl,
          developerConsoleUrl: meta.developerConsoleUrl,
          authorizeBaseUrl: meta.authorizeBaseUrl,
          docReference: meta.docReference,
        },
        summary,
      };
    });

    const byPlatform = DOMESTIC_PLATFORM_SPECS.map((spec) => {
      const list = shopCards.filter((c) => c.platform === spec.id);
      const app = appMap.get(spec.id);
      const meta = DOMESTIC_OAUTH_META[spec.id];
      return {
        platform: spec.id,
        name: spec.name,
        contractStatus: spec.contractStatus,
        appConfigured: Boolean(app && app.appKey),
        shopCount: list.length,
        authorizedCount: list.filter((c) => c.authStatus === 'AUTHORIZED' || c.authStatus === 'EXPIRING_SOON').length,
        tradeTotal: list.reduce((s, c) => s + c.summary.tradeTotal, 0),
        refundTotal: list.reduce((s, c) => s + c.summary.refundTotal, 0),
        needsSellerAction: list.reduce((s, c) => s + c.summary.refundBreakdown.needsSellerActionCount, 0),
        csIntervened: list.reduce((s, c) => s + c.summary.refundBreakdown.csIntervenedCount, 0),
        tokenPolicy: PLATFORM_TOKEN_REFRESH_POLICIES[spec.id],
        links: {
          portalAuthUrl: `/api/domestic/platforms/${spec.id}/portal-redirect?target=auth`,
          merchantLoginUrl: meta.merchantLoginUrl,
          developerConsoleUrl: meta.developerConsoleUrl,
          authorizeBaseUrl: meta.authorizeBaseUrl,
          docReference: meta.docReference,
        },
      };
    });

    return {
      byPlatform,
      shops: shopCards,
      tokenPolicies: PLATFORM_TOKEN_REFRESH_POLICIES,
      fieldMappings: QIANNIU_FIELD_MAPPINGS,
    };
  }
}
