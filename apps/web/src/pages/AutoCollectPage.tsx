import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import type { AutoCollectRun, AutoCollectStatus, UserAccount } from '../types';
import { formatBeijingTime } from '../utils/time';

interface Props {
  userId: string;
  currentUser: UserAccount | null;
  status: AutoCollectStatus | null;
  onStatusUpdated: (next: AutoCollectStatus) => void;
  onOpenShop: (shopId: string) => void;
}

const TRIGGER_LABELS: Record<AutoCollectRun['triggerType'], string> = {
  STARTUP: '程序启动',
  APP_OPEN: '打开页面',
  DAILY_0800: '每日 08:00',
  MANUAL: '手动触发',
};

const RUN_STATUS_META: Record<AutoCollectRun['status'], { label: string; badge: string }> = {
  COMPLETED: { label: '采集分析完成', badge: 'badge-success' },
  PARTIAL: { label: '部分完成（含失败）', badge: 'badge-warn' },
  SKIPPED_COOLDOWN: { label: '1 小时内已跳过', badge: 'badge-info' },
  FAILED: { label: '执行失败', badge: 'badge-danger' },
};

const COLLECT_STATUS_META: Record<
  AutoCollectRun['shopResults'][number]['collectStatus'],
  { label: string; badge: string }
> = {
  SYNCED_LIVE: { label: '已实连拉单', badge: 'badge-success' },
  SKIPPED_UNBOUND: { label: '未绑定（仅本地分析）', badge: 'badge-neutral' },
  SKIPPED_EXPIRED: { label: '授权过期（仅本地分析）', badge: 'badge-warn' },
  SKIPPED_UNSUPPORTED: { label: '报表模式（仅本地分析）', badge: 'badge-neutral' },
  FAILED: { label: '拉单失败（已回退分析）', badge: 'badge-danger' },
};

function formatDurationMinutes(ms: number): string {
  if (ms <= 0) return '0 分钟';
  const mins = Math.ceil(ms / 60000);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
  }
  return `${mins} 分钟`;
}

