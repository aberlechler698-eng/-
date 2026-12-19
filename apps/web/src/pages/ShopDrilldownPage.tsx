import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Info,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api';
import type { IssueRecord, ShopDrilldownResponse } from '../types';
import { formatBeijingTime } from '../utils/time';

interface Props {
  userId: string;
  shopId: string;
  onBack: () => void;
  onChanged: () => void;
}

const STATUS_OPTIONS: Array<{ value: IssueRecord['status']; label: string }> = [
  { value: 'pending', label: '待核查' },
  { value: 'in_progress', label: '处理中' },
  { value: 'resolved', label: '已解决' },
  { value: 'false_positive', label: '误报' },
];

export const ShopDrilldownPage: React.FC<Props> = ({ userId, shopId, onBack, onChanged }) => {
  const [data, setData] = useState<ShopDrilldownResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedSku, setSelectedSku] = useState<string>('ALL');
  const [onlyRefunded, setOnlyRefunded] = useState<boolean>(true);
  const [periodFilter, setPeriodFilter] = useState<'curr' | 'prev' | 'all'>('curr');

  // 人工处理表单
  const [activeIssueId, setActiveIssueId] = useState<string>('');
  const [formStatus, setFormStatus] = useState<IssueRecord['status']>('pending');
  const [formAssignee, setFormAssignee] = useState<string>('');
  const [formNote, setFormNote] = useState<string>('');
  const [formElapsed, setFormElapsed] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const resp = await api.getDrilldown(userId, shopId);
      setData(resp);
      const firstIssue = resp.issues[0];
      if (firstIssue) {
        setActiveIssueId(firstIssue.id);
        setFormStatus(firstIssue.status);
        setFormAssignee(firstIssue.assignee);
        setFormNote(firstIssue.note);
        setFormElapsed(firstIssue.elapsedMinutes !== null ? String(firstIssue.elapsedMinutes) : '');
      } else {
        setActiveIssueId('');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setData(null);
    }
  };

  useEffect(() => {
    load();
  }, [userId, shopId]);

  const handleSaveIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeIssueId) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await api.updateIssue(userId, activeIssueId, {
        status: formStatus,
        assignee: formAssignee,
        note: formNote,
        elapsedMinutes: formElapsed.trim() === '' ? null : Number(formElapsed),
      });
      setSaveMsg('人工核查记录已保存并写入留痕日志（重算与补表均会完整保留）。');
      await load();
      onChanged();
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (error) {
    return (
      <div>
        <button className="btn btn-sm" onClick={onBack} style={{ marginBottom: 14 }}>
          <ArrowLeft size={14} /> 返回每日清单
        </button>
        <div className="banner banner-danger">
          <AlertCircle size={18} />
          <div>{error}</div>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="card"><div className="card-body">正在加载证据下钻数据...</div></div>;
  }

  const { shop, latestSnapshot, snapshotHistory, batches, issues, parseIssues } = data;
  const r = latestSnapshot.result;
  const activeIssue = issues.find((i) => i.id === activeIssueId) ?? issues[0];

  const filteredEvidences = r.evidences.filter((ev) => {
    if (periodFilter !== 'all' && ev.batchPeriod !== periodFilter) return false;
    if (selectedSku !== 'ALL' && ev.sku !== selectedSku) return false;
    if (onlyRefunded && !ev.isRefunded168h && !ev.hasExact168hExclusion) return false;
    return true;
  });

  const handleExportEvidenceCsv = () => {
    const header = ['去标识化子单号', '回溯号', 'SKU', '商品名称', '批次', '金额', '币种', '支付时间(当地)', '是否168h退款', '退款耗时(小时)', '退款原因', '订单表行号', '退款表行号'];
    const escapeCell = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = filteredEvidences.map((ev) => [
      ev.subOrderIdMasked,
      ev.subOrderIdRef,
      ev.sku,
      ev.productName,
      ev.batchPeriod === 'curr' ? '本批' : '上批',
      ev.amount ?? '',
      ev.currency,
      ev.paidAtLocal,
      ev.isRefunded168h ? '是' : ev.hasExact168hExclusion ? '恰好168h排除' : '否',
      ev.hoursToFirstSuccessRefund ?? '',
      ev.refundReasons.join('；'),
      ev.orderRowNo,
      ev.refundRowNos.join('/'),
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((line) => line.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${shop.code}_核查子订单明细.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={onBack}>
            <ArrowLeft size={14} /> 返回每日清单
          </button>
          <h2 style={{ margin: 0, fontSize: 18 }}>{shop.name}</h2>
          <span className={`badge ${r.dataOrigin === 'DEMO' ? 'badge-warn' : 'badge-info'}`}>
            {r.dataOrigin === 'DEMO' ? '演示数据' : '真实导入'}
          </span>
          {latestSnapshot.isRevised && (
            <span className="badge badge-warn">已修订 v{latestSnapshot.revisionNo}</span>
          )}
          <span className="muted">
            平台：{shop.platform} · 站点：{shop.site} · 时区：{shop.reportTimezone} · 币种：{shop.defaultCurrency}
          </span>
        </div>
        <div className="muted">
          规则版本：<code>{r.ruleVersion}</code> · 快照 ID：<code>{latestSnapshot.id}</code>
        </div>
      </div>

      {/* 必显边界提示（对应第 01 节加粗原则） */}
      <div className="banner banner-info">
        <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>核查原则：仅凭退款集中，不能认定商品有质量问题。</strong>
          请优先抽查下方子订单记录，核对是否涉及同一规格、仓库发货批次、插头电压差异或发货前取消原因。
        </div>
      </div>

      {/* 两期汇总与窗口边界 */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">本批（T-14d 至 T-7d）</div>
          <div className="kpi-value num">
            {r.currDenom > 0 ? `${r.currNumer}/${r.currDenom}` : '—'}
          </div>
          <div className="kpi-sub">
            {r.currRate !== null ? `退款率 ${(r.currRate * 100).toFixed(2)}%` : '无法计算'}
          </div>
          <div className="muted" style={{ marginTop: 4 }}>{r.currRangeLocalLabel ?? '—'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">上批（T-21d 至 T-14d）</div>
          <div className="kpi-value num">
            {r.prevDenom > 0 ? `${r.prevNumer}/${r.prevDenom}` : '—'}
          </div>
          <div className="kpi-sub">
            {r.prevRate !== null ? `退款率 ${(r.prevRate * 100).toFixed(2)}%` : '无法计算'}
          </div>
          <div className="muted" style={{ marginTop: 4 }}>{r.prevRangeLocalLabel ?? '—'}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">环比变化（百分点）</div>
          <div
            className="kpi-value num"
            style={{ color: (r.deltaPctPoints ?? 0) >= 3 ? '#b91c1c' : '#0f172a' }}
          >
            {r.deltaPctPoints !== null ? `${r.deltaPctPoints >= 0 ? '+' : ''}${r.deltaPctPoints.toFixed(2)} pp` : '—'}
          </div>
          <div className="kpi-sub">{r.statisticalCheck.note}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">最近 7 天观察期（不纳入比较）</div>
          <div className="kpi-value num">{r.observingOrderCount} 单</div>
          <div className="kpi-sub">尚未全部观察满 168 小时，防止近期退款虚低</div>
          <div className="muted" style={{ marginTop: 4 }}>{r.observingRangeLocalLabel ?? '—'}</div>
        </div>
      </div>

      {/* 多币种独立列示 */}
      {r.currencyBreakdowns.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">多币种独立列示（首版不折汇、不跨币种求和）</h3>
            <span className="muted">金额展示需具备退款流水号与原币种依据</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>币种</th>
                  <th>上批订单数</th>
                  <th>上批订单金额 / 退款金额</th>
                  <th>本批订单数</th>
                  <th>本批 168h 退款子单数</th>
                  <th>本批订单金额 / 退款金额</th>
                </tr>
              </thead>
              <tbody>
                {r.currencyBreakdowns.map((c) => (
                  <tr key={c.currency}>
                    <td><strong>{c.currency}</strong></td>
                    <td className="num">{c.prevOrderCount}</td>
                    <td className="num">
                      {c.hasReliableAmount
                        ? `${c.prevOrderAmount?.toFixed(2)} / ${c.prevRefundAmount?.toFixed(2)} ${c.currency}`
                        : '无可靠金额依据（已隐藏）'}
                    </td>
                    <td className="num">{c.currOrderCount}</td>
                    <td className="num">{c.currRefunded168hCount}</td>
                    <td className="num">
                      {c.hasReliableAmount
                        ? `${c.currOrderAmount?.toFixed(2)} / ${c.currRefundAmount?.toFixed(2)} ${c.currency}`
                        : '无可靠金额依据（已隐藏）'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="split-2">
        {/* 左侧：SKU 归因表 */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">第一层下钻：分店商品（SKU）归因</h3>
            <span className="muted">未经公司商品映射表确认，按本店 SKU 展示；点击筛选下方子订单</span>
          </div>
          {r.skuBreakdowns.length === 0 ? (
            <div className="card-body muted">暂无商品归因数据（可能缺少订单或退款表）。</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>SKU 与商品名称</th>
                    <th>本批 168h 退款 / 已付</th>
                    <th>上批退款 / 已付</th>
                    <th>占全店退款比 / 订单比</th>
                    <th>高频原因</th>
                  </tr>
                </thead>
                <tbody>
                  {r.skuBreakdowns.map((s) => {
                    const active = selectedSku === s.sku;
                    return (
                      <tr
                        key={s.sku}
                        className="clickable"
                        style={active ? { background: '#eff6ff' } : undefined}
                        onClick={() => setSelectedSku(active ? 'ALL' : s.sku)}
                      >
                        <td>
                          <div style={{ fontWeight: 700 }}>{s.sku}</div>
                          <div className="muted">{s.productName}</div>
                        </td>
                        <td className="num">
                          <strong>
                            {s.currRefunded168hCount}/{s.currPaidCount}
                          </strong>{' '}
                          ({s.currRate !== null ? `${(s.currRate * 100).toFixed(1)}%` : '—'})
                        </td>
                        <td className="num">
                          {s.prevRefunded168hCount}/{s.prevPaidCount} (
                          {s.prevRate !== null ? `${(s.prevRate * 100).toFixed(1)}%` : '—'})
                        </td>
                        <td className="num">
                          退款 {(s.shareOfCurrRefunds * 100).toFixed(0)}% / 订单{' '}
                          {(s.shareOfCurrOrders * 100).toFixed(0)}%
                        </td>
                        <td>
                          {s.topReasons.length > 0
                            ? s.topReasons.map((tr) => `${tr.reason}(${tr.count})`).join('、')
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 右侧：人工处理记录与修订留痕 */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <ShieldCheck size={16} color="#1d4ed8" />
              处理记录与交接留痕
            </h3>
            {activeIssue && (
              <span className="badge badge-neutral">触发次数：{activeIssue.triggerCount}</span>
            )}
          </div>
          <div className="card-body">
            {!activeIssue ? (
              <div className="muted">当前店铺暂无待处理异常任务（未触发规则）。</div>
            ) : (
              <>
                {issues.length > 1 && (
                  <div className="form-field" style={{ marginBottom: 12 }}>
                    <label>切换处理单</label>
                    <select
                      value={activeIssue.id}
                      onChange={(e) => {
                        const hit = issues.find((x) => x.id === e.target.value);
                        if (hit) {
                          setActiveIssueId(hit.id);
                          setFormStatus(hit.status);
                          setFormAssignee(hit.assignee);
                          setFormNote(hit.note);
                          setFormElapsed(hit.elapsedMinutes !== null ? String(hit.elapsedMinutes) : '');
                        }
                      }}
                    >
                      {issues.map((i) => (
                        <option key={i.id} value={i.id}>
                          [{i.status}] {i.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <form onSubmit={handleSaveIssue} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="form-grid">
                    <div className="form-field">
                      <label>当前状态</label>
                      <select
                        value={formStatus}
                        onChange={(e) => setFormStatus(e.target.value as IssueRecord['status'])}
                      >
                        {STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="form-field">
                      <label>负责人</label>
                      <input
                        type="text"
                        value={formAssignee}
                        onChange={(e) => setFormAssignee(e.target.value)}
                      />
                    </div>
                    <div className="form-field">
                      <label>本次核查耗时（分钟）</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        placeholder="如 10"
                        value={formElapsed}
                        onChange={(e) => setFormElapsed(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="form-field">
                    <label>核查结论与交接备注（留给下一班同事）</label>
                    <textarea
                      rows={3}
                      placeholder="例如：已核查千牛 SKU-X 12 笔子订单，9 笔来自华东仓批次 B 密封圈渗水，已通知仓配暂停发货并复检。"
                      value={formNote}
                      onChange={(e) => setFormNote(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <button className="btn btn-primary" type="submit" disabled={saving}>
                      <Save size={14} /> {saving ? '保存中...' : '登记处理记录'}
                    </button>
                    {saveMsg && <span className="muted" style={{ color: '#047857' }}>{saveMsg}</span>}
                  </div>
                </form>

                <div style={{ marginTop: 18 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <History size={14} /> 操作与修订留痕（{activeIssue.logs.length}）
                  </div>
                  <div className="timeline">
                    {activeIssue.logs.map((log) => (
                      <div
                        key={log.id}
                        className={`timeline-item ${log.actionType === 'SNAPSHOT_REVISED' ? 'revised' : ''}`}
                      >
                        <div style={{ fontSize: 12, fontWeight: 600 }}>
                          {log.actor} ·{' '}
                          <span className="muted">{formatBeijingTime(log.createdAt, true)}</span>
                        </div>
                        <div style={{ fontSize: 13 }}>{log.message}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 第二层下钻：去标识化子订单明细 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            第二层下钻：去标识化子订单明细（当前筛选 {filteredEvidences.length} 条）
          </h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value as 'curr' | 'prev' | 'all')}>
              <option value="curr">仅看本批（T-14~T-7）</option>
              <option value="prev">仅看上批（T-21~T-14）</option>
              <option value="all">全部两批</option>
            </select>
            <select value={selectedSku} onChange={(e) => setSelectedSku(e.target.value)}>
              <option value="ALL">全部 SKU</option>
              {r.skuBreakdowns.map((s) => (
                <option key={s.sku} value={s.sku}>
                  {s.sku} ({s.currRefunded168hCount}/{s.currPaidCount})
                </option>
              ))}
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={onlyRefunded}
                onChange={(e) => setOnlyRefunded(e.target.checked)}
              />
              仅看 168h 退款及边界样本
            </label>
            <button type="button" className="btn btn-sm" onClick={handleExportEvidenceCsv}>
              <Download size={13} /> 导出核查 CSV
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>去标识化子单号（可回表核对）</th>
                <th>SKU</th>
                <th>批次</th>
                <th>支付时间（站点当地）</th>
                <th>首次成功退款（耗时）</th>
                <th>退款原因与边界标记</th>
                <th>原报表回溯</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvidences.slice(0, 100).map((ev) => (
                <tr key={ev.compositeKey}>
                  <td className="num">
                    <div style={{ fontWeight: 600 }}>{ev.subOrderIdMasked}</div>
                    <div className="muted" title="去除了买家姓名/电话/地址，仅留订单行编号用于后台回溯">
                      回溯号：{ev.subOrderIdRef}
                    </div>
                  </td>
                  <td>
                    <div>{ev.sku}</div>
                    <div className="muted">
                      {ev.amount !== null ? `${ev.amount.toFixed(2)} ${ev.currency}` : ev.currency}
                    </div>
                  </td>
                  <td>
                    <span className="badge badge-neutral">{ev.batchPeriod === 'curr' ? '本批' : '上批'}</span>
                  </td>
                  <td className="num">{ev.paidAtLocal}</td>
                  <td className="num">
                    {ev.isRefunded168h ? (
                      <>
                        <div style={{ color: '#b91c1c', fontWeight: 600 }}>
                          {ev.hoursToFirstSuccessRefund} 小时
                        </div>
                        <div className="muted">{ev.firstSuccessRefundAtLocal}</div>
                      </>
                    ) : ev.hasExact168hExclusion ? (
                      <span className="badge badge-warn">恰好 168h 整（未计入）</span>
                    ) : (
                      <span className="muted">未在 168h 内成功退款</span>
                    )}
                  </td>
                  <td>
                    <div>{ev.refundReasons.join('；') || '—'}</div>
                    {ev.successRefundEventCount > 1 && (
                      <span className="badge badge-info" style={{ marginTop: 4 }}>
                        多次部分退款（{ev.successRefundEventCount} 笔，分子仅计 1 次）
                      </span>
                    )}
                  </td>
                  <td className="num muted">
                    <div>订单表第 {ev.orderRowNo} 行</div>
                    {ev.refundRowNos.length > 0 && (
                      <div>退款表第 {ev.refundRowNos.join(', ')} 行</div>
                    )}
                  </td>
                </tr>
              ))}
              {filteredEvidences.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 20 }}>
                    当前筛选条件下无记录。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 快照修订历史与来源批次 */}
      <div className="split-2">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <History size={15} /> 快照修订历史（保留旧结论）
            </h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>版本</th>
                  <th>本批 / 上批</th>
                  <th>结论</th>
                  <th>计算时间</th>
                </tr>
              </thead>
              <tbody>
                {snapshotHistory.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <span className={`badge ${h.isLatest ? 'badge-info' : 'badge-neutral'}`}>
                        v{h.revisionNo} {h.isLatest ? '当前' : '旧版'}
                      </span>
                    </td>
                    <td className="num">
                      {h.currNumer}/{h.currDenom} 对 {h.prevNumer}/{h.prevDenom}
                    </td>
                    <td>{h.systemHint}</td>
                    <td className="num muted">{formatBeijingTime(h.computedAt, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <FileSpreadsheet size={15} /> 导入批次与待核对异常行
            </h3>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>文件与类型</th>
                  <th>覆盖起止时间（北京时间）</th>
                  <th>有效 / 异常</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.fileName}</div>
                      <div className="muted">
                        {b.dataType === 'orders' ? '订单表' : '退款表'} · {b.dataOrigin} · {b.importedBy}
                      </div>
                    </td>
                    <td className="num muted">
                      {formatBeijingTime(b.coverageStartUtc).slice(0, 10)} ~ {formatBeijingTime(b.coverageEndUtc).slice(0, 10)}
                    </td>
                    <td className="num">
                      {b.validRowCount} /{' '}
                      <span style={{ color: b.issueRowCount > 0 ? '#b91c1c' : undefined }}>
                        {b.issueRowCount}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parseIssues.length > 0 && (
            <div className="card-body" style={{ borderTop: '1px solid #e2e8f0' }}>
              <div style={{ fontWeight: 700, marginBottom: 6, color: '#b91c1c' }}>
                待核对异常行（{parseIssues.length}）
              </div>
              {parseIssues.map((pi) => (
                <div key={pi.id} style={{ fontSize: 12, marginBottom: 6 }}>
                  <span className={`badge ${pi.severity === 'error' ? 'badge-danger' : 'badge-warn'}`}>
                    {pi.code}
                  </span>{' '}
                  第 {pi.sourceRowNo} 行：{pi.message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
