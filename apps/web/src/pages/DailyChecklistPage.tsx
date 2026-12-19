import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  ShieldAlert,
  Clock,
  RefreshCw,
} from 'lucide-react';
import type { ChecklistItem, DailyChecklistResponse } from '../types';
import { api } from '../api';
import { formatBeijingTime } from '../utils/time';

interface Props {
  userId: string;
  data: DailyChecklistResponse | null;
  loading: boolean;
  onSelectShop: (shopId: string) => void;
  onRefresh: () => void;
  onGoImport: () => void;
}

const ISSUE_STATUS_LABEL: Record<string, string> = {
  pending: '待核查',
  in_progress: '处理中',
  resolved: '已解决',
  false_positive: '误报',
};

function formatTime(iso: string | null): string {
  return formatBeijingTime(iso);
}

export const DailyChecklistPage: React.FC<Props> = ({
  userId,
  data,
  loading,
  onSelectShop,
  onRefresh,
  onGoImport,
}) => {
  const [rbacProbeMsg, setRbacProbeMsg] = useState<string | null>(null);

  if (loading && !data) {
    return <div className="card"><div className="card-body">正在加载每日巡检清单...</div></div>;
  }
  if (!data) {
    return <div className="card"><div className="card-body">暂无巡检数据。</div></div>;
  }

  const { summary, businessAnomalies, dataProblems, normalOrLowSample } = data;

  const probeUnauthorizedShopB = async () => {
    setRbacProbeMsg(null);
    try {
      await api.getDrilldown(userId, 'shop_b');
      setRbacProbeMsg('当前账号已获得 B 店授权，访问成功。');
    } catch (err) {
      setRbacProbeMsg(`后端权限校验生效：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const renderShopRow = (item: ChecklistItem) => {
    const snap = item.snapshot;
    const activeIssue = item.openIssues[0];
    return (
      <tr key={item.shop.id} className="clickable" onClick={() => onSelectShop(item.shop.id)}>
        <td>
          <div style={{ fontWeight: 600 }}>{item.shop.name}</div>
          <div className="muted">
            {item.shop.platform} · {item.shop.site} · {item.shop.defaultCurrency} · 负责人：{item.shop.ownerName}
          </div>
          <div style={{ marginTop: 4, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            <span className={`badge ${snap.dataOrigin === 'DEMO' ? 'badge-warn' : 'badge-info'}`}>
              {snap.dataOrigin === 'DEMO' ? '演示数据' : '真实导入'}
            </span>
            {snap.isRevised && <span className="badge badge-warn">已修订 v{snap.revisionNo}</span>}
          </div>
        </td>
        <td className="num">
          {snap.status === 'DATA_ISSUE' ? (
            <span className="badge badge-danger">无法比较</span>
          ) : (
            <div>
              <div style={{ fontWeight: 700 }}>
                {snap.currNumer}/{snap.currDenom} 对 {snap.prevNumer}/{snap.prevDenom}
              </div>
              <div className="muted">
                本批 {((snap.currNumer / Math.max(1, snap.currDenom)) * 100).toFixed(2)}% vs 上批{' '}
                {((snap.prevNumer / Math.max(1, snap.prevDenom)) * 100).toFixed(2)}%
              </div>
              {snap.observingOrderCount > 0 && (
                <div className="muted">观察期 {snap.observingOrderCount} 单未纳入</div>
              )}
            </div>
          )}
        </td>
        <td>
          <div>{snap.systemHint}</div>
          {snap.status !== 'DATA_ISSUE' && snap.statisticalCheck.note && (
            <div className="muted" style={{ marginTop: 3 }}>
              统计参考：{snap.statisticalCheck.note}
            </div>
          )}
          {item.unresolvedParseIssues.length > 0 && (
            <div className="muted" style={{ color: '#b91c1c', marginTop: 3 }}>
              待核对异常行：{item.unresolvedParseIssues.length} 条
            </div>
          )}
        </td>
        <td>
          <div>{snap.nextAction}</div>
          {activeIssue && (
            <div style={{ marginTop: 5, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="badge badge-neutral">{ISSUE_STATUS_LABEL[activeIssue.status] ?? activeIssue.status}</span>
              <span className="muted">负责人：{activeIssue.assignee}</span>
              {activeIssue.note && <span className="muted">· {activeIssue.note.slice(0, 26)}</span>}
            </div>
          )}
        </td>
        <td style={{ whiteSpace: 'nowrap' }}>
          <button
            className="btn btn-sm btn-primary"
            onClick={(e) => {
              e.stopPropagation();
              onSelectShop(item.shop.id);
            }}
          >
            证据下钻 <ExternalLink size={13} />
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div>
      {summary.realBusinessAcceptanceStatus === 'DEMO_ONLY_UNVERIFIED' ? (
        <div className="banner banner-warn">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>当前仅包含中国区演示数据（真实店铺验收未完成）。</strong>
            {summary.totalAuthorizedShops >= 6
              ? `当前为 6 大国内平台全功能脱敏场景（已授权 ${summary.totalAuthorizedShops} 家店：经营异常 ${summary.businessAnomalyCount} 家、数据问题 ${summary.dataProblemCount} 家，涵盖率升异常、辛普森悖论、缺表、低样本与临期令牌）。`
              : `当前为标准演示场景（已授权 ${summary.totalAuthorizedShops} 家店：可比较 ${summary.comparableShopCount} 家、经营异常 ${summary.businessAnomalyCount} 家、数据问题 ${summary.dataProblemCount} 家）。`}
            可通过「中国区平台 OAuth」完成真店授权同步，或在「报表导入」上传真实脱敏报表对账。
          </div>
        </div>
      ) : (
        <div className="banner banner-info">
          <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            已包含 {summary.realShopCount} 家真实导入数据店铺（另有 {summary.demoShopCount} 家演示店铺）。请逐店完成分子/分母人工对账后方可视为业务验收通过。
          </div>
        </div>
      )}

      {userId === 'op_a' && (
        <div className="banner banner-info" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <ShieldAlert size={17} />
            <span>
              当前为 <strong>淘宝 A 店运营（张敏）</strong> 视角，清单已自动隔离，仅可见已授权的淘宝 A 店。
            </span>
          </div>
          <button className="btn btn-sm" onClick={probeUnauthorizedShopB}>
            测试越权打开抖店 B 店明细
          </button>
        </div>
      )}
      {rbacProbeMsg && (
        <div className="banner banner-danger">
          <ShieldAlert size={17} />
          <span>{rbacProbeMsg}</span>
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">最新共同覆盖截止时间 T</div>
          <div className="kpi-value" style={{ fontSize: 15 }}>
            {formatTime(summary.latestCutoffUtc)}
          </div>
          <div className="kpi-sub">最近 7 天观察期不纳入比较</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">上次成功导入时间</div>
          <div className="kpi-value" style={{ fontSize: 15 }}>
            {formatTime(summary.lastImportAt)}
          </div>
          <div className="kpi-sub">导入时间不替代数据覆盖时间</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">可比较店数 / 应巡检店数</div>
          <div className="kpi-value">
            {summary.comparableShopCount} / {summary.totalAuthorizedShops}
          </div>
          <div className="kpi-sub">缺表店铺同样保留在清单中</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">待处理问题（经营异常 + 数据问题）</div>
          <div className="kpi-value" style={{ color: summary.openIssueCount > 0 ? '#b91c1c' : '#047857' }}>
            {summary.openIssueCount}
          </div>
          <div className="kpi-sub">
            经营异常 {summary.businessAnomalyCount} 家 · 数据问题 {summary.dataProblemCount} 家
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 10, flexWrap: 'wrap' }}>
        <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Clock size={14} />
          当前规则：<strong>支付后 168 小时内成功退款子订单占比（refund_168h_v1）</strong> · 生效门槛：两批分母各 ≥{' '}
          <strong>{data.ruleConfig?.minSampleDenom ?? 100}</strong> 且涨幅 ≥{' '}
          <strong>{data.ruleConfig?.refundDeltaWarnPp ?? 3}</strong> 个百分点
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm" onClick={onRefresh}>
            <RefreshCw size={13} /> 刷新清单
          </button>
          <button className="btn btn-sm btn-primary" onClick={onGoImport}>
            导入 / 补传报表
          </button>
        </div>
      </div>

      {/* 区块 1：经营异常 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <AlertTriangle size={16} color="#b91c1c" />
            经营异常（{businessAnomalies.length}）
          </h3>
          <span className="muted">点击任意店铺下钻至 SKU 与去标识化子订单</span>
        </div>
        {businessAnomalies.length === 0 ? (
          <div className="card-body muted">当前授权范围内暂无触发规则的经营异常店铺。</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>店铺与站点</th>
                  <th>本批与上批</th>
                  <th>系统提示</th>
                  <th>运营下一步与处置状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>{businessAnomalies.map(renderShopRow)}</tbody>
            </table>
          </div>
        )}
      </div>

      {/* 区块 2：数据问题（与经营异常明确分开！） */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Database size={16} color="#b45309" />
            数据问题（{dataProblems.length}）
          </h3>
          <span className="muted">缺表、覆盖不足、非法时区或无法归属退款单列，绝不误计为零退款</span>
        </div>
        {dataProblems.length === 0 ? (
          <div className="card-body muted">当前授权范围内无缺表或阻断性数据问题。</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>店铺与站点</th>
                  <th>数据状态</th>
                  <th>问题原因</th>
                  <th>建议动作</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>{dataProblems.map(renderShopRow)}</tbody>
            </table>
          </div>
        )}
      </div>

      {/* 区块 3：正常与低于样本门槛店铺 */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <CheckCircle2 size={16} color="#047857" />
            未触发规则 / 低于样本门槛（{normalOrLowSample.length}）
          </h3>
          <span className="muted">沿用日常抽查</span>
        </div>
        {normalOrLowSample.length === 0 ? (
          <div className="card-body muted">暂无店铺。</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>店铺与站点</th>
                  <th>本批与上批</th>
                  <th>系统提示</th>
                  <th>运营下一步</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>{normalOrLowSample.map(renderShopRow)}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
