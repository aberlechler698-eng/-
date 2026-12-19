import { Router } from 'express';
import {
  DOMESTIC_OAUTH_META,
  DomesticOAuthMeta,
  DomesticPlatformId,
  OAuthGrantMode,
  TaobaoFetchStrategy,
} from '@inspector/platform-adapters';
import { ForbiddenError } from '../errors.js';
import { InspectorService } from '../services/inspector-service.js';
import { getActorId } from './helpers.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOAuthCallbackHtml(params: { ok: boolean; title: string; detail: string }): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #f4f6f9; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .box { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px 32px; max-width: 520px; width: 92%; box-shadow: 0 6px 24px rgba(15,23,42,0.06); }
    .tag { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; margin-bottom: 12px; background: ${params.ok ? '#ecfdf5' : '#fef2f2'}; color: ${params.ok ? '#047857' : '#b91c1c'}; }
    h1 { font-size: 18px; margin: 0 0 10px; }
    p { font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 18px; word-break: break-all; }
    a { display: inline-block; padding: 8px 16px; background: #1d4ed8; color: #fff; text-decoration: none; border-radius: 7px; font-size: 13px; }
  </style>
</head>
<body>
  <div class="box">
    <span class="tag">${params.ok ? 'OAuth 授权成功' : 'OAuth 授权未完成'}</span>
    <h1>${escapeHtml(params.title)}</h1>
    <p>${escapeHtml(params.detail)}</p>
    <a href="/">返回巡检系统</a>
  </div>
</body>
</html>`;
}

/**
 * 渲染本地中文鉴权引导页：未配置 AppKey、属免浏览器跳转模式或缺少店铺参数时，
 * 不再裸跳 oauth.taobao.com/authorize 等无参地址触发开放平台报错，而是提供清晰说明与官方入口链接。
 */
function renderAuthGuidanceHtml(params: {
  tag: string;
  tagTone: 'warn' | 'info' | 'danger';
  title: string;
  detail: string;
  callbackUrl?: string;
  tips?: string[];
  meta?: DomesticOAuthMeta;
  shopLinks?: Array<{ label: string; href: string }>;
}): string {
  const tagStyle =
    params.tagTone === 'danger'
      ? 'background:#fef2f2;color:#b91c1c;'
      : params.tagTone === 'info'
        ? 'background:#eff6ff;color:#1d4ed8;'
        : 'background:#fffbeb;color:#b45309;';

  const callbackHtml = params.callbackUrl
    ? `<div class="kv">
        <div class="kv-label">开放平台回调地址（Redirect URI / 需加入白名单）</div>
        <code>${escapeHtml(params.callbackUrl)}</code>
      </div>`
    : '';

  const tipsHtml =
    params.tips && params.tips.length > 0
      ? `<ul class="tips">${params.tips.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
      : '';

  const shopLinksHtml =
    params.shopLinks && params.shopLinks.length > 0
      ? `<div class="section">
          <div class="kv-label">请选择要发起授权的店铺（将自动生成防重放 state）：</div>
          <div class="actions">${params.shopLinks
            .map((s) => `<a class="btn btn-primary" href="${escapeHtml(s.href)}">${escapeHtml(s.label)}</a>`)
            .join('')}</div>
        </div>`
      : '';

  const metaLinksHtml = params.meta
    ? `<a class="btn btn-primary" href="${escapeHtml(params.meta.merchantLoginUrl)}" target="_blank" rel="noreferrer">登录商家后台</a>
       <a class="btn" href="${escapeHtml(params.meta.developerConsoleUrl)}" target="_blank" rel="noreferrer">开放平台控制台（申请 AppKey）</a>
       <a class="btn" href="${escapeHtml(params.meta.docReference)}" target="_blank" rel="noreferrer">官方 OAuth 文档</a>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #f4f6f9; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
    .box { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px 32px; max-width: 620px; width: 100%; box-shadow: 0 6px 24px rgba(15,23,42,0.06); }
    .tag { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; margin-bottom: 12px; ${tagStyle} }
    h1 { font-size: 19px; margin: 0 0 10px; line-height: 1.4; }
    p { font-size: 14px; color: #334155; line-height: 1.7; margin: 0 0 14px; word-break: break-word; }
    .kv { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin: 14px 0; }
    .kv-label { font-size: 12px; color: #64748b; margin-bottom: 6px; font-weight: 600; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; color: #0f172a; word-break: break-all; }
    .tips { margin: 10px 0 16px; padding-left: 18px; color: #475569; font-size: 13px; line-height: 1.75; }
    .section { margin: 14px 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .btn { display: inline-block; padding: 8px 14px; background: #fff; color: #0f172a; border: 1px solid #cbd5e1; text-decoration: none; border-radius: 7px; font-size: 13px; font-weight: 500; }
    .btn:hover { background: #f8fafc; }
    .btn-primary { background: #1d4ed8; color: #fff; border-color: #1d4ed8; }
    .btn-primary:hover { background: #1e40af; }
    .footer { margin-top: 16px; padding-top: 14px; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="box">
    <span class="tag">${escapeHtml(params.tag)}</span>
    <h1>${escapeHtml(params.title)}</h1>
    <p>${escapeHtml(params.detail)}</p>
    ${callbackHtml}
    ${tipsHtml}
    ${shopLinksHtml}
    <div class="actions">${metaLinksHtml}</div>
    <div class="footer">
      <a class="btn" href="/">返回巡检系统</a>
    </div>
  </div>
</body>
</html>`;
}

/**
 * 中国区 6 大电商平台 OAuth 授权中心与数据同步路由
 */
export function createDomesticRouter(service: InspectorService): Router {
  const router = Router();

  router.get('/api/domestic/platforms', (req, res, next) => {
    try {
      res.json(service.listDomesticPlatforms(getActorId(req)));
    } catch (e) {
      next(e);
    }
  });

  // 全 6 大国内平台统一同步总览与退避重置
  router.get('/api/domestic/overview', (req, res, next) => {
    try {
      const platform = req.query.platform ? (String(req.query.platform) as DomesticPlatformId) : undefined;
      res.json(service.getDomesticOverview(getActorId(req), platform));
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/domestic/shops/:shopId/reset-retry', (req, res, next) => {
    try {
      res.json({ syncState: service.resetShopRetryState(getActorId(req), req.params.shopId) });
    } catch (e) {
      next(e);
    }
  });

  // 千牛工作台（淘宝 / 天猫）同步总览与字段对照表
  router.get('/api/domestic/qianniu/overview', (req, res, next) => {
    try {
      res.json(service.getQianniuOverview(getActorId(req)));
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/domestic/qianniu/field-map', (_req, res, next) => {
    try {
      res.json(service.getQianniuFieldMap());
    } catch (e) {
      next(e);
    }
  });

  // 平台级 OAuth 应用配置（AppKey / 加密 AppSecret / RedirectUri / GrantMode）
  router.put('/api/domestic/apps/:platform', (req, res, next) => {
    try {
      const platform = req.params.platform as DomesticPlatformId;
      const saved = service.saveDomesticOAuthApp(getActorId(req), platform, {
        appKey: req.body?.appKey !== undefined ? String(req.body.appKey) : undefined,
        appSecret: req.body?.appSecret !== undefined ? String(req.body.appSecret) : undefined,
        redirectUri: req.body?.redirectUri !== undefined ? String(req.body.redirectUri) : undefined,
        scope: req.body?.scope !== undefined ? String(req.body.scope) : undefined,
        serviceId: req.body?.serviceId !== undefined ? String(req.body.serviceId) : undefined,
        grantMode: req.body?.grantMode as OAuthGrantMode | undefined,
      });
      res.json({ app: saved });
    } catch (e) {
      next(e);
    }
  });

  // 平台官方入口安全跳转（仅允许跳往白名单内的 6 大官方 HTTPS 入口，防 Open Redirect；
  // target=auth 时绝不裸跳无参数的 authorizeBaseUrl，避免平台网关报参数缺失错误）
  router.get('/api/domestic/platforms/:platform/portal-redirect', (req, res) => {
    const platform = req.params.platform as DomesticPlatformId;
    const meta = DOMESTIC_OAUTH_META[platform];
    if (!meta) {
      res
        .status(404)
        .type('html')
        .send(renderOAuthCallbackHtml({ ok: false, title: '未支持的平台', detail: `未找到平台：${platform}` }));
      return;
    }

    const target = String(req.query.target ?? 'merchant');
    if (target === 'console') {
      res.redirect(302, meta.developerConsoleUrl);
      return;
    }
    if (target === 'doc') {
      res.redirect(302, meta.docReference);
      return;
    }
    if (target !== 'auth') {
      res.redirect(302, meta.merchantLoginUrl);
      return;
    }

    // target=auth：检查是否已配置 AppKey、是否需要浏览器跳转，以及是否可绑定具体店铺生成带 state 的授权链接
    const actorId = req.query.userId ? String(req.query.userId) : getActorId(req);
    const origin = `${req.protocol}://${req.get('host') || '127.0.0.1:3080'}`;
    const defaultCallbackUrl = `${origin}/api/domestic/oauth/${platform}/callback`;

    let appEntry:
      | ReturnType<InspectorService['listDomesticPlatforms']>['oauthApps'][number]
      | undefined;
    let platformShops: ReturnType<InspectorService['listDomesticPlatforms']>['domesticShops'] = [];
    try {
      const info = service.listDomesticPlatforms(actorId);
      appEntry = info.oauthApps.find((a) => a.meta.platform === platform);
      platformShops = info.domesticShops.filter((d) => d.shop.platform === platform);
    } catch {
      res
        .status(403)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '访问受限',
            tagTone: 'danger',
            title: '无法读取当前账号的平台授权配置',
            detail: '请返回系统使用有效账号重新打开授权入口。',
          }),
        );
      return;
    }

    const grantMode = appEntry?.grantMode ?? meta.defaultGrantMode;
    const callbackUrl = appEntry?.redirectUri || defaultCallbackUrl;

    // 微信小店或抖店自用型等免浏览器跳转模式
    if (!meta.authorizeBaseUrl || (platform === 'doudian' && grantMode !== 'authorization_code')) {
      res
        .status(200)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '免浏览器跳转模式',
            tagTone: 'info',
            title: `${meta.name} 无需跳转网页授权`,
            detail: meta.refreshRuleNote,
            tips: [
              '如只是登录日常后台查看订单，请直接点击下方「登录商家后台」。',
              '如需接入自动同步，请在「开放平台控制台」获取密钥并在本系统「中国区 OAuth 中心」填写后直接点击取票/换票。',
            ],
            meta,
          }),
        );
      return;
    }

    // 尚未配置 AppKey/AppSecret：停止裸跳无参 oauth.* 地址，改用中文引导页
    if (!appEntry?.configured) {
      res
        .status(200)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '尚未配置 AppKey / AppSecret',
            tagTone: 'warn',
            title: `已拦截无参数授权跳转：${meta.name}`,
            detail:
              '直接打开官方 OAuth 授权地址而不带 client_id、redirect_uri、state 参数会被平台网关拒绝并提示错误。请按以下指引先登录后台或完成应用配置：',
            callbackUrl,
            tips: [
              '日常登录店铺查看订单/售后：直接点击下方「登录商家后台」（无需配置 AppKey）。',
              '开启 API 自动同步：先在「开放平台控制台」创建应用、拷贝 AppKey / AppSecret，并将上方回调地址加入白名单（正式环境需使用平台允许的公网 HTTPS 域名）。',
              '回到本系统「中国区平台 OAuth 中心」保存应用配置后，再点击对应店铺的「一键登录鉴权」即可自动生成防重放 state 并直达官方授权页。',
            ],
            meta,
          }),
        );
      return;
    }

    // 已配置 AppKey：若指定了 shopId（或当前账号下该平台仅有唯一 1 家店铺），自动生成 state 并 302 直达官方授权页
    const requestedShopId = req.query.shopId ? String(req.query.shopId) : undefined;
    const targetShop = requestedShopId
      ? platformShops.find((d) => d.shop.id === requestedShopId)
      : platformShops.length === 1
        ? platformShops[0]
        : undefined;

    if (requestedShopId && !targetShop) {
      res
        .status(403)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '无权访问',
            tagTone: 'danger',
            title: '无法访问指定店铺',
            detail: '当前账号无权发起该店铺的 OAuth 授权，或该店铺不属于当前平台。',
          }),
        );
      return;
    }

    if (targetShop) {
      try {
        const built = service.createDomesticAuthorizeUrl(actorId, targetShop.shop.id, {
          baseOrigin: origin,
        });
        if (built.authorizeUrl) {
          res.redirect(302, built.authorizeUrl);
          return;
        }
        res
          .status(200)
          .type('html')
          .send(
            renderAuthGuidanceHtml({
              tag: '免浏览器跳转模式',
              tagTone: 'info',
              title: `${meta.name} 无需网页授权跳转`,
              detail: built.hint,
              meta,
            }),
          );
        return;
      } catch (err) {
        if (err instanceof ForbiddenError) {
          res
            .status(403)
            .type('html')
            .send(
              renderAuthGuidanceHtml({
                tag: '无权访问',
                tagTone: 'danger',
                title: '无权发起该店铺授权',
                detail: err.message,
              }),
            );
          return;
        }
        res
          .status(200)
          .type('html')
          .send(
            renderAuthGuidanceHtml({
              tag: '应用参数待完善',
              tagTone: 'warn',
              title: `暂时无法生成 ${meta.name} 授权链接`,
              detail: err instanceof Error ? err.message : String(err),
              callbackUrl,
              meta,
            }),
          );
        return;
      }
    }

    // 已配置但存在 0 家或多家店铺：让用户显式选择店铺，避免误绑错误店铺
    res
      .status(200)
      .type('html')
      .send(
        renderAuthGuidanceHtml({
          tag: '请选择授权店铺',
          tagTone: 'info',
          title: `${meta.name} 应用已配置`,
          detail:
            platformShops.length > 0
              ? '当前账号下有多家该平台店铺，请明确选择要发起 OAuth 授权的店铺：'
              : '当前账号下尚无该平台店铺，请返回系统先新增店铺后再发起一键登录鉴权。',
          callbackUrl,
          shopLinks: platformShops.map((d) => ({
            label: `授权：${d.shop.name}（${d.shop.code}）`,
            href: `/api/domestic/oauth/${encodeURIComponent(d.shop.id)}/login-redirect?userId=${encodeURIComponent(actorId)}`,
          })),
          meta,
        }),
      );
  });

  // 一键登录鉴权跳转：校验店铺 RBAC 后，已配 AppKey 且为浏览器 OAuth 模式时自动生成防重放 state 并 302 直达官方授权页；
  // 未配置密钥或属免跳转模式时，返回本地中文引导页（同时提供商家后台与开放平台入口），不再误跳控制台导致报错。
  router.get('/api/domestic/oauth/:shopId/login-redirect', (req, res) => {
    const actorId = req.query.userId ? String(req.query.userId) : getActorId(req);
    const origin = `${req.protocol}://${req.get('host') || '127.0.0.1:3080'}`;

    let shop: ReturnType<InspectorService['listShops']>[number] | undefined;
    try {
      shop = service.listShops(actorId).find((s) => s.id === req.params.shopId);
    } catch {
      res
        .status(403)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '访问受限',
            tagTone: 'danger',
            title: '当前账号无效或无权访问',
            detail: '请返回系统切换有效账号后再发起店铺授权。',
          }),
        );
      return;
    }

    if (!shop) {
      res
        .status(403)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '无权访问',
            tagTone: 'danger',
            title: '无权发起该店铺授权',
            detail: '当前账号未被授权操作该店铺，或店铺 ID 不存在。',
          }),
        );
      return;
    }

    const platform = shop.platform as DomesticPlatformId;
    const meta = DOMESTIC_OAUTH_META[platform];
    const defaultCallbackUrl = `${origin}/api/domestic/oauth/${platform}/callback`;

    try {
      const built = service.createDomesticAuthorizeUrl(actorId, shop.id, {
        externalShopId: req.query.externalShopId ? String(req.query.externalShopId) : undefined,
        baseOrigin: origin,
      });
      if (built.authorizeUrl) {
        res.redirect(302, built.authorizeUrl);
        return;
      }
      res
        .status(200)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '免浏览器跳转模式',
            tagTone: 'info',
            title: `店铺「${shop.name}」无需跳转网页授权`,
            detail: built.hint,
            tips: [
              '日常登录查看订单/售后：点击下方「登录商家后台」。',
              'API 自动同步：请返回本系统「中国区平台 OAuth 中心」直接使用对应取票/换票按钮。',
            ],
            meta,
          }),
        );
    } catch (err) {
      res
        .status(200)
        .type('html')
        .send(
          renderAuthGuidanceHtml({
            tag: '待配置 AppKey / AppSecret',
            tagTone: 'warn',
            title: `店铺「${shop.name}」尚未完成开放平台应用配置`,
            detail: `${err instanceof Error ? err.message : String(err)}（为避免跳转到报错页面，已为您展示本地指引。）`,
            callbackUrl: defaultCallbackUrl,
            tips: [
              '如果只是平时登录商家工作台处理订单：直接点下方「登录商家后台」，不需要 AppKey。',
              '如果要开启系统自动同步：先在「开放平台控制台」申请应用并把上方回调地址加入白名单，然后回本系统填写 AppKey / AppSecret。',
              '注意：本机回环地址（如 http://127.0.0.1:...）通常无法直接通过公网平台域名校验，正式实网 OAuth 需使用平台允许的回调域名。',
            ],
            meta,
          }),
        );
    }
  });

  // 生成带一次性防重放 state 的 OAuth 授权链接
  router.post('/api/domestic/oauth/:shopId/authorize-url', (req, res, next) => {
    try {
      const origin = `${req.protocol}://${req.get('host') || '127.0.0.1:3080'}`;
      const result = service.createDomesticAuthorizeUrl(getActorId(req), req.params.shopId, {
        externalShopId: req.body?.externalShopId ? String(req.body.externalShopId) : undefined,
        baseOrigin: origin,
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  // 标准 OAuth 浏览器回调地址（各平台授权后回跳此地址，自动校验 state 并换票加密入库）
  router.get('/api/domestic/oauth/:platform/callback', async (req, res) => {
    const platform = req.params.platform as DomesticPlatformId;
    const origin = `${req.protocol}://${req.get('host') || '127.0.0.1:3080'}`;
    try {
      const result = await service.handleDomesticOAuthCallback(
        platform,
        {
          code: req.query.code ? String(req.query.code) : undefined,
          state: req.query.state ? String(req.query.state) : undefined,
          error: req.query.error ? String(req.query.error) : undefined,
          errorDescription: req.query.error_description ? String(req.query.error_description) : undefined,
        },
        undefined,
        origin,
      );
      res
        .status(200)
        .type('html')
        .send(
          renderOAuthCallbackHtml({
            ok: true,
            title: `店铺「${result.shopName}」授权完成`,
            detail: `平台：${result.platform}；外部主体：${result.externalSubjectId || '(未返回)'}；令牌到期：${result.expiresAtUtc ?? '以平台为准'}。访问令牌已使用 AES-256-GCM 加密保存。`,
          }),
        );
    } catch (err) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml({
            ok: false,
            title: 'OAuth 授权回调校验失败',
            detail: err instanceof Error ? err.message : String(err),
          }),
        );
    }
  });

  // 手动输入授权码 code 换票 / 抖店自用型直签取票 / 微信小店 stable_token
  router.post('/api/domestic/oauth/:shopId/exchange', async (req, res, next) => {
    try {
      const origin = `${req.protocol}://${req.get('host') || '127.0.0.1:3080'}`;
      const result = await service.exchangeDomesticOAuthManual(
        getActorId(req),
        req.params.shopId,
        {
          code: req.body?.code ? String(req.body.code) : undefined,
          externalShopId: req.body?.externalShopId ? String(req.body.externalShopId) : undefined,
        },
        undefined,
        origin,
      );
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  // 刷新店铺令牌
  router.post('/api/domestic/oauth/:shopId/refresh', async (req, res, next) => {
    try {
      const result = await service.refreshDomesticShopToken(getActorId(req), req.params.shopId);
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  // 撤销店铺授权（清除本地令牌并标记 REVOKED 停采）
  router.post('/api/domestic/oauth/:shopId/revoke', (req, res, next) => {
    try {
      const result = service.revokeDomesticShopAuth(getActorId(req), req.params.shopId);
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  router.get('/api/domestic/credentials/:shopId', (req, res, next) => {
    try {
      res.json(service.getMaskedDomesticCredentials(getActorId(req), req.params.shopId));
    } catch (e) {
      next(e);
    }
  });

  router.put('/api/domestic/credentials/:shopId', (req, res, next) => {
    try {
      const platform = String(req.body?.platform ?? '') as DomesticPlatformId;
      const saved = service.saveDomesticCredentials(getActorId(req), req.params.shopId, platform, {
        appKey: String(req.body?.appKey ?? ''),
        appSecret: String(req.body?.appSecret ?? ''),
        accessToken: String(req.body?.accessToken ?? ''),
        refreshToken: req.body?.refreshToken ? String(req.body.refreshToken) : undefined,
        shopId: req.body?.externalShopId !== undefined ? String(req.body.externalShopId) : undefined,
        tokenMode: req.body?.tokenMode === 'managed' ? 'managed' : 'static',
        sourceId: req.body?.sourceId ? String(req.body.sourceId) : undefined,
      });
      res.json(saved);
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/domestic/test-connection', async (req, res, next) => {
    try {
      const result = await service.testDomesticShopConnection(getActorId(req), {
        platform: String(req.body?.platform ?? '') as DomesticPlatformId,
        shopId: req.body?.shopId ? String(req.body.shopId) : undefined,
        mode: req.body?.mode === 'LIVE_CALL' ? 'LIVE_CALL' : 'DRY_RUN_SIGN',
        credsOverride: req.body?.creds,
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  router.post('/api/domestic/sync/:shopId', async (req, res, next) => {
    try {
      const result = await service.syncDomesticShopData(getActorId(req), req.params.shopId, {
        mode: req.body?.mode === 'LIVE' ? 'LIVE' : 'CONTRACT_MOCK',
        coverageStartUtc: req.body?.coverageStartUtc ? String(req.body.coverageStartUtc) : undefined,
        coverageEndUtc: req.body?.coverageEndUtc ? String(req.body.coverageEndUtc) : undefined,
        taobaoStrategy: req.body?.taobaoStrategy === 'increment_sliced' ? 'increment_sliced' : 'sold',
        includeQianniuWorkflowStates: Boolean(req.body?.includeQianniuWorkflowStates),
      });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  return router;
}
