import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Play,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { api } from '../api';
import type {
  DomesticOAuthAppSummary,
  DomesticPlatformSpec,
  DomesticShopBinding,
  OAuthGrantMode,
  UserAccount,
} from '../types';
import { formatBeijingTime } from '../utils/time';

interface Props {
  userId: string;
  currentUser: UserAccount | null;
  onSyncedShop: (shopId: string) => void;
  onRefreshCore: () => void;
}

const AUTH_STATUS_MAP: Record<string, { label: string; cls: string }> = {
  UNBOUND: { label: '未授权', cls: 'badge-neutral' },
  AUTHORIZED: { label: '已授权', cls: 'badge-success' },
  EXPIRING_SOON: { label: '即将过期(<1h)', cls: 'badge-warn' },
  EXPIRED: { label: '已过期', cls: 'badge-danger' },
  REVOKED: { label: '已撤销停采', cls: 'badge-danger' },
};

const GRANT_MODE_LABEL: Record<OAuthGrantMode, string> = {
  authorization_code: '标准 OAuth2 授权码模式（网页跳转）',
  authorization_self: '自用型直签换票（抖店免跳转）',
  client_credential: '商家自研稳定版 Token（微信小店免跳转）',
};

export const DomesticConnectPage: React.FC<Props> = ({
  userId,
  currentUser,
  onSyncedShop,
  onRefreshCore,
}) => {
  const [specs, setSpecs] = useState<DomesticPlatformSpec[]>([]);
  const [oauthApps, setOAuthApps] = useState<DomesticOAuthAppSummary[]>([]);
  const [domesticShops, setDomesticShops] = useState<DomesticShopBinding[]>([]);

  const [editingPlatform, setEditingPlatform] = useState<DomesticPlatformSpec['id']>('taobao');
  const [appKeyInput, setAppKeyInput] = useState('');
  const [appSecretInput, setAppSecretInput] = useState('');
  const [redirectUriInput, setRedirectUriInput] = useState('');
  const [scopeInput, setScopeInput] = useState('');
  const [serviceIdInput, setServiceIdInput] = useState('');
  const [grantModeInput, setGrantModeInput] = useState<OAuthGrantMode>('authorization_code');

  const [selectedShopId, setSelectedShopId] = useState<string>('');
  const [externalShopId, setExternalShopId] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [generatedAuth, setGeneratedAuth] = useState<{
    authorizeUrl: string | null;
    state: string;
    callbackUrl: string;
    requiresBrowserRedirect: boolean;
    hint: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [resultBox, setResultBox] = useState<{ ok: boolean; title: string; details: string[] } | null>(null);

  const load = async () => {
    const res = await api.getDomesticPlatforms(userId);
    setSpecs(res.specs);
    setOAuthApps(res.oauthApps);
    setDomesticShops(res.domesticShops);
    if (!selectedShopId && res.domesticShops[0]) {
      setSelectedShopId(res.domesticShops[0].shop.id);
    }
  };

  useEffect(() => {
    load().catch(() => {});
  }, [userId]);

  useEffect(() => {
    const app = oauthApps.find((a) => a.meta.platform === editingPlatform);
    if (app) {
      setAppKeyInput(app.appKeyRaw || '');
      setAppSecretInput('');
      setRedirectUriInput(app.redirectUri);
      setScopeInput(app.scope);
      setServiceIdInput(app.serviceId);
      setGrantModeInput(app.grantMode);
    }
  }, [editingPlatform, oauthApps]);

  const activeShopBinding = domesticShops.find((d) => d.shop.id === selectedShopId) ?? null;
  const activeEditingApp = oauthApps.find((a) => a.meta.platform === editingPlatform) ?? null;

  const handleSavePlatformApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResultBox(null);
    try {
      await api.saveDomesticOAuthApp(userId, editingPlatform, {
        appKey: appKeyInput,
        appSecret: appSecretInput || undefined,
        redirectUri: redirectUriInput,
        scope: scopeInput,
        serviceId: serviceIdInput,
        grantMode: grantModeInput,
      });
      setAppSecretInput('');
      await load();
      setResultBox({
        ok: true,
        title: `已保存「${activeEditingApp?.meta.name ?? editingPlatform}」OAuth 应用配置`,
        details: [
          'AppSecret 已使用 AES-256-GCM 加密存储，接口绝不回传明文。',
          `请将回调地址配置到开放平台控制台：${redirectUriInput}`,
        ],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: '保存平台 OAuth 应用失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAddShop = async (platform: DomesticPlatformSpec['id']) => {
    const spec = specs.find((s) => s.id === platform);
    const suffix = Math.floor(100 + Math.random() * 900);
    setBusy(true);
    setResultBox(null);
    try {
      const created = await api.createShop(userId, {
        code: `CN-${platform.toUpperCase()}-${suffix}`,
        name: `${spec?.name.split('（')[0] ?? platform} · 店铺 ${suffix}`,
        platform,
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: currentUser?.displayName.split('（')[0] || '运营',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '官方 OAuth 直连',
      });
      await load();
      onRefreshCore();
      setSelectedShopId(created.shop.id);
      setResultBox({
        ok: true,
        title: `已新增中国区店铺「${created.shop.name}」`,
        details: ['已在下方选中该店，可直接发起 OAuth 授权或执行契约回放试跑。'],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: '新增店铺失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAuthUrl = async (shopId: string) => {
    setSelectedShopId(shopId);
    setBusy(true);
    setResultBox(null);
    setGeneratedAuth(null);
    try {
      const res = await api.createDomesticAuthorizeUrl(userId, shopId, {
        externalShopId: externalShopId || undefined,
      });
      setGeneratedAuth(res);
      setResultBox({
        ok: true,
        title: res.requiresBrowserRedirect
          ? '已生成一次性 OAuth 授权链接（state 有效 10 分钟）'
          : `当前模式无需浏览器跳转（${res.grantMode}）`,
        details: [
          res.hint,
          `防重放 state：${res.state}`,
          `回调地址：${res.callbackUrl}`,
        ],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: '生成 OAuth 授权链接失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleExchangeToken = async (shopId: string) => {
    setBusy(true);
    setResultBox(null);
    try {
      const res = await api.exchangeDomesticOAuth(userId, shopId, {
        code: manualCode || undefined,
        externalShopId: externalShopId || undefined,
      });
      setManualCode('');
      await load();
      setResultBox({
        ok: true,
        title: `OAuth 换票成功（状态：${res.authStatus}）`,
        details: [res.lastTestMessage || '访问令牌与刷新令牌已 AES-256-GCM 加密入库。'],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: 'OAuth 换票失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshToken = async (shopId: string) => {
    setBusy(true);
    setResultBox(null);
    try {
      const res = await api.refreshDomesticOAuth(userId, shopId);
      await load();
      setResultBox({
        ok: true,
        title: `令牌刷新成功（状态：${res.authStatus}）`,
        details: [res.lastTestMessage || '已更新加密令牌与到期时间。'],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: '令牌刷新失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (shopId: string) => {
    setBusy(true);
    setResultBox(null);
    try {
      const res = await api.revokeDomesticOAuth(userId, shopId);
      await load();
      setResultBox({
        ok: true,
        title: `已撤销授权并清除本地凭据（${res.authStatus}）`,
        details: [res.lastTestMessage || '已停止该店接口采集。'],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: '撤销授权失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async (shopId: string, platform: string, mode: 'DRY_RUN_SIGN' | 'LIVE_CALL') => {
    setBusy(true);
    setResultBox(null);
    try {
      const res = await api.testDomesticConnection(userId, { platform, shopId, mode });
      await load();
      setResultBox({
        ok: res.ok,
        title: res.ok
          ? `${mode === 'LIVE_CALL' ? '实网只读探活成功' : '本地签名验算通过'}（${res.methodTested}）`
          : `测试未通过（${res.platform}）`,
        details: [
          res.message,
          res.signaturePreview ? `签名摘要：${res.signaturePreview}` : '',
          res.rawSnippet ? `返回片段：${res.rawSnippet}` : '',
        ].filter(Boolean),
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: '探活测试失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async (shopId: string, mode: 'CONTRACT_MOCK' | 'LIVE') => {
    setBusy(true);
    setResultBox(null);
    try {
      const res = await api.syncDomesticShop(userId, shopId, { mode });
      onRefreshCore();
      setResultBox({
        ok: true,
        title:
          mode === 'LIVE'
            ? `实网拉取完成：入库订单 ${res.ordersCount} 行、退款 ${res.refundsCount} 条`
            : `契约回放试跑完成（DEMO）：入库订单 ${res.ordersCount} 行、退款 ${res.refundsCount} 条`,
        details: [
          ...res.warnings,
          '已自动重算 168 小时早期退款规则，可点击右侧按钮进入证据下钻查看明细。',
        ],
      });
    } catch (err) {
      setResultBox({
        ok: false,
        title: mode === 'LIVE' ? '实网同步失败' : '契约回放失败',
        details: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="banner banner-info">
        <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>纯中国区 6 大电商平台 OAuth 授权中心：</strong>
          已完整对接 <strong>淘宝/天猫（千牛）、抖店、京东 POP、拼多多、小红书、微信小店</strong> 官方 OAuth 跳转链接、防重放 <code>state</code> 回调校验（<code>GET /api/domestic/oauth/:platform/callback</code>）、换票、刷新、撤销停采与 AES-256-GCM 加密存库。
          淘宝/天猫已对齐千牛工作台核心字段与 1 天增量切片拉取策略（严禁拉取买家 PII）。
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <KeyRound size={16} color="#1d4ed8" />
            第一步：配置中国区开放平台 OAuth 应用（每平台配置一次，可授权多家店铺）
          </h3>
          <span className="muted">点击下方平台标签切换配置；本地无公网域名时也可先用“手动填 code 换票”</span>
        </div>
        <div className="card-body">
          <div className="pill-tabs" style={{ marginBottom: 14 }}>
            {oauthApps.map((app) => (
              <button
                key={app.meta.platform}
                type="button"
                className={`pill-tab ${editingPlatform === app.meta.platform ? 'active' : ''}`}
                onClick={() => setEditingPlatform(app.meta.platform)}
              >
                {app.meta.name.split('（')[0]} {app.configured ? '✓' : '· 未配'}
              </button>
            ))}
          </div>

          {activeEditingApp && (
            <form onSubmit={handleSavePlatformApp}>
              <div className="muted" style={{ marginBottom: 10 }}>
                <strong>授权页：</strong>
                <code>{activeEditingApp.meta.authorizeBaseUrl ?? '免浏览器跳转（服务端直取）'}</code> ·{' '}
                <strong>换票端点：</strong>
                <code>{activeEditingApp.meta.tokenEndpoint}</code>
                <div style={{ marginTop: 4, color: '#9a3412' }}>
                  刷新与主体说明：{activeEditingApp.meta.refreshRuleNote}
                </div>
              </div>

              <div className="form-grid" style={{ marginBottom: 12 }}>
                <div className="form-field">
                  <label>AppKey / ClientID / AppID</label>
                  <input
                    type="text"
                    required
                    placeholder="填写开放平台控制台签发的 AppKey"
                    value={appKeyInput}
                    onChange={(e) => setAppKeyInput(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label>
                    AppSecret / ClientSecret
                    {activeEditingApp.appSecretMasked ? `（已保存：${activeEditingApp.appSecretMasked}）` : ''}
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={activeEditingApp.configured ? '留空保持原密文不变' : '首次保存必填'}
                    value={appSecretInput}
                    onChange={(e) => setAppSecretInput(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label>授权模式</label>
                  <select
                    value={grantModeInput}
                    onChange={(e) => setGrantModeInput(e.target.value as OAuthGrantMode)}
                  >
                    {activeEditingApp.meta.supportedGrantModes.map((m) => (
                      <option key={m} value={m}>
                        {GRANT_MODE_LABEL[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label>OAuth 回调地址（填入平台控制台白名单）</label>
                  <input
                    type="text"
                    value={redirectUriInput}
                    onChange={(e) => setRedirectUriInput(e.target.value)}
                  />
                </div>
                {editingPlatform === 'jd' && (
                  <div className="form-field">
                    <label>Scope（京东默认 snsapi_base）</label>
                    <input type="text" value={scopeInput} onChange={(e) => setScopeInput(e.target.value)} />
                  </div>
                )}
                {editingPlatform === 'doudian' && grantModeInput === 'authorization_code' && (
                  <div className="form-field">
                    <label>抖店工具型 Service ID</label>
                    <input
                      type="text"
                      placeholder="工具型应用服务市场 service_id"
                      value={serviceIdInput}
                      onChange={(e) => setServiceIdInput(e.target.value)}
                    />
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {currentUser?.role === 'MANAGER' ? (
                  <button className="btn btn-primary" type="submit" disabled={busy}>
                    <KeyRound size={14} /> 加密保存平台应用配置
                  </button>
                ) : (
                  <span className="muted">仅运营负责人（admin）可修改平台级 AppKey/AppSecret</span>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => navigator.clipboard?.writeText(redirectUriInput)}
                >
                  <Copy size={13} /> 复制回调地址
                </button>
                <a
                  className="btn btn-sm btn-primary"
                  href={`/api/domestic/platforms/${activeEditingApp.meta.platform}/portal-redirect?target=auth&userId=${encodeURIComponent(userId)}`}
                  target="_blank"
                  rel="noreferrer"
                  title="已配 AppKey 时直达带参官方授权页；未配置或免跳转模式时打开中文引导页，避免裸跳授权地址报错"
                >
                  直达授权登录页 <ExternalLink size={12} />
                </a>
                <a
                  className="btn btn-sm"
                  href={`/api/domestic/platforms/${activeEditingApp.meta.platform}/portal-redirect?target=merchant`}
                  target="_blank"
                  rel="noreferrer"
                >
                  商家后台登录 <ExternalLink size={12} />
                </a>
                <a
                  className="btn btn-sm"
                  href={`/api/domestic/platforms/${activeEditingApp.meta.platform}/portal-redirect?target=console`}
                  target="_blank"
                  rel="noreferrer"
                >
                  开放平台控制台 <ExternalLink size={12} />
                </a>
                <a
                  className="btn btn-sm"
                  href={activeEditingApp.meta.docReference}
                  target="_blank"
                  rel="noreferrer"
                >
                  官方 OAuth 文档 <ExternalLink size={12} />
                </a>
              </div>
            </form>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Plug size={16} color="#047857" />
            第二步：中国区店铺 OAuth 授权状态与同步台账（{domesticShops.length} 家）
          </h3>
          {currentUser?.role === 'MANAGER' && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(['taobao', 'doudian', 'jd', 'pinduoduo', 'xiaohongshu', 'weixin_store'] as const).map((p) => (
                <button
                  key={p}
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => handleQuickAddShop(p)}
                >
                  <Plus size={12} /> {specs.find((s) => s.id === p)?.name.split('（')[0] ?? p}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>店铺与平台</th>
                <th>OAuth 授权状态</th>
                <th>外部主体 / 令牌到期</th>
                <th>最近测试 / 备注</th>
                <th>快捷操作</th>
              </tr>
            </thead>
            <tbody>
              {domesticShops.map((d) => {
                const st = AUTH_STATUS_MAP[d.authStatus] ?? AUTH_STATUS_MAP.UNBOUND;
                const active = selectedShopId === d.shop.id;
                return (
                  <tr
                    key={d.shop.id}
                    className="clickable"
                    style={active ? { background: '#eff6ff' } : undefined}
                    onClick={() => {
                      setSelectedShopId(d.shop.id);
                      setGeneratedAuth(null);
                    }}
                  >
                    <td>
                      <div style={{ fontWeight: 700 }}>{d.shop.name}</div>
                      <div className="muted num">
                        {d.shop.platform} · {d.shop.code} · {d.shop.ownerName}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${st.cls}`}>{st.label}</span>
                      <div className="muted" style={{ marginTop: 3 }}>{d.grantMode}</div>
                    </td>
                    <td className="num" style={{ fontSize: 12 }}>
                      <div>主体：{d.externalSubjectId || '—'} {d.externalSubjectName ? `(${d.externalSubjectName})` : ''}</div>
                      <div className="muted">
                        AT 到期：{formatBeijingTime(d.expiresAtUtc)}
                      </div>
                    </td>
                    <td style={{ maxWidth: 260, fontSize: 12 }}>
                      <div>{d.lastTestMessage || '尚未发起授权或探活'}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <a
                          className="btn btn-sm btn-primary"
                          href={`/api/domestic/oauth/${encodeURIComponent(d.shop.id)}/login-redirect?userId=${encodeURIComponent(userId)}`}
                          target="_blank"
                          rel="noreferrer"
                          title="已配 AppKey 时自动附带一次性防重放 state 直达官方授权页；未配置或免跳转模式时打开本地中文引导页"
                        >
                          <ExternalLink size={12} /> 一键登录鉴权
                        </a>
                        <button
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => handleGenerateAuthUrl(d.shop.id)}
                        >
                          <Link2 size={12} /> 生成链接
                        </button>
                        {d.hasCredentials && (
                          <>
                            <button
                              className="btn btn-sm"
                              disabled={busy}
                              onClick={() => handleRefreshToken(d.shop.id)}
                            >
                              <RefreshCw size={12} /> 刷新
                            </button>
                            <button
                              className="btn btn-sm btn-danger-outline"
                              disabled={busy}
                              onClick={() => handleRevoke(d.shop.id)}
                            >
                              <ShieldOff size={12} /> 撤销
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {activeShopBinding && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              第三步：当前选中店铺「{activeShopBinding.shop.name}」授权换票与采集联调
            </h3>
            <span className="muted">平台：{activeShopBinding.shop.platform}</span>
          </div>
          <div className="card-body">
            {generatedAuth && (
              <div className="banner banner-info" style={{ flexDirection: 'column', gap: 6 }}>
                <strong>已生成防重放授权会话（state={generatedAuth.state}）</strong>
                <div style={{ fontSize: 12 }}>{generatedAuth.hint}</div>
                {generatedAuth.authorizeUrl && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
                    <a
                      className="btn btn-sm btn-primary"
                      href={generatedAuth.authorizeUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      新窗口打开官方授权页 <ExternalLink size={12} />
                    </a>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => navigator.clipboard?.writeText(generatedAuth.authorizeUrl || '')}
                    >
                      <Copy size={12} /> 复制授权链接给主账号扫码
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="form-grid" style={{ marginBottom: 12 }}>
              <div className="form-field">
                <label>手动粘贴授权码 code（本地无公网回调域名 / 小红书测试店适用）</label>
                <input
                  type="text"
                  placeholder="平台回调地址栏 ?code=xxxx 中的 code 值"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                />
              </div>
              {activeShopBinding.shop.platform === 'doudian' && (
                <div className="form-field">
                  <label>抖店外部 shop_id（自用型直签换票必填）</label>
                  <input
                    type="text"
                    placeholder="如 10001234"
                    value={externalShopId}
                    onChange={(e) => setExternalShopId(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => handleExchangeToken(activeShopBinding.shop.id)}
              >
                <KeyRound size={14} /> 执行换票 / 获取 Token
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => handleTest(activeShopBinding.shop.id, activeShopBinding.shop.platform, 'DRY_RUN_SIGN')}
              >
                <CheckCircle2 size={14} /> 本地签名验算
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => handleTest(activeShopBinding.shop.id, activeShopBinding.shop.platform, 'LIVE_CALL')}
              >
                <Plug size={14} /> 实网只读探活
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => handleSync(activeShopBinding.shop.id, 'CONTRACT_MOCK')}
              >
                <Play size={14} /> 契约回放试跑（无需密钥）
              </button>
              <button
                className="btn btn-danger-outline"
                disabled={
                  busy ||
                  (activeShopBinding.authStatus !== 'AUTHORIZED' &&
                    activeShopBinding.authStatus !== 'EXPIRING_SOON')
                }
                onClick={() => handleSync(activeShopBinding.shop.id, 'LIVE')}
              >
                <RefreshCw size={14} /> 实网拉取 21 天并巡检
              </button>
              <button
                className="btn btn-sm"
                onClick={() => onSyncedShop(activeShopBinding.shop.id)}
              >
                查看该店证据下钻
              </button>
            </div>

            {resultBox && (
              <div
                className={`banner ${resultBox.ok ? 'banner-success' : 'banner-danger'}`}
                style={{ marginTop: 14, marginBottom: 0, flexDirection: 'column', gap: 4 }}
              >
                <strong>{resultBox.title}</strong>
                {resultBox.details.map((line, i) => (
                  <div key={i} style={{ fontSize: 12, wordBreak: 'break-all' }}>
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <AlertTriangle size={16} color="#b45309" />
            中国区 6 大平台准入与接口口径边界备忘
          </h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>平台</th>
                <th>官方协议状态</th>
                <th>准入门槛</th>
                <th>关键口径提醒</th>
              </tr>
            </thead>
            <tbody>
              {specs.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.name}</strong></td>
                  <td>
                    <span className={`badge ${s.contractStatus === 'DOCUMENTED' ? 'badge-success' : 'badge-warn'}`}>
                      {s.contractStatus === 'DOCUMENTED' ? '已核合同' : '字段需登录核实'}
                    </span>
                  </td>
                  <td style={{ fontSize: 12 }}>{s.authGateWarning}</td>
                  <td style={{ fontSize: 12 }}>
                    {s.caveats.map((c, idx) => (
                      <div key={idx}>• {c}</div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
