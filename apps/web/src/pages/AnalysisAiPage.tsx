import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wifi,
} from 'lucide-react';
import { api } from '../api';
import type {
  AnalysisOverviewResponse,
  AnalysisRuleConfig,
  LocalAiAnalysisRecord,
  LocalAiProvider,
  LocalAiSkillId,
  ShopMixRateDecomposition,
  UserAccount,
} from '../types';
import { formatBeijingTime } from '../utils/time';

interface Props {
  userId: string;
  currentUser: UserAccount | null;
  onShowcaseLoaded: () => void | Promise<void>;
  onRulesUpdated?: () => void | Promise<void>;
  onOpenShop: (shopId: string) => void;
}

const DRIVER_META: Record<
  ShopMixRateDecomposition['driver'],
  { label: string; badge: string }
> = {
  RATE_DRIVEN: { label: '率升主导（真实波动）', badge: 'badge-danger' },
  MIX_DRIVEN: { label: '结构主导（辛普森悖论）', badge: 'badge-warn' },
  MIXED: { label: '率/结构叠加驱动', badge: 'badge-info' },
  STABLE: { label: '基本稳定', badge: 'badge-success' },
  INSUFFICIENT: { label: '样本不足', badge: 'badge-neutral' },
};

const TRACE_STATUS_META = {
  HIT: { label: '已命中', badge: 'badge-danger' },
  CLEAR: { label: '正常未命中', badge: 'badge-success' },
  SKIPPED: { label: '字段缺省跳过', badge: 'badge-neutral' },
} as const;

