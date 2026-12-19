import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { api } from '../api';
import type {
  DomesticOverviewResponse,
  DomesticPlatformSpec,
  QianniuFieldMappingItem,
} from '../types';
import { formatBeijingTime } from '../utils/time';

interface Props {
  userId: string;
  onGoOAuth: () => void;
  onOpenDrilldown: (shopId: string) => void;
  onRefreshCore: () => void;
}

const AUTH_BADGE: Record<string, { label: string; cls: string }> = {
  UNBOUND: { label: '未授权', cls: 'badge-neutral' },
  AUTHORIZED: { label: '已授权', cls: 'badge-success' },
  EXPIRING_SOON: { label: '即将过期(<1h)', cls: 'badge-warn' },
  EXPIRED: { label: '已过期', cls: 'badge-danger' },
  REVOKED: { label: '已撤销停采', cls: 'badge-danger' },
};

const POLICY_BADGE: Record<QianniuFieldMappingItem['syncPolicy'], { label: string; cls: string }> = {
  SYNCED: { label: '已同步', cls: 'badge-success' },
  DERIVED: { label: '派生归类', cls: 'badge-info' },
  STRIPPED_PII: { label: '强制剥离', cls: 'badge-danger' },
};

const PLATFORM_SHORT_NAME: Record<DomesticPlatformSpec['id'], string> = {
  taobao: '淘宝/天猫(千牛)',
  doudian: '抖店',
  jd: '京东 POP',
  pinduoduo: '拼多多',
  xiaohongshu: '小红书',
  weixin_store: '微信小店',
};

