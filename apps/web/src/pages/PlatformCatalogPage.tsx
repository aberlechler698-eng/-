import React, { useEffect, useState } from 'react';
import { ExternalLink, Globe, AlertTriangle } from 'lucide-react';
import { api } from '../api';
import type { PlatformEntry } from '../types';

interface Props {
  userId: string;
}

const STAGE_LABEL: Record<string, { text: string; cls: string }> = {
  NOT_VERIFIED: { text: '未验证', cls: 'badge-neutral' },
  PASSED: { text: '已通过', cls: 'badge-success' },
  FAILED: { text: '未通过', cls: 'badge-danger' },
  UNSUPPORTED: { text: '平台限制', cls: 'badge-warn' },
};

const PRIORITY_LABEL: Record<string, { text: string; cls: string }> = {
  PRIORITY: { text: '优先核对', cls: 'badge-info' },
  VERIFY_MODE: { text: '先核模式/权限', cls: 'badge-warn' },
  OPTIONAL: { text: '可选扩展', cls: 'badge-neutral' },
  ERP_BACKUP: { text: 'ERP 备用源', cls: 'badge-success' },
};

export const PlatformCatalogPage: React.FC<Props> = ({ userId }) => {
  const [entries, setEntries] = useState<PlatformEntry[]>([]);
  const [totalCandidates, setTotalCandidates] = useState(21);
  const [totalVerified, setTotalVerified] = useState(0);
  const [filter, setFilter] = useState<'ALL' | 'PRIORITY' | 'IN_USE'>('ALL');

  const load = () => {
    api.getPlatforms(userId).then((res) => {
      setEntries(res.entries);
      setTotalCandidates(res.totalCandidatePlatforms);
      setTotalVerified(res.totalLiveVerifiedShops);
    });
  };

  useEffect(() => {
    load();
  }, [userId]);

  const toggleCompanyInUse = async (entry: PlatformEntry) => {
    await api.updatePlatform(userId, entry.id, { companyInUse: !entry.companyInUse });
    load();
  };

  const cycleStage = async (
    entry: PlatformEntry,
    field: keyof PlatformEntry['fiveStage'],
  ) => {
    const order = ['NOT_VERIFIED', 'PASSED', 'FAILED', 'UNSUPPORTED'];
    const cur = entry.fiveStage[field];
    const next = order[(order.indexOf(cur) + 1) % order.length];
    const mapKey: Record<keyof PlatformEntry['fiveStage'], string> = {
      accessible: 'accessible',
      readableOrders: 'readableOrders',
      readableAfterSales: 'readableAfterSales',
      computable168hRate: 'computable168hRate',
      sustainableSync: 'sustainableSync',
    };
    await api.updatePlatform(userId, entry.id, { [mapKey[field]]: next });
    load();
  };

  const shown = entries.filter((e) => {
    if (filter === 'PRIORITY') return e.priority === 'PRIORITY' || e.priority === 'ERP_BACKUP';
    if (filter === 'IN_USE') return e.companyInUse;
    return true;
  });

  return (
    <div>
      <div className="banner banner-warn">
        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>已用公司真实账号验证：{totalVerified} 家店铺（候选渠道 {totalCandidates} 个 + 领星 ERP 备用源）。</strong>
          以下接口均为基于官方文档整理的只读候选清单；未完成对应店铺授权与五级验收前，不计为已具备自动同步能力。点击下方状态徽章可登记公司实际排查与验收进度。
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Globe size={16} color="#1d4ed8" />
            21 个跨境平台与 ERP 接口能力矩阵
          </h3>
          <div className="pill-tabs">
            <button
              className={`pill-tab ${filter === 'ALL' ? 'active' : ''}`}
              onClick={() => setFilter('ALL')}
            >
              全部（{entries.length}）
            </button>
            <button
              className={`pill-tab ${filter === 'PRIORITY' ? 'active' : ''}`}
              onClick={() => setFilter('PRIORITY')}
            >
              优先核对 + ERP
            </button>
            <button
              className={`pill-tab ${filter === 'IN_USE' ? 'active' : ''}`}
              onClick={() => setFilter('IN_USE')}
            >
              已勾选“公司在用”
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>渠道与优先级</th>
                <th>公司在用</th>
                <th>关键只读端点与文档</th>
                <th>核心坑点与口径限制</th>
                <th>逐店五级验收（点击切换）</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const prio = PRIORITY_LABEL[e.priority] ?? { text: e.priority, cls: 'badge-neutral' };
                return (
                  <tr key={e.id}>
                    <td className="num muted">{String(e.orderNo).padStart(2, '0')}</td>
                    <td style={{ minWidth: 160 }}>
                      <div style={{ fontWeight: 700 }}>{e.name}</div>
                      <div style={{ marginTop: 4, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        <span className={`badge ${prio.cls}`}>{prio.text}</span>
                        <span className="badge badge-neutral">
                          真店已验：{e.liveVerifiedShops}
                        </span>
                      </div>
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={e.companyInUse}
                        onChange={() => toggleCompanyInUse(e)}
                        title="勾选标记公司实际在经营该平台"
                      />
                    </td>
                    <td style={{ maxWidth: 300 }}>
                      {e.readOnlyEndpoints.map((ep, i) => (
                        <div key={i} className="num" style={{ fontSize: 12 }}>
                          {ep}
                        </div>
                      ))}
                      <div style={{ marginTop: 5, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {e.docLinks.map((d) => (
                          <a
                            key={d.url}
                            href={d.url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: 12, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                          >
                            {d.label} <ExternalLink size={11} />
                          </a>
                        ))}
                        {e.reusableSdkLinks.map((s) => (
                          <a
                            key={s.url}
                            href={s.url}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontSize: 12, color: '#047857', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                          >
                            [SDK] {s.label} <ExternalLink size={11} />
                          </a>
                        ))}
                      </div>
                    </td>
                    <td style={{ maxWidth: 300 }}>
                      <div className="muted" style={{ marginBottom: 4 }}>{e.authSummary}</div>
                      {e.keyCaveats.map((c, i) => (
                        <div key={i} style={{ fontSize: 12, color: '#78350f', marginBottom: 2 }}>
                          • {c}
                        </div>
                      ))}
                    </td>
                    <td style={{ minWidth: 230 }}>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {(
                          [
                            ['accessible', '1.可访问'],
                            ['readableOrders', '2.可读单'],
                            ['readableAfterSales', '3.可查售后'],
                            ['computable168hRate', '4.可算168h'],
                            ['sustainableSync', '5.可持续同步'],
                          ] as Array<[keyof PlatformEntry['fiveStage'], string]>
                        ).map(([field, label]) => {
                          const st = STAGE_LABEL[e.fiveStage[field]] ?? STAGE_LABEL.NOT_VERIFIED;
                          return (
                            <button
                              key={field}
                              type="button"
                              className={`badge ${st.cls}`}
                              style={{ cursor: 'pointer' }}
                              onClick={() => cycleStage(e, field)}
                              title="点击轮换该项验收状态"
                            >
                              {label}：{st.text}
                            </button>
                          );
                        })}
                      </div>
                    </td>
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