export const AnalysisAiPage: React.FC<Props> = ({
  userId,
  currentUser,
  onShowcaseLoaded,
  onRulesUpdated,
  onOpenShop,
}) => {
  const [overview, setOverview] = useState<AnalysisOverviewResponse | null>(null);
  const [ruleDraft, setRuleDraft] = useState<AnalysisRuleConfig | null>(null);
  const [aiDraft, setAiDraft] = useState<{
    enabled: boolean;
    provider: LocalAiProvider;
    baseUrl: string;
    model: string;
    apiKey: string;
    timeoutMs: number;
    temperature: number;
    skillIds: LocalAiSkillId[];
    localOnlyGuard: boolean;
  } | null>(null);

  const [focusQuestion, setFocusQuestion] = useState('');
  const [promptPreview, setPromptPreview] = useState<{ text: string; piiGuarantee: string } | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; models: string[] } | null>(null);
  const [latestAiRecord, setLatestAiRecord] = useState<LocalAiAnalysisRecord | null>(null);
  const [expandedShopId, setExpandedShopId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'info' | 'err'; text: string } | null>(null);

  const isManager = currentUser?.role === 'MANAGER';

  const loadOverview = async () => {
    setBusy(true);
    try {
      const data = await api.getAnalysisOverview(userId);
      setOverview(data);
      setRuleDraft(data.ruleConfig);
      setAiDraft({
        enabled: data.localAiConfig.enabled,
        provider: data.localAiConfig.provider,
        baseUrl: data.localAiConfig.baseUrl,
        model: data.localAiConfig.model,
        apiKey: '',
        timeoutMs: data.localAiConfig.timeoutMs,
        temperature: data.localAiConfig.temperature,
        skillIds: data.localAiConfig.skillIds,
        localOnlyGuard: data.localAiConfig.localOnlyGuard,
      });
      setLatestAiRecord(data.history[0] ?? null);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const handleLoadShowcase = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.resetShowcaseDemo(userId);
      await onShowcaseLoaded();
      await loadOverview();
      setFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRules = async () => {
    if (!ruleDraft) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.updateAnalysisRules(userId, ruleDraft);
      setRuleDraft(res.ruleConfig);
      setOverview((prev) =>
        prev ? { ...prev, ruleConfig: res.ruleConfig, analysis: res.analysis } : prev,
      );
      await onRulesUpdated?.();
      setFeedback({
        type: 'ok',
        text: `规则阈值已保存并联动重算全部店铺（每日清单与多维诊断已同步更新）：严重 ${res.analysis.summary.criticalCount} 项、注意 ${res.analysis.summary.warningCount} 项。`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAiConfig = async () => {
    if (!aiDraft) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.updateLocalAiConfig(userId, {
        ...aiDraft,
        apiKey: aiDraft.apiKey.trim() || undefined,
      });
      setOverview((prev) => (prev ? { ...prev, localAiConfig: res.config } : prev));
      setAiDraft((prev) => (prev ? { ...prev, apiKey: '' } : prev));
      setFeedback({ type: 'ok', text: '本地 AI 接入配置已保存。' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleTestAi = async () => {
    if (!aiDraft) return;
    setAiBusy(true);
    setTestResult(null);
    try {
      const res = await api.testLocalAi(userId, {
        provider: aiDraft.provider,
        baseUrl: aiDraft.baseUrl,
        model: aiDraft.model,
        apiKey: aiDraft.apiKey.trim() || undefined,
        localOnlyGuard: aiDraft.localOnlyGuard,
      });
      setTestResult({ ok: res.ok, message: res.message, models: res.models });
      if (res.ok && res.models.length > 0 && !res.models.includes(aiDraft.model)) {
        setAiDraft((prev) => (prev ? { ...prev, model: res.models[0] } : prev));
      }
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : String(err), models: [] });
    } finally {
      setAiBusy(false);
    }
  };

  const handlePreviewPrompt = async () => {
    if (!aiDraft) return;
    setAiBusy(true);
    setFeedback(null);
    try {
      const res = await api.previewLocalAiPrompt(userId, {
        focusQuestion,
        skillIds: aiDraft.skillIds,
      });
      setPromptPreview({ text: res.promptPreview, piiGuarantee: res.piiGuarantee });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiBusy(false);
    }
  };

  const handleRunLocalAi = async () => {
    if (!aiDraft) return;
    setAiBusy(true);
    setFeedback(null);
    try {
      // 若是负责人，先确保最新配置落库再运行分析
      if (isManager) {
        await api.updateLocalAiConfig(userId, {
          ...aiDraft,
          apiKey: aiDraft.apiKey.trim() || undefined,
        });
      }
      const res = await api.runLocalAiAnalyze(userId, {
        focusQuestion,
        skillIds: aiDraft.skillIds,
      });
      setLatestAiRecord(res.record);
      setOverview((prev) =>
        prev
          ? { ...prev, analysis: res.analysis, history: [res.record, ...prev.history].slice(0, 15) }
          : prev,
      );
      setFeedback({
        type: res.record.status === 'SUCCEEDED' ? 'ok' : 'info',
        text:
          res.record.status === 'SUCCEEDED'
            ? `本地 AI 专项分析完成（耗时 ${res.record.durationMs} ms）。`
            : `当前未连接本地模型：${res.record.headline}`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiBusy(false);
    }
  };

  const toggleSkill = (id: LocalAiSkillId) => {
    setAiDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.skillIds.includes(id);
      const next = exists ? prev.skillIds.filter((x) => x !== id) : [...prev.skillIds, id];
      return { ...prev, skillIds: next.length > 0 ? next : [id] };
    });
  };

  const analysis = overview?.analysis ?? null;
  const decomps = analysis?.mixRateDecompositions ?? [];
  const traces = analysis?.ruleTraces ?? [];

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

      {/* 顶部工作流说明与一键加载 6 平台脱敏展示数据 */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Sparkles size={17} color="#1d4ed8" /> 全流程分析工作台：脱敏展示数据 → 规则引擎分解 → 本地 AI（Skill）专项分析
            </h2>
            <div className="muted" style={{ marginTop: 4, fontSize: 13 }}>
              先由本地确定性规则完成可核对的阈值判断与 Kitagawa 率/结构分解，再把完全脱敏的聚合结论交给外部本地部署 AI（遵循 GitHub 开源 Skill）做专项深挖。
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={loadOverview} disabled={busy}>
              <RefreshCw size={14} /> 刷新分析
            </button>
            {isManager && (
              <button className="btn btn-sm btn-primary" onClick={handleLoadShowcase} disabled={busy}>
                <Database size={14} /> 一键加载 6 平台全功能脱敏数据
              </button>
            )}
          </div>
        </div>
        <div className="card-body" style={{ paddingTop: 10 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-warn">
              {analysis?.dataMode === 'REAL_ONLY'
                ? '当前为真实授权数据'
                : analysis?.dataMode === 'MIXED'
                  ? '演示与真实混合模式'
                  : '演示模式（DEMO）· 仅用于全面功能展示'}
            </span>
            <span className="badge badge-info">零买家 PII 外发 · 仅向本地 AI 传递聚合统计</span>
            <span className="badge badge-neutral">
              当前严重 {analysis?.summary.criticalCount ?? 0} · 注意 {analysis?.summary.warningCount ?? 0} · 观察{' '}
              {analysis?.summary.infoCount ?? 0}
            </span>
          </div>
        </div>
      </div>

      {/* 步骤 1：可配置确定性分析规则 + 执行追踪 */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <SlidersHorizontal size={16} color="#1d4ed8" /> 步骤 1：确定性分析规则（可调阈值 · 实时重算）
            </h3>
            <div className="muted" style={{ marginTop: 3 }}>
              每条规则阈值透明可改，保存后持久化到本地 SQLite 并立即重算所有店铺结论。
            </div>
          </div>
          {isManager && ruleDraft && (
            <button className="btn btn-sm btn-primary" onClick={handleSaveRules} disabled={busy}>
              <Save size={13} /> 保存规则并立即重算
            </button>
          )}
        </div>
        <div className="card-body">
          {ruleDraft && (
            <div className="form-grid" style={{ marginBottom: 16 }}>
              <div className="form-field">
                <label>退款率涨幅注意阈值 (pp)</label>
                <input
                  type="number"
                  step="0.5"
                  value={ruleDraft.refundDeltaWarnPp}
                  disabled={!isManager}
                  onChange={(e) => setRuleDraft({ ...ruleDraft, refundDeltaWarnPp: Number(e.target.value) })}
                />
              </div>
              <div className="form-field">
                <label>退款率涨幅严重阈值 (pp)</label>
                <input
                  type="number"
                  step="0.5"
                  value={ruleDraft.refundDeltaCriticalPp}
                  disabled={!isManager}
                  onChange={(e) => setRuleDraft({ ...ruleDraft, refundDeltaCriticalPp: Number(e.target.value) })}
                />
              </div>
              <div className="form-field">
                <label>最小样本分母门槛 (单)</label>
                <input
                  type="number"
                  value={ruleDraft.minSampleDenom}
                  disabled={!isManager}
                  onChange={(e) => setRuleDraft({ ...ruleDraft, minSampleDenom: Number(e.target.value) })}
                />
              </div>
              <div className="form-field">
                <label>Mix/Rate 主导占比阈值 (%)</label>
                <input
                  type="number"
                  value={ruleDraft.mixShiftShareThresholdPct}
                  disabled={!isManager}
                  onChange={(e) =>
                    setRuleDraft({ ...ruleDraft, mixShiftShareThresholdPct: Number(e.target.value) })
                  }
                />
              </div>
              <div className="form-field">
                <label>单 SKU 退款集中度注意 (%)</label>
                <input
                  type="number"
                  value={ruleDraft.skuConcentrationWarnPct}
                  disabled={!isManager}
                  onChange={(e) => setRuleDraft({ ...ruleDraft, skuConcentrationWarnPct: Number(e.target.value) })}
                />
              </div>
              <div className="form-field">
                <label>待发货压单注意 / 严重 (h)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="number"
                    style={{ width: '50%' }}
                    value={ruleDraft.pendingShipWarnHours}
                    disabled={!isManager}
                    onChange={(e) => setRuleDraft({ ...ruleDraft, pendingShipWarnHours: Number(e.target.value) })}
                  />
                  <input
                    type="number"
                    style={{ width: '50%' }}
                    value={ruleDraft.pendingShipCriticalHours}
                    disabled={!isManager}
                    onChange={(e) =>
                      setRuleDraft({ ...ruleDraft, pendingShipCriticalHours: Number(e.target.value) })
                    }
                  />
                </div>
              </div>
            </div>
          )}

          {traces.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>规则编号</th>
                    <th>规则名称</th>
                    <th>当前阈值</th>
                    <th>状态</th>
                    <th>命中数</th>
                    <th>备注</th>
                  </tr>
                </thead>
                <tbody>
                  {traces.map((t) => {
                    const meta = TRACE_STATUS_META[t.status];
                    return (
                      <tr key={t.ruleId}>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{t.ruleId}</td>
                        <td style={{ fontWeight: 600 }}>{t.ruleName}</td>
                        <td className="muted">{t.thresholdLabel}</td>
                        <td>
                          <span className={`badge ${meta.badge}`}>{meta.label}</span>
                        </td>
                        <td className="num">{t.hitCount}</td>
                        <td className="muted">{t.note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 步骤 2：Kitagawa 率效应 vs 结构效应分解 */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <AlertTriangle size={16} color="#b45309" /> 步骤 2：Kitagawa 率/结构双因素分解（Mix vs. Rate）
            </h3>
            <div className="muted" style={{ marginTop: 3 }}>
              源自 GitHub Skill `metric-movement-explainer`：数学恒等式 `率效应 + 结构效应 = 总变化(pp)`，精确识别辛普森悖论，防止把结构变化误判为质量崩盘。
            </div>
          </div>
        </div>
        <div className="card-body">
          {decomps.length === 0 ? (
            <div className="muted" style={{ textAlign: 'center', padding: '14px 0' }}>
              暂无可分解的店铺数据。可点击右上角“一键加载 6 平台全功能脱敏数据”体验抖店辛普森悖论对比淘宝真实率升。
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {decomps.map((d) => {
                const meta = DRIVER_META[d.driver];
                const absSum = Math.max(0.01, Math.abs(d.rateEffectPp) + Math.abs(d.mixEffectPp));
                const rateBarPct = Math.round((Math.abs(d.rateEffectPp) / absSum) * 100);
                const mixBarPct = 100 - rateBarPct;
                const isExpanded = expandedShopId === d.shopId;
                return (
                  <div
                    key={d.shopId}
                    style={{
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      padding: '12px 14px',
                      background: d.driver === 'MIX_DRIVEN' ? '#fffbeb' : d.driver === 'RATE_DRIVEN' ? '#fef2f2' : '#f8fafc',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong>{d.shopName}</strong>
                        <span className="badge badge-neutral">{d.platform}</span>
                        <span className={`badge ${meta.badge}`}>{meta.label}</span>
                        {d.dataOrigin === 'DEMO' && <span className="badge badge-neutral">演示</span>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 700, fontSize: 13 }}>
                          {d.prevRatePct.toFixed(2)}% → {d.currRatePct.toFixed(2)}%（
                          {d.totalDeltaPp >= 0 ? '+' : ''}
                          {d.totalDeltaPp.toFixed(2)}pp）
                        </span>
                        <button
                          className="btn btn-sm"
                          onClick={() => setExpandedShopId(isExpanded ? null : d.shopId)}
                        >
                          {isExpanded ? '收起 SKU 拆解' : '查看 SKU 拆解'}
                        </button>
                        <button className="btn btn-sm" onClick={() => onOpenShop(d.shopId)}>
                          证据下钻
                        </button>
                      </div>
                    </div>

                    <p style={{ margin: '6px 0 10px', fontSize: 13, color: '#334155' }}>{d.summary}</p>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12 }}>
                      <span style={{ color: '#b91c1c', fontWeight: 600, minWidth: 130 }}>
                        率效应 {d.rateEffectPp >= 0 ? '+' : ''}
                        {d.rateEffectPp.toFixed(2)}pp
                      </span>
                      <div
                        style={{
                          flex: 1,
                          height: 10,
                          borderRadius: 999,
                          overflow: 'hidden',
                          display: 'flex',
                          background: '#e2e8f0',
                        }}
                      >
                        <div style={{ width: `${rateBarPct}%`, background: '#dc2626' }} title="率效应" />
                        <div style={{ width: `${mixBarPct}%`, background: '#d97706' }} title="结构效应" />
                      </div>
                      <span style={{ color: '#b45309', fontWeight: 600, minWidth: 130, textAlign: 'right' }}>
                        结构效应 {d.mixEffectPp >= 0 ? '+' : ''}
                        {d.mixEffectPp.toFixed(2)}pp
                      </span>
                    </div>

                    {isExpanded && (
                      <div className="table-wrap" style={{ marginTop: 10 }}>
                        <table>
                          <thead>
                            <tr>
                              <th>SKU</th>
                              <th>商品</th>
                              <th>订单占比变化</th>
                              <th>自身退款率变化</th>
                              <th>率效应 (pp)</th>
                              <th>结构效应 (pp)</th>
                              <th>合计贡献 (pp)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {d.segments.map((seg) => (
                              <tr key={seg.sku}>
                                <td style={{ fontFamily: 'monospace' }}>{seg.sku}</td>
                                <td>{seg.productName}</td>
                                <td className="num">
                                  {seg.prevSharePct.toFixed(1)}% → {seg.currSharePct.toFixed(1)}%
                                </td>
                                <td className="num">
                                  {seg.prevRatePct.toFixed(1)}% → {seg.currRatePct.toFixed(1)}%
                                </td>
                                <td className="num" style={{ color: seg.rateEffectPp > 0.5 ? '#b91c1c' : undefined }}>
                                  {seg.rateEffectPp >= 0 ? '+' : ''}
                                  {seg.rateEffectPp.toFixed(2)}
                                </td>
                                <td className="num" style={{ color: seg.mixEffectPp > 0.5 ? '#b45309' : undefined }}>
                                  {seg.mixEffectPp >= 0 ? '+' : ''}
                                  {seg.mixEffectPp.toFixed(2)}
                                </td>
                                <td className="num" style={{ fontWeight: 700 }}>
                                  {seg.totalContributionPp >= 0 ? '+' : ''}
                                  {seg.totalContributionPp.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 步骤 3：GitHub 开源 Skill 与外部本地部署 AI 特殊分析 */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <BrainCircuit size={17} color="#1d4ed8" /> 步骤 3：外部本地部署 AI 特殊分析（挂载 GitHub 开源 Skill）
            </h3>
            <div className="muted" style={{ marginTop: 3 }}>
              仅把脱敏规则结果发送给本机 Ollama / LM Studio / vLLM；明确区分“确定性规则结论”与“AI 推理假设”。
            </div>
          </div>
          <span className="badge badge-info">
            <ShieldCheck size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
            本地推理 · 零 PII
          </span>
        </div>

        <div className="card-body">
          {/* GitHub Skill 卡片 */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>已挂载的 GitHub 开源 Skill（点击勾选启用）</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 10 }}>
              {(overview?.skills ?? []).map((sk) => {
                const checked = aiDraft?.skillIds.includes(sk.id) ?? false;
                return (
                  <div
                    key={sk.id}
                    onClick={() => toggleSkill(sk.id)}
                    style={{
                      border: `1px solid ${checked ? '#2563eb' : '#e2e8f0'}`,
                      background: checked ? '#eff6ff' : '#ffffff',
                      borderRadius: 10,
                      padding: '10px 12px',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <strong style={{ fontSize: 13 }}>
                        <input type="checkbox" checked={checked} readOnly style={{ marginRight: 6 }} />
                        {sk.name}
                      </strong>
                      <span className="badge badge-success">{sk.starsLabel} · {sk.license}</span>
                    </div>
                    <p style={{ margin: '6px 0', fontSize: 12, color: '#334155' }}>{sk.summary}</p>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <code style={{ fontSize: 11, color: '#475569', background: '#f1f5f9', padding: '2px 6px', borderRadius: 4 }}>
                        {sk.loadedFrom === 'DISK_FILE' ? '已读取本地 SKILL.md' : '内置兜底指令'}
                      </code>
                      <a
                        href={sk.repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        style={{ fontSize: 12, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      >
                        GitHub <ExternalLink size={12} />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 本地 AI 连接配置 */}
          {aiDraft && (
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14, marginBottom: 14 }}>
              <div className="form-grid" style={{ marginBottom: 10 }}>
                <div className="form-field">
                  <label>本地 AI 协议</label>
                  <select
                    value={aiDraft.provider}
                    onChange={(e) => {
                      const nextProvider = e.target.value as LocalAiProvider;
                      setAiDraft({
                        ...aiDraft,
                        provider: nextProvider,
                        baseUrl:
                          nextProvider === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1',
                      });
                    }}
                  >
                    <option value="ollama">Ollama 原生 (/api/chat)</option>
                    <option value="openai_compatible">OpenAI 兼容（LM Studio / vLLM）</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>服务地址 Base URL</label>
                  <input
                    type="text"
                    value={aiDraft.baseUrl}
                    onChange={(e) => setAiDraft({ ...aiDraft, baseUrl: e.target.value })}
                    placeholder="http://127.0.0.1:11434"
                  />
                </div>
                <div className="form-field">
                  <label>模型名称</label>
                  <input
                    type="text"
                    value={aiDraft.model}
                    onChange={(e) => setAiDraft({ ...aiDraft, model: e.target.value })}
                    placeholder="qwen2.5:7b"
                  />
                </div>
                <div className="form-field">
                  <label>可选 API Key（本地通常留空）</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={aiDraft.apiKey}
                    onChange={(e) => setAiDraft({ ...aiDraft, apiKey: e.target.value })}
                    placeholder={overview?.localAiConfig.hasApiKey ? `已保存：${overview.localAiConfig.apiKeyMasked}` : '留空即可'}
                  />
                </div>
              </div>

              <div className="form-field" style={{ marginBottom: 10 }}>
                <label>专项分析追问（可选，留空则自动执行全维度异动归因与假设排除）</label>
                <input
                  type="text"
                  value={focusQuestion}
                  onChange={(e) => setFocusQuestion(e.target.value)}
                  placeholder="例如：抖店 B 店表面退款率 +9.5pp 是不是质量事故？淘宝 A 店和待发货压单是否有关联？"
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <label style={{ fontSize: 12, color: '#334155', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={aiDraft.localOnlyGuard}
                    onChange={(e) => setAiDraft({ ...aiDraft, localOnlyGuard: e.target.checked })}
                  />
                  仅允许本机 / 局域网地址（防止汇总数据发往公网）
                </label>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {isManager && (
                    <button className="btn btn-sm" onClick={handleSaveAiConfig} disabled={busy || aiBusy}>
                      <Save size={13} /> 保存配置
                    </button>
                  )}
                  <button className="btn btn-sm" onClick={handleTestAi} disabled={aiBusy}>
                    <Wifi size={13} /> 测试连接
                  </button>
                  <button className="btn btn-sm" onClick={handlePreviewPrompt} disabled={aiBusy}>
                    <Eye size={13} /> 预览脱敏 Prompt
                  </button>
                  <button className="btn btn-sm btn-primary" onClick={handleRunLocalAi} disabled={aiBusy}>
                    <Play size={13} /> {aiBusy ? '分析中…' : '调用本地 AI 专项分析'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {testResult && (
            <div className={`banner ${testResult.ok ? 'banner-success' : 'banner-warn'}`}>
              <div>
                <strong>{testResult.ok ? '连接成功：' : '未连接：'}</strong>
                {testResult.message}
                {testResult.models.length > 0 && (
                  <div style={{ marginTop: 4, fontSize: 12 }}>
                    可用模型：{testResult.models.join('、')}
                  </div>
                )}
              </div>
            </div>
          )}

          {promptPreview && (
            <div style={{ marginBottom: 14, border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, background: '#f8fafc' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: 12 }}>脱敏 Skill Prompt 预览（{promptPreview.piiGuarantee}）</strong>
                <button className="btn btn-sm" onClick={() => setPromptPreview(null)}>收起</button>
              </div>
              <pre style={{ margin: 0, maxHeight: 260, overflow: 'auto', fontSize: 11, whiteSpace: 'pre-wrap', color: '#1e293b' }}>
                {promptPreview.text}
              </pre>
            </div>
          )}

          {/* 最新本地 AI 分析结果 */}
          {latestAiRecord && (
            <div
              style={{
                border: `1px solid ${latestAiRecord.status === 'SUCCEEDED' ? '#bfdbfe' : '#fde68a'}`,
                background: latestAiRecord.status === 'SUCCEEDED' ? '#eff6ff' : '#fffbeb',
                borderRadius: 10,
                padding: '14px 16px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <CheckCircle2 size={16} color={latestAiRecord.status === 'SUCCEEDED' ? '#1d4ed8' : '#b45309'} />
                  <strong style={{ fontSize: 14 }}>{latestAiRecord.headline}</strong>
                  <span className={`badge ${latestAiRecord.status === 'SUCCEEDED' ? 'badge-info' : 'badge-warn'}`}>
                    {latestAiRecord.status === 'SUCCEEDED'
                      ? 'AI 推理结论（供人工复核）'
                      : latestAiRecord.status === 'OFFLINE'
                        ? '本地模型离线'
                        : '调用异常'}
                  </span>
                </div>
                <span className="muted">
                  {latestAiRecord.provider} · {latestAiRecord.model} · {formatBeijingTime(latestAiRecord.createdAtUtc, true)} ·{' '}
                  {latestAiRecord.durationMs} ms
                </span>
              </div>

              {latestAiRecord.dataChecksSummary && (
                <p style={{ margin: '8px 0', fontSize: 13, color: '#334155' }}>
                  <strong>数据质量核对：</strong>
                  {latestAiRecord.dataChecksSummary}
                </p>
              )}

              {latestAiRecord.errorMessage && (
                <p style={{ margin: '6px 0', fontSize: 12, color: '#b45309' }}>
                  连接说明：{latestAiRecord.errorMessage}
                </p>
              )}

              {latestAiRecord.findings.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                  {latestAiRecord.findings.map((f, idx) => (
                    <div
                      key={idx}
                      style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '10px 12px' }}
                    >
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span
                          className={`badge ${
                            f.severity === 'critical' ? 'badge-danger' : f.severity === 'warning' ? 'badge-warn' : 'badge-info'
                          }`}
                        >
                          {f.severity === 'critical' ? '严重' : f.severity === 'warning' ? '注意' : '观察'}
                        </span>
                        <strong>{f.headline}</strong>
                        {f.shopName && <span className="badge badge-neutral">{f.shopName}</span>}
                        <span className="muted">置信度：{f.confidence}</span>
                      </div>
                      <div style={{ fontSize: 12, marginTop: 5, color: '#1e293b' }}>
                        <div><strong>假设分析：</strong>{f.hypothesis}</div>
                        <div><strong>引用证据：</strong>{f.evidenceCited}</div>
                        {f.rejectedHypothesis && (
                          <div style={{ color: '#475569' }}><strong>已排除误判假设：</strong>{f.rejectedHypothesis}</div>
                        )}
                        <div><strong>建议动作：</strong>{f.recommendedAction}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {latestAiRecord.nextActions.length > 0 && (
                <div style={{ marginTop: 10, fontSize: 13 }}>
                  <strong>下一步建议：</strong>
                  <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                    {latestAiRecord.nextActions.map((act, idx) => (
                      <li key={idx}>{act}</li>
                    ))}
                  </ul>
                </div>
              )}

              {latestAiRecord.findings.length === 0 && latestAiRecord.rawResponse && (
                <pre style={{ marginTop: 10, maxHeight: 240, overflow: 'auto', fontSize: 12, background: '#fff', padding: 10, borderRadius: 6, border: '1px solid #e2e8f0', whiteSpace: 'pre-wrap' }}>
                  {latestAiRecord.rawResponse}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