export const QianniuSyncPage: React.FC<Props> = ({
  userId,
  onGoOAuth,
  onOpenDrilldown,
  onRefreshCore,
}) => {
  const [overview, setOverview] = useState<DomesticOverviewResponse | null>(null);
  const [activePlatform, setActivePlatform] = useState<'ALL' | DomesticPlatformSpec['id']>('taobao');
  const [loading, setLoading] = useState(false);
  const [busyShopId, setBusyShopId] = useState<string | null>(null);
  const [taobaoStrategy, setTaobaoStrategy] = useState<'sold' | 'increment_sliced'>('increment_sliced');
  const [includeWorkflow, setIncludeWorkflow] = useState<boolean>(true);
  const [domainFilter, setDomainFilter] = useState<'ALL' | QianniuFieldMappingItem['domain']>('ALL');
  const [resultMsg, setResultMsg] = useState<{ ok: boolean; title: string; lines: string[] } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const resp = await api.getDomesticOverview(userId);
      setOverview(resp);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load().catch(() => {});
  }, [userId]);

  const handleSync = async (
    shopId: string,
    shopName: string,
    platform: DomesticPlatformSpec['id'],
    mode: 'CONTRACT_MOCK' | 'LIVE',
  ) => {
    setBusyShopId(shopId);
    setResultMsg(null);
    try {
      const res = await api.syncDomesticShop(userId, shopId, {
        mode,
        taobaoStrategy: platform === 'taobao' ? taobaoStrategy : undefined,
        includeQianniuWorkflowStates: mode === 'CONTRACT_MOCK' && platform === 'taobao' ? includeWorkflow : false,
      });
      await load();
      onRefreshCore();
      const lines = [
        `拉取订单 ${res.ordersCount} 行${res.duplicateOrders ? '（内容未变，已幂等跳过）' : ''} · 退款 ${res.refundsCount} 条${res.duplicateRefunds ? '（内容未变，已幂等跳过）' : ''}`,
        ...(res.syncMeta
          ? [
              `同步策略：${res.syncMeta.strategy} · 翻页 ${res.syncMeta.pagesFetched} 页${res.syncMeta.slices ? ` · 切片 ${res.syncMeta.slices} 段` : ''}${res.syncMeta.truncated ? '（已达上限，请缩小时间窗）' : ''}`,
            ]
          : []),
        ...res.warnings,
      ];
      setResultMsg({
        ok: true,
        title:
          mode === 'LIVE'
            ? `[${PLATFORM_SHORT_NAME[platform]}] 实网同步完成：${shopName}`
            : `[${PLATFORM_SHORT_NAME[platform]}] 契约回放完成（DEMO）：${shopName}`,
        lines,
      });
    } catch (err) {
      setResultMsg({
        ok: false,
        title: mode === 'LIVE' ? '实网同步失败' : '契约回放失败',
        lines: [err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setBusyShopId(null);
    }
  };

  const handleResetRetry = async (shopId: string) => {
    await api.resetShopRetryState(userId, shopId);
    await load();
  };

  if (loading && !overview) {
    return (
      <div className="card">
        <div className="card-body">正在加载全平台与千牛同步中心...</div>
      </div>
    );
  }
  if (!overview) {
    return (
      <div className="card">
        <div className="card-body">暂无同步数据。</div>
      </div>
    );
  }

  const shownShops =
    activePlatform === 'ALL'
      ? overview.shops
      : overview.shops.filter((c) => c.platform === activePlatform);

  const totals = shownShops.reduce(
    (acc, card) => {
      acc.shopCount += 1;
      if (card.authStatus === 'AUTHORIZED' || card.authStatus === 'EXPIRING_SOON') acc.authorized += 1;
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
      authorized: 0,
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

  const shownFields =
    domainFilter === 'ALL'
      ? overview.fieldMappings
      : overview.fieldMappings.filter((f) => f.domain === domainFilter);

  const renderSplitBar = (leftLabel: string, leftVal: number, rightLabel: string, rightVal: number) => {
    const sum = Math.max(1, leftVal + rightVal);
    const leftPct = Math.round((leftVal / sum) * 100);
    return (
      <div style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
          <span>
            <strong>{leftLabel}</strong>：{leftVal} 单（{leftVal + rightVal > 0 ? `${leftPct}%` : '—'}）
          </span>
          <span>
            <strong>{rightLabel}</strong>：{rightVal} 单（{leftVal + rightVal > 0 ? `${100 - leftPct}%` : '—'}）
          </span>
        </div>
        <div style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', background: '#e2e8f0' }}>
          <div style={{ width: `${leftVal + rightVal > 0 ? leftPct : 0}%`, background: '#1d4ed8' }} />
          <div style={{ width: `${leftVal + rightVal > 0 ? 100 - leftPct : 0}%`, background: '#0ea5e9' }} />
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="banner banner-info">
        <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div style={{ flex: 1 }}>
          <strong>中国区 6 大平台同步中心（默认高亮千牛）：</strong>
          已全部接入<strong>请求超时 + QPS 限流 + 指数退避重试</strong>、<strong>Token 官方窗口自动续期</strong>与<strong>专属契约回放归一化</strong>。全部时间按<strong>北京时间（GMT+8）</strong>展示。
        </div>
        <button className="btn btn-sm" onClick={onGoOAuth}>
          前往 OAuth 配置 <ArrowRight size={13} />
        </button>
      </div>

      {/* 6 平台汇总切换条 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Layers size={16} color="#1d4ed8" />
            平台视图切换（已覆盖全部 6 大国内平台）
          </h3>
          <button className="btn btn-sm" onClick={load}>
            <RefreshCw size={13} /> 刷新总览
          </button>
        </div>
        <div className="card-body">
          <div className="pill-tabs" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={`pill-tab ${activePlatform === 'ALL' ? 'active' : ''}`}
              onClick={() => setActivePlatform('ALL')}
            >
              全部平台（{overview.shops.length} 店）
            </button>
            {overview.byPlatform.map((p) => (
              <button
                key={p.platform}
                type="button"
                className={`pill-tab ${activePlatform === p.platform ? 'active' : ''}`}
                onClick={() => setActivePlatform(p.platform)}
              >
                {PLATFORM_SHORT_NAME[p.platform]}（{p.shopCount}）
              </button>
            ))}
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>平台</th>
                  <th>契约状态</th>
                  <th>店铺 / 已授权</th>
                  <th>订单 / 退款</th>
                  <th>待商家处理 / 介入</th>
                  <th>Token 自动续期策略</th>
                  <th>登录鉴权直达</th>
                </tr>
              </thead>
              <tbody>
                {overview.byPlatform.map((p) => (
                  <tr
                    key={p.platform}
                    className="clickable"
                    style={activePlatform === p.platform ? { background: '#eff6ff' } : undefined}
                    onClick={() => setActivePlatform(p.platform)}
                  >
                    <td><strong>{PLATFORM_SHORT_NAME[p.platform]}</strong></td>
                    <td>
                      <span className={`badge ${p.contractStatus === 'DOCUMENTED' ? 'badge-success' : 'badge-warn'}`}>
                        {p.contractStatus === 'DOCUMENTED' ? '已核合同' : '候选契约待登录复核'}
                      </span>
                    </td>
                    <td className="num">{p.shopCount} / {p.authorizedCount}</td>
                    <td className="num">{p.tradeTotal} / {p.refundTotal}</td>
                    <td className="num">{p.needsSellerAction} / {p.csIntervened}</td>
                    <td style={{ fontSize: 12 }}>{p.tokenPolicy.policySummary}</td>
                    <td style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        <a
                          className="btn btn-sm btn-primary"
                          href={`/api/domestic/platforms/${p.platform}/portal-redirect?target=auth&userId=${encodeURIComponent(userId)}`}
                          target="_blank"
                          rel="noreferrer"
                          title="已配 AppKey 时直达带参官方授权页；未配置或免跳转模式时打开中文引导页"
                        >
                          授权登录 <ExternalLink size={11} />
                        </a>
                        <a
                          className="btn btn-sm"
                          href={`/api/domestic/platforms/${p.platform}/portal-redirect?target=merchant`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          后台 <ExternalLink size={11} />
                        </a>
                        <a
                          className="btn btn-sm"
                          href={`/api/domestic/platforms/${p.platform}/portal-redirect?target=console`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          控制台 <ExternalLink size={11} />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* KPI 总览 */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">当前视图店铺（已授权 / 可见）</div>
          <div className="kpi-value num">
            {totals.authorized} / {totals.shopCount}
          </div>
          <div className="kpi-sub">
            {activePlatform === 'ALL' ? '全部 6 大平台汇总' : PLATFORM_SHORT_NAME[activePlatform]}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">同步子订单总数</div>
          <div className="kpi-value num">{totals.tradeTotal}</div>
          <div className="kpi-sub">
            待发 {totals.toShip} · 已发 {totals.shipped} · 成功 {totals.finished} · 退款关闭 {totals.closedPaid}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">待商家处理退款</div>
          <div
            className="kpi-value num"
            style={{ color: totals.needsSellerAction > 0 ? '#b45309' : '#047857' }}
          >
            {totals.needsSellerAction}
          </div>
          <div className="kpi-sub">不计入 168h 分子</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">小二 / 平台介入纠纷单</div>
          <div
            className="kpi-value num"
            style={{ color: totals.csIntervened > 0 ? '#b91c1c' : '#047857' }}
          >
            {totals.csIntervened}
          </div>
          <div className="kpi-sub">退款记录共 {totals.refundTotal} 条</div>
        </div>
      </div>

      {/* 店铺同步控制台 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Store size={16} color="#1d4ed8" />
            店铺同步与退避状态控制台
          </h3>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              千牛实网策略：
              <select
                value={taobaoStrategy}
                onChange={(e) => setTaobaoStrategy(e.target.value as 'sold' | 'increment_sliced')}
              >
                <option value="increment_sliced">1 天增量切片（推荐）</option>
                <option value="sold">订单列表全量翻页</option>
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeWorkflow}
                onChange={(e) => setIncludeWorkflow(e.target.checked)}
              />
              千牛回放含在途售后单
            </label>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>店铺 / 平台</th>
                <th>授权与来源</th>
                <th>168h 对比</th>
                <th>订单 / 退款状态分布</th>
                <th>自动续期与退避状态</th>
                <th>最近同步水位</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {shownShops.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 20 }}>
                    当前视图下暂无店铺，可前往「中国区平台 OAuth」一键添加。
                  </td>
                </tr>
              ) : (
                shownShops.map((card) => {
                  const st = AUTH_BADGE[card.authStatus] ?? AUTH_BADGE.UNBOUND;
                  const tc = card.summary.tradeStatusCounts;
                  const rc = card.summary.refundStatusCounts;
                  const isBusy = busyShopId === card.shop.id;
                  const syncSt = card.syncState;
                  return (
                    <tr key={card.shop.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{card.shop.name}</div>
                        <div className="muted num">
                          {PLATFORM_SHORT_NAME[card.platform]} · {card.shop.code}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <span className={`badge ${st.cls}`}>{st.label}</span>
                          <span className={`badge ${card.dataOrigin === 'DEMO' ? 'badge-warn' : 'badge-info'}`}>
                            {card.dataOrigin === 'DEMO' ? 'DEMO' : '真实数据'}
                          </span>
                        </div>
                        <div className="muted" style={{ marginTop: 4 }}>
                          批次 {card.batchCount} · {card.lastSourceType || '—'}
                        </div>
                      </td>
                      <td className="num">
                        <div>
                          <strong>{card.currNumer}/{card.currDenom}</strong> 对 {card.prevNumer}/{card.prevDenom}
                        </div>
                        <div className="muted">
                          {card.deltaPctPoints !== null
                            ? `${card.deltaPctPoints >= 0 ? '+' : ''}${card.deltaPctPoints.toFixed(2)} pp`
                            : '—'}
                        </div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>待发 <strong>{tc.toShip}</strong> · 已发 <strong>{tc.shipped}</strong> · 成功 <strong>{tc.finished}</strong> · 关闭 <strong>{tc.closedPaid}</strong></div>
                        <div>退款成功 <strong>{rc.succeeded}</strong> · 待同意 <strong>{rc.waitSellerAgree}</strong> · 待退/收 <strong>{rc.waitBuyerReturn + rc.waitSellerConfirm}</strong></div>
                      </td>
                      <td style={{ fontSize: 12, maxWidth: 220 }}>
                        {syncSt?.retryPaused ? (
                          <div>
                            <span className="badge badge-danger">已暂停重试({syncSt.consecutiveFailures}次)</span>
                            <div className="muted" style={{ marginTop: 3 }}>{syncSt.lastError}</div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ marginTop: 4 }}
                              onClick={() => handleResetRetry(card.shop.id)}
                            >
                              <RotateCcw size={11} /> 重置退避
                            </button>
                          </div>
                        ) : syncSt?.nextRetryAtUtc ? (
                          <div>
                            <span className="badge badge-warn">退避中({syncSt.consecutiveFailures}次)</span>
                            <div className="muted">下次：{formatBeijingTime(syncSt.nextRetryAtUtc)}</div>
                          </div>
                        ) : (
                          <div>
                            <span className="badge badge-success">正常</span>
                            <div className="muted">
                              {syncSt?.lastTokenRefreshStatus ? `续期：${syncSt.lastTokenRefreshStatus}` : card.tokenPolicy.policySummary.slice(0, 20) + '...'}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="num" style={{ fontSize: 12 }}>
                        <div>{formatBeijingTime(card.lastSyncAt)}</div>
                        <div className="muted">{card.summary.statusLegend}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          <a
                            className="btn btn-sm btn-primary"
                            href={card.links?.loginRedirectUrl || `/api/domestic/oauth/${encodeURIComponent(card.shop.id)}/login-redirect?userId=${encodeURIComponent(userId)}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            一键登录鉴权 <ExternalLink size={11} />
                          </a>
                          <button
                            className="btn btn-sm"
                            disabled={isBusy}
                            onClick={() => handleSync(card.shop.id, card.shop.name, card.platform, 'CONTRACT_MOCK')}
                          >
                            <Play size={12} /> 契约回放试跑
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={
                              isBusy ||
                              (card.authStatus !== 'AUTHORIZED' && card.authStatus !== 'EXPIRING_SOON')
                            }
                            onClick={() => handleSync(card.shop.id, card.shop.name, card.platform, 'LIVE')}
                          >
                            <RefreshCw size={12} /> 实网同步
                          </button>
                          <button className="btn btn-sm" onClick={() => onOpenDrilldown(card.shop.id)}>
                            证据下钻 <ExternalLink size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {resultMsg && (
          <div className="card-body" style={{ borderTop: '1px solid #e2e8f0' }}>
            <div className={`banner ${resultMsg.ok ? 'banner-success' : 'banner-danger'}`} style={{ marginBottom: 0, flexDirection: 'column', gap: 4 }}>
              <strong>{resultMsg.title}</strong>
              {resultMsg.lines.map((l, i) => (
                <div key={i} style={{ fontSize: 12 }}>• {l}</div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 退款维度结构拆分 + 高频原因 */}
      <div className="split-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">退款结构拆分（{activePlatform === 'ALL' ? '全部平台' : PLATFORM_SHORT_NAME[activePlatform]}）</h3>
          </div>
          <div className="card-body">
            {renderSplitBar('售中退款', totals.onsale, '售后退款', totals.aftersale)}
            {renderSplitBar('仅退款', totals.refundOnly, '退货退款', totals.returnRefund)}
            {renderSplitBar('发货前退款', totals.beforeShip, '发货后退款', totals.afterShip)}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <AlertTriangle size={16} color="#b45309" />
              高频退款原因与韧性说明
            </h3>
          </div>
          <div className="card-body">
            {shownShops[0]?.summary.topReasons.length ? (
              <div style={{ marginBottom: 12 }}>
                {shownShops[0].summary.topReasons.map((tr) => (
                  <div
                    key={tr.reason}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '5px 0',
                      borderBottom: '1px dashed #e2e8f0',
                      fontSize: 13,
                    }}
                  >
                    <span>{tr.reason}</span>
                    <span className="badge badge-neutral num">{tr.count} 笔</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted" style={{ marginBottom: 10 }}>暂无退款原因汇总。</div>
            )}
            <div className="muted" style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
              <CheckCircle2 size={13} color="#047857" style={{ flexShrink: 0, marginTop: 3 }} />
              <span>所有平台客户端已内置 AbortController 超时（15s）、平台级 QPS 间隔节流及 429/5xx/限流码指数退避重试。</span>
            </div>
            <div className="muted" style={{ display: 'flex', gap: 6 }}>
              <CheckCircle2 size={13} color="#047857" style={{ flexShrink: 0, marginTop: 3 }} />
              <span>拼多多、小红书、微信小店均已配备独立归一化器与契约回放（非千牛平台字段差异已在契约徽章明确标注）。</span>
            </div>
          </div>
        </div>
      </div>

      {/* 字段对照表 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">千牛工作台字段 ↔ TOP API ↔ 导出 CSV 表头 ↔ 本系统字段对照</h3>
          <div className="pill-tabs">
            {(['ALL', '订单', '子订单', '退款售后', '隐私剥离'] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={`pill-tab ${domainFilter === d ? 'active' : ''}`}
                onClick={() => setDomainFilter(d)}
              >
                {d === 'ALL' ? `全部（${overview.fieldMappings.length}）` : d}
              </button>
            ))}
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>所属模块</th>
                <th>千牛界面名称</th>
                <th>TOP API 字段</th>
                <th>导出 CSV 识别表头</th>
                <th>本系统映射字段</th>
                <th>同步策略</th>
                <th>口径说明</th>
              </tr>
            </thead>
            <tbody>
              {shownFields.map((f) => {
                const pb = POLICY_BADGE[f.syncPolicy];
                return (
                  <tr key={`${f.domain}-${f.qianniuLabel}`}>
                    <td><span className="badge badge-neutral">{f.domain}</span></td>
                    <td><strong>{f.qianniuLabel}</strong></td>
                    <td className="num" style={{ fontSize: 12 }}>{f.topApiField}</td>
                    <td style={{ fontSize: 12 }}>{f.exportHeaders.join(' / ')}</td>
                    <td className="num" style={{ fontSize: 12 }}>{f.internalField}</td>
                    <td><span className={`badge ${pb.cls}`}>{pb.label}</span></td>
                    <td style={{ fontSize: 12 }}>{f.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
