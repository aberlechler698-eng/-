import React, { useEffect, useState } from 'react';
import { Clock, Plus, Store } from 'lucide-react';
import { api } from '../api';
import type { Shop, TrialTiming, UserAccount } from '../types';

interface Props {
  userId: string;
  currentUser: UserAccount | null;
  shops: Shop[];
  onShopCreated: () => void;
}

export const ShopsAndAccessPage: React.FC<Props> = ({ userId, currentUser, shops, onShopCreated }) => {
  const [timings, setTimings] = useState<TrialTiming[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  // 新增中国区店铺表单
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState('taobao');
  const [site, setSite] = useState('CN');
  const [reportTimezone, setReportTimezone] = useState('Asia/Shanghai');
  const [defaultCurrency, setDefaultCurrency] = useState('CNY');
  const [ownerName, setOwnerName] = useState('');
  const [operatingMode, setOperatingMode] = useState('SELF_OPERATED');
  const [erpSource, setErpSource] = useState('');

  // 试用计时表单（关卡 ①④）
  const [workDate, setWorkDate] = useState(new Date().toISOString().slice(0, 10));
  const [operatorName, setOperatorName] = useState('');
  const [shopScope, setShopScope] = useState('试点店铺');
  const [mode, setMode] = useState<'BASELINE_REPLAY' | 'SYSTEM_TRIAL'>('BASELINE_REPLAY');
  const [exportMin, setExportMin] = useState('15');
  const [checkMin, setCheckMin] = useState('25');
  const [recordMin, setRecordMin] = useState('5');
  const [baselineMin, setBaselineMin] = useState('');
  const [anomalyVerified, setAnomalyVerified] = useState(true);
  const [timingNote, setTimingNote] = useState('');

  const loadTimings = () => {
    api.listTimings(userId).then((r) => setTimings(r.timings)).catch(() => {});
  };

  useEffect(() => {
    loadTimings();
  }, [userId]);

  const handleAddShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await api.createShop(userId, {
        code,
        name,
        platform,
        site,
        reportTimezone,
        defaultCurrency,
        ownerName,
        operatingMode,
        erpSource: erpSource || null,
      });
      setCode('');
      setName('');
      setOwnerName('');
      setErpSource('');
      setMsg('已新增店铺至应巡检台账（缺表状态下将立即出现在每日清单的“数据问题”区块）。');
      onShopCreated();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddTiming = async (e: React.FormEvent) => {
    e.preventDefault();
    await api.addTiming(userId, {
      workDate,
      operatorName: operatorName || currentUser?.displayName || '运营',
      shopScope,
      mode,
      exportMinutes: Number(exportMin || 0),
      checkMinutes: Number(checkMin || 0),
      recordMinutes: Number(recordMin || 0),
      baselineMinutes: baselineMin ? Number(baselineMin) : null,
      anomalyVerified,
      note: timingNote,
    });
    setTimingNote('');
    loadTimings();
  };

  const baselineAvg = (() => {
    const list = timings.filter((t) => t.mode === 'BASELINE_REPLAY');
    if (list.length === 0) return null;
    return list.reduce((s, x) => s + x.totalMinutes, 0) / list.length;
  })();

  const trialAvg = (() => {
    const list = timings.filter((t) => t.mode === 'SYSTEM_TRIAL');
    if (list.length === 0) return null;
    return list.reduce((s, x) => s + x.totalMinutes, 0) / list.length;
  })();

  const reductionPct =
    baselineAvg && trialAvg ? ((baselineAvg - trialAvg) / baselineAvg) * 100 : null;

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Store size={16} color="#1d4ed8" />
            应巡检店铺台账（已授权 {shops.length} 家）
          </h3>
          <span className="muted">列出所有应巡检店铺，缺表的店也会出现在每日清单中</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>店铺编码 / 名称</th>
                <th>平台与站点</th>
                <th>报表时区（IANA）</th>
                <th>默认币种</th>
                <th>经营模式</th>
                <th>数据来源 / ERP</th>
                <th>负责人</th>
              </tr>
            </thead>
            <tbody>
              {shops.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{s.name}</div>
                    <div className="muted num">{s.code}</div>
                  </td>
                  <td>
                    {s.platform} · {s.site}
                  </td>
                  <td className="num">{s.reportTimezone}</td>
                  <td className="num"><strong>{s.defaultCurrency}</strong></td>
                  <td>{s.operatingMode}</td>
                  <td>
                    {s.dataSourceType}
                    {s.erpSource ? ` / ${s.erpSource}` : ''}
                  </td>
                  <td>{s.ownerName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {currentUser?.role === 'MANAGER' && (
          <div className="card-body" style={{ borderTop: '1px solid #e2e8f0' }}>
            <div style={{ fontWeight: 700, marginBottom: 10 }}>新增应巡检店铺</div>
            <form onSubmit={handleAddShop}>
              <div className="form-grid" style={{ marginBottom: 10 }}>
                <div className="form-field">
                  <label>店铺编码（唯一）</label>
                  <input type="text" required placeholder="如 CN-PDD-01" value={code} onChange={(e) => setCode(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>店铺名称</label>
                  <input type="text" required placeholder="如 拼多多旗舰店" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>中国区平台标识</label>
                  <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
                    <option value="taobao">taobao（淘宝 / 天猫）</option>
                    <option value="doudian">doudian（抖店）</option>
                    <option value="jd">jd（京东 POP / JOS）</option>
                    <option value="pinduoduo">pinduoduo（拼多多）</option>
                    <option value="xiaohongshu">xiaohongshu（小红书）</option>
                    <option value="weixin_store">weixin_store（微信小店）</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>站点</label>
                  <input type="text" required value={site} onChange={(e) => setSite(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>报表时区（IANA）</label>
                  <input type="text" required value={reportTimezone} onChange={(e) => setReportTimezone(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>默认币种</label>
                  <input type="text" required value={defaultCurrency} onChange={(e) => setDefaultCurrency(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>经营模式</label>
                  <select value={operatingMode} onChange={(e) => setOperatingMode(e.target.value)}>
                    <option value="SELF_OPERATED">自运营（SELF_OPERATED）</option>
                    <option value="SEMI_MANAGED">半托管（SEMI_MANAGED）</option>
                    <option value="FULLY_MANAGED">全托管（FULLY_MANAGED）</option>
                    <option value="INDEPENDENT_SITE">独立站（INDEPENDENT_SITE）</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>运营负责人</label>
                  <input type="text" required placeholder="如 赵明" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
                </div>
                <div className="form-field">
                  <label>现用 ERP（可选）</label>
                  <input type="text" placeholder="如 聚石塔 / 旺店通 / 聚水潭 / 千牛后台导出" value={erpSource} onChange={(e) => setErpSource(e.target.value)} />
                </div>
              </div>
              <button className="btn btn-primary" type="submit">
                <Plus size={14} /> 加入巡检台账
              </button>
              {msg && <span className="muted" style={{ marginLeft: 12, color: '#047857' }}>{msg}</span>}
            </form>
          </div>
        )}
      </div>

      {/* 运营回放与 5 日真实试用计时表（关卡 ①④ 直接工具化！） */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Clock size={16} color="#0369a1" />
            关卡 ①④ 支撑：运营异常回放与 5 个工作日试用计时
          </h3>
          <span className="muted">
            记录导表 + 核对 + 登记全流程用时；目标：含导表日均用时较原流程减少 ≥ 30%（讨论用目标，待实测）
          </span>
        </div>
        <div className="card-body">
          <div className="kpi-grid" style={{ marginBottom: 16 }}>
            <div className="kpi-card">
              <div className="kpi-label">原流程回放日均耗时</div>
              <div className="kpi-value num">{baselineAvg !== null ? `${baselineAvg.toFixed(1)} 分钟` : '待回放'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">系统试用日均耗时（含导表）</div>
              <div className="kpi-value num">{trialAvg !== null ? `${trialAvg.toFixed(1)} 分钟` : '待试用'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">实测耗时降幅（目标 ≥ 30%）</div>
              <div
                className="kpi-value num"
                style={{
                  color: reductionPct === null ? undefined : reductionPct >= 30 ? '#047857' : '#b45309',
                }}
              >
                {reductionPct !== null ? `${reductionPct >= 0 ? '-' : '+'}${Math.abs(reductionPct).toFixed(1)}%` : '—'}
              </div>
            </div>
          </div>

          <form onSubmit={handleAddTiming} style={{ marginBottom: 16 }}>
            <div className="form-grid" style={{ marginBottom: 10 }}>
              <div className="form-field">
                <label>日期</label>
                <input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
              </div>
              <div className="form-field">
                <label>记录类型</label>
                <select value={mode} onChange={(e) => setMode(e.target.value as 'BASELINE_REPLAY' | 'SYSTEM_TRIAL')}>
                  <option value="BASELINE_REPLAY">关卡① 原流程回放基线</option>
                  <option value="SYSTEM_TRIAL">关卡④ 系统试用计时</option>
                </select>
              </div>
              <div className="form-field">
                <label>运营姓名</label>
                <input type="text" placeholder="如 张敏" value={operatorName} onChange={(e) => setOperatorName(e.target.value)} />
              </div>
              <div className="form-field">
                <label>导表耗时（分钟）</label>
                <input type="number" step="0.5" min="0" value={exportMin} onChange={(e) => setExportMin(e.target.value)} />
              </div>
              <div className="form-field">
                <label>核对耗时（分钟）</label>
                <input type="number" step="0.5" min="0" value={checkMin} onChange={(e) => setCheckMin(e.target.value)} />
              </div>
              <div className="form-field">
                <label>登记耗时（分钟）</label>
                <input type="number" step="0.5" min="0" value={recordMin} onChange={(e) => setRecordMin(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                style={{ flex: 1, minWidth: 260 }}
                placeholder="备注：从哪张表开始、复核了哪条真实/历史异常、导表卡点在哪..."
                value={timingNote}
                onChange={(e) => setTimingNote(e.target.value)}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={anomalyVerified}
                  onChange={(e) => setAnomalyVerified(e.target.checked)}
                />
                成功复核至少一条真实或历史异常
              </label>
              <button className="btn btn-primary btn-sm" type="submit">
                记录耗时
              </button>
            </div>
          </form>

          {timings.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>类型</th>
                    <th>运营</th>
                    <th>导表 / 核对 / 登记（分）</th>
                    <th>合计</th>
                    <th>异常复核</th>
                    <th>备注</th>
                  </tr>
                </thead>
                <tbody>
                  {timings.map((t) => (
                    <tr key={t.id}>
                      <td className="num">{t.workDate}</td>
                      <td>
                        <span className={`badge ${t.mode === 'BASELINE_REPLAY' ? 'badge-neutral' : 'badge-info'}`}>
                          {t.mode === 'BASELINE_REPLAY' ? '原流程回放' : '系统试用'}
                        </span>
                      </td>
                      <td>{t.operatorName}</td>
                      <td className="num">
                        {t.exportMinutes} / {t.checkMinutes} / {t.recordMinutes}
                      </td>
                      <td className="num"><strong>{t.totalMinutes} 分</strong></td>
                      <td>{t.anomalyVerified ? '是' : '否'}</td>
                      <td>{t.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