export const AutoCollectPage: React.FC<Props> = ({
  userId,
  currentUser,
  status,
  onStatusUpdated,
  onOpenShop,
}) => {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'info' | 'err'; text: string } | null>(null);

  const loadStatus = async () => {
    try {
      const next = await api.getAutoCollectStatus(userId);
      onStatusUpdated(next);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  useEffect(() => {
    loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const handleTrigger = async (force: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.triggerAutoCollect(userId, 'MANUAL', force);
      onStatusUpdated(res.status);
      setFeedback({
        type: res.skipped ? 'info' : 'ok',
        text: res.skipped
          ? `未执行采集：${res.run.summaryMessage}`
          : `已完成采集与多维分析：${res.run.summaryMessage}`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const activeRun = status?.lastEffectiveRun ?? status?.latestRun ?? null;
  const analysis = activeRun?.analysis ?? null;
  const isManager = currentUser?.role === 'MANAGER';

  return (
    <div>
      {feedback && (
        <div
          className={`banner ${
            feedback.type === 'ok'
              ? 'banner-success'
              : feedback.type === 'err'
                ? 'banner-danger'
                : 'banner-info'
          }`}
        >
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 顶部调度规则说明与操作栏 */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Activity size={17} color="#1d4ed8" /> 自动采集调度与冷却控制
            </h2>
            <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>
              程序启动 / 打开页面时自动触发一次，且每天北京时间 08:00 定时触发一次；两次有效采集间隔不足 1 小时自动跳过。
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={loadStatus} disabled={busy}>
              <RefreshCw size={14} /> 刷新状态
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => handleTrigger(false)} disabled={busy}>
              <Play size={14} /> {busy ? '执行中…' : '立即采集与分析'}
            </button>
            {isManager && status && !status.canRunNow && (
              <button
                className="btn btn-sm"
                onClick={() => handleTrigger(true)}
                disabled={busy}
                title="忽略 1 小时冷却限制，立即重新采集与分析"
              >
                忽略冷却强制执行
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 关键状态 KPI */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">上次有效采集时间</div>
          <div className="kpi-value" style={{ fontSize: 15 }}>
            {formatBeijingTime(status?.lastEffectiveRunAtUtc, true)}
          </div>
          <div className="kpi-sub">
            {status?.lastEffectiveRun
              ? `触发方式：${TRIGGER_LABELS[status.lastEffectiveRun.triggerType]}`
              : '尚未执行过采集'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">1 小时冷却状态</div>
          <div className="kpi-value" style={{ fontSize: 15 }}>
            {status?.canRunNow ? (
              <span style={{ color: '#047857' }}>已就绪（可立即采集）</span>
            ) : (
              <span style={{ color: '#b45309' }}>
                冷却中（剩 {formatDurationMinutes(status?.cooldownRemainingMs ?? 0)}）
              </span>
            )}
          </div>
          <div className="kpi-sub">冷却阈值：{Math.round((status?.cooldownMs ?? 3600000) / 60000)} 分钟</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">下次定时采集</div>
          <div className="kpi-value" style={{ fontSize: 15 }}>
            {formatBeijingTime(status?.nextScheduledAtUtc)}
          </div>
          <div className="kpi-sub">
            {status?.schedulerRunning ? `${status.scheduleLabel} · 运行中` : '调度器未启动'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">本轮诊断结论</div>
          <div className="kpi-value" style={{ fontSize: 15 }}>
            严重 {analysis?.summary.criticalCount ?? 0} · 注意 {analysis?.summary.warningCount ?? 0}
          </div>
          <div className="kpi-sub">
            待办建议 {analysis?.tasks.length ?? 0} 条 · 观察 {analysis?.summary.infoCount ?? 0} 项
          </div>
        </div>
      </div>

      {/* 多维诊断分析（证据 -> 判断 -> 动作） */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Sparkles size={17} color="#1d4ed8" /> 多维经营诊断（本地确定性规则引擎）
            </h2>
            <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>
              不依赖外部大模型 API，严格按“证据 → 判断 → 动作”输出；明确区分演示数据与真实授权数据。
            </div>
          </div>
          {analysis && (
            <span className={`badge ${analysis.dataMode === 'REAL_ONLY' ? 'badge-success' : 'badge-warn'}`}>
              {analysis.dataMode === 'REAL_ONLY'
                ? '真实数据'
                : analysis.dataMode === 'MIXED'
                  ? '演示与真实混合'
                  : '演示数据（真实业务验收未完成）'}
            </span>
          )}
        </div>

        <div className="card-body">
          {analysis && analysis.summary.currencyTotals.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              {analysis.summary.currencyTotals.map((ct) => (
                <span key={ct.currency} className="badge badge-info">
                  {ct.currency} 已支付 {ct.orderCount} 单
                  {ct.paidAmount !== null ? ` · 合计 ${ct.paidAmount.toLocaleString()}` : '（含缺金额行，不强行汇总）'}
                </span>
              ))}
              {analysis.summary.refundConcentrationTopShop && (
                <span className="badge badge-neutral">
                  退款最多：{analysis.summary.refundConcentrationTopShop.shopName}（
                  {analysis.summary.refundConcentrationTopShop.count} 条，占{' '}
                  {analysis.summary.refundConcentrationTopShop.sharePct}%）
                </span>
              )}
            </div>
          )}

          {!analysis || analysis.insights.length === 0 ? (
            <div className="muted" style={{ padding: '18px 0', textAlign: 'center' }}>
              暂无诊断结果，请先点击“立即采集与分析”。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {analysis.insights.map((ins) => {
                const isCritical = ins.level === 'critical';
                const isWarning = ins.level === 'warning';
                const Icon = isCritical ? ShieldAlert : isWarning ? AlertTriangle : Info;
                return (
                  <div
                    key={ins.id}
                    style={{
                      border: `1px solid ${isCritical ? '#fecaca' : isWarning ? '#fde68a' : '#e2e8f0'}`,
                      background: isCritical ? '#fef2f2' : isWarning ? '#fffbeb' : '#f8fafc',
                      borderRadius: 10,
                      padding: '12px 14px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Icon size={16} color={isCritical ? '#b91c1c' : isWarning ? '#b45309' : '#0369a1'} />
                        <strong style={{ fontSize: 14 }}>{ins.title}</strong>
                        <span className={`badge ${isCritical ? 'badge-danger' : isWarning ? 'badge-warn' : 'badge-info'}`}>
                          {isCritical ? '严重' : isWarning ? '注意' : '观察'}
                        </span>
                        {ins.dataOrigin === 'DEMO' && <span className="badge badge-neutral">演示</span>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {ins.metric && <span className="muted" style={{ fontWeight: 600 }}>{ins.metric}</span>}
                        {ins.shopId && (
                          <button className="btn btn-sm" onClick={() => onOpenShop(ins.shopId!)}>
                            查看下钻
                          </button>
                        )}
                      </div>
                    </div>
                    <p style={{ margin: '6px 0 8px', fontSize: 13, color: '#334155' }}>{ins.detail}</p>
                    <div style={{ fontSize: 13, color: '#0f172a' }}>
                      <strong>建议动作：</strong>
                      {ins.action}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 自动派生待办行动清单 */}
      {analysis && analysis.tasks.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <CheckCircle2 size={17} color="#047857" /> 自动派生待办建议（按优先级与岗位）
            </h2>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>优先级</th>
                  <th>建议岗位</th>
                  <th>行动内容</th>
                  <th>触发依据</th>
                  <th>建议截止（北京时间）</th>
                </tr>
              </thead>
              <tbody>
                {analysis.tasks.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <span
                        className={`badge ${
                          t.priority === 'P0' ? 'badge-danger' : t.priority === 'P1' ? 'badge-warn' : 'badge-info'
                        }`}
                      >
                        {t.priority}
                      </span>
                    </td>
                    <td>{t.ownerRole}</td>
                    <td>{t.title}</td>
                    <td className="muted">{t.reason}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatBeijingTime(t.dueAtUtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 最近一次有效采集的各店明细 */}
      {activeRun && activeRun.shopResults.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              最近一次采集各店明细（{formatBeijingTime(activeRun.finishedAtUtc, true)}）
            </h2>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>店铺</th>
                  <th>平台</th>
                  <th>采集状态</th>
                  <th>巡检快照</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {activeRun.shopResults.map((sr) => {
                  const meta = COLLECT_STATUS_META[sr.collectStatus];
                  return (
                    <tr key={sr.shopId}>
                      <td>
                        <button
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#1d4ed8',
                            cursor: 'pointer',
                            padding: 0,
                            fontWeight: 600,
                            fontSize: 14,
                          }}
                          onClick={() => onOpenShop(sr.shopId)}
                        >
                          {sr.shopName}
                        </button>
                      </td>
                      <td>{sr.platform}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className={`badge ${meta.badge}`}>{meta.label}</span>
                          {(sr.collectStatus === 'SKIPPED_UNBOUND' || sr.collectStatus === 'SKIPPED_EXPIRED') && (
                            <a
                              className="btn btn-sm btn-primary"
                              href={`/api/domestic/oauth/${encodeURIComponent(sr.shopId)}/login-redirect?userId=${encodeURIComponent(userId)}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              一键登录鉴权 <ExternalLink size={11} />
                            </a>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-neutral">{sr.recomputedStatus}</span>
                      </td>
                      <td className="muted">{sr.message}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 采集历史记录 */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Clock size={17} color="#475569" /> 采集与分析历史记录
          </h2>
        </div>
        {!status || status.recentRuns.length === 0 ? (
          <div className="card-body muted" style={{ textAlign: 'center' }}>
            暂无运行记录。
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>时间（北京时间）</th>
                  <th>触发方式</th>
                  <th>执行结果</th>
                  <th>耗时</th>
                  <th>摘要</th>
                </tr>
              </thead>
              <tbody>
                {status.recentRuns.map((run) => {
                  const meta = RUN_STATUS_META[run.status];
                  return (
                    <tr key={run.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatBeijingTime(run.finishedAtUtc, true)}</td>
                      <td>{TRIGGER_LABELS[run.triggerType]}</td>
                      <td>
                        <span className={`badge ${meta.badge}`}>{meta.label}</span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{run.durationMs} ms</td>
                      <td className="muted">{run.summaryMessage}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
