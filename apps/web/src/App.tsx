import React, { useEffect, useState } from 'react';
import {
  Activity,
  BrainCircuit,
  ClipboardList,
  Database,
  FileUp,
  Layers,
  Plug,
  RotateCcw,
  Store,
  UserCheck,
} from 'lucide-react';
import { api } from './api';
import type { AutoCollectStatus, DailyChecklistResponse, Shop, UserAccount } from './types';
import { DailyChecklistPage } from './pages/DailyChecklistPage';
import { ShopDrilldownPage } from './pages/ShopDrilldownPage';
import { ImportWizardPage } from './pages/ImportWizardPage';
import { ShopsAndAccessPage } from './pages/ShopsAndAccessPage';
import { DomesticConnectPage } from './pages/DomesticConnectPage';
import { QianniuSyncPage } from './pages/QianniuSyncPage';
import { AutoCollectPage } from './pages/AutoCollectPage';
import { AnalysisAiPage } from './pages/AnalysisAiPage';

type Tab = 'checklist' | 'autocollect' | 'analysisai' | 'qianniu' | 'domestic' | 'import' | 'shops';

export const App: React.FC = () => {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [userId, setUserId] = useState<string>('admin');
  const [activeTab, setActiveTab] = useState<Tab>('checklist');
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);

  const [checklist, setChecklist] = useState<DailyChecklistResponse | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [autoStatus, setAutoStatus] = useState<AutoCollectStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);

  const loadCore = async (uid: string) => {
    setLoading(true);
    try {
      const [cl, sh] = await Promise.all([api.getChecklist(uid), api.listShops(uid)]);
      setChecklist(cl);
      setShops(sh.shops);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.listUsers().then((r) => setUsers(r.users)).catch(() => {});
  }, []);

  // 每次打开工作台自动触发一次采集与分析（受后端 1 小时冷却保护，未满 1 小时自动跳过）
  useEffect(() => {
    let cancelled = false;
    api
      .triggerAutoCollect('admin', 'APP_OPEN', false)
      .then((res) => {
        if (cancelled) return;
        setAutoStatus(res.status);
        if (!res.skipped) {
          setToast(`已自动完成采集与诊断：${res.run?.summaryMessage ?? ''}`);
          void loadCore(userId);
          setTimeout(() => setToast(null), 5000);
        }
      })
      .catch(() => {
        api
          .getAutoCollectStatus(userId)
          .then((s) => {
            if (!cancelled) setAutoStatus(s);
          })
          .catch(() => {});
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setSelectedShopId(null);
    loadCore(userId);
  }, [userId]);

  const currentUser = users.find((u) => u.id === userId) ?? null;

  const handleResetDemo = async () => {
    try {
      const res = await api.resetDemo(userId);
      setToast(res.message);
      setSelectedShopId(null);
      await loadCore(userId);
      api.getAutoCollectStatus(userId).then((s) => setAutoStatus(s)).catch(() => {});
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleResetShowcase = async () => {
    try {
      const res = await api.resetShowcaseDemo(userId);
      setToast(res.message);
      setSelectedShopId(null);
      await loadCore(userId);
      api.getAutoCollectStatus(userId).then((s) => setAutoStatus(s)).catch(() => {});
      setTimeout(() => setToast(null), 5000);
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-title">国内多店巡检系统</div>
          <div className="brand-sub">中国区 6 平台 · 规则与本地 AI 版</div>
        </div>
        <nav className="nav-list">
          <button
            className={`nav-btn ${activeTab === 'checklist' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('checklist');
              setSelectedShopId(null);
            }}
          >
            <ClipboardList size={16} /> 每日巡检清单
          </button>
          <button
            className={`nav-btn ${activeTab === 'autocollect' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('autocollect');
              setSelectedShopId(null);
            }}
          >
            <Activity size={16} /> 自动采集与诊断
          </button>
          <button
            className={`nav-btn ${activeTab === 'analysisai' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('analysisai');
              setSelectedShopId(null);
            }}
          >
            <BrainCircuit size={16} /> 规则与 AI 分析
          </button>
          <button
            className={`nav-btn ${activeTab === 'qianniu' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('qianniu');
              setSelectedShopId(null);
            }}
          >
            <Layers size={16} /> 千牛同步中心
          </button>
          <button
            className={`nav-btn ${activeTab === 'domestic' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('domestic');
              setSelectedShopId(null);
            }}
          >
            <Plug size={16} /> 中国区平台 OAuth
          </button>
          <button
            className={`nav-btn ${activeTab === 'import' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('import');
              setSelectedShopId(null);
            }}
          >
            <FileUp size={16} /> 报表导入与模板
          </button>
          <button
            className={`nav-btn ${activeTab === 'shops' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('shops');
              setSelectedShopId(null);
            }}
          >
            <Store size={16} /> 店铺台账与计时
          </button>
        </nav>
        <div className="sidebar-footer">
          <div>覆盖区域：中国区 6 大电商平台</div>
          <div>安全边界：AES-256-GCM 凭据加密 · 零买家 PII</div>
          {currentUser?.role === 'MANAGER' && (
            <>
              <button
                className="btn btn-sm"
                style={{ background: '#1d4ed8', color: '#ffffff', borderColor: '#2563eb' }}
                onClick={handleResetShowcase}
              >
                <Database size={13} /> 加载 6 平台展示数据
              </button>
              <button
                className="btn btn-sm"
                style={{ background: '#1e293b', color: '#e2e8f0', borderColor: '#334155' }}
                onClick={handleResetDemo}
              >
                <RotateCcw size={13} /> 重置标准 3 店数据
              </button>
            </>
          )}
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <strong style={{ fontSize: 15 }}>
              {selectedShopId
                ? '证据下钻与人工核查'
                : activeTab === 'checklist'
                  ? '每日巡检清单（中国区 · 北京时间）'
                  : activeTab === 'autocollect'
                    ? '自动采集与多维诊断（启动 / 打开 / 每日 08:00 · 1h 冷却）'
                    : activeTab === 'analysisai'
                      ? '规则引擎配置 · Mix/Rate 分解 · 本地 AI（GitHub Skill）专项分析'
                      : activeTab === 'qianniu'
                    ? '千牛工作台同步中心（淘宝 / 天猫）'
                    : activeTab === 'domestic'
                      ? '中国区 6 大电商平台 OAuth 授权中心'
                      : activeTab === 'import'
                        ? '报表导入（CSV / XLSX · 支持千牛模板）'
                        : '店铺台账与试用计时'}
            </strong>
            {checklist && (
              <span
                className={`badge ${
                  checklist.summary.realBusinessAcceptanceStatus === 'DEMO_ONLY_UNVERIFIED'
                    ? 'badge-warn'
                    : 'badge-info'
                }`}
              >
                {checklist.summary.realBusinessAcceptanceStatus === 'DEMO_ONLY_UNVERIFIED'
                  ? '演示模式 · 真实业务验收未完成'
                  : `已导入 ${checklist.summary.realShopCount} 家真实店`}
              </span>
            )}
          </div>

          <div className="topbar-right">
            <UserCheck size={15} color="#475569" />
            <span className="muted">切换角色（验证权限隔离）：</span>
            <select value={userId} onChange={(e) => setUserId(e.target.value)}>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} — {u.title}
                </option>
              ))}
            </select>
          </div>
        </header>

        <main className="content">
          {toast && (
            <div className="banner banner-success">
              <span>{toast}</span>
            </div>
          )}

          {activeTab === 'checklist' && selectedShopId ? (
            <ShopDrilldownPage
              userId={userId}
              shopId={selectedShopId}
              onBack={() => setSelectedShopId(null)}
              onChanged={() => loadCore(userId)}
            />
          ) : activeTab === 'checklist' ? (
            <DailyChecklistPage
              userId={userId}
              data={checklist}
              loading={loading}
              onSelectShop={(sid) => setSelectedShopId(sid)}
              onRefresh={() => loadCore(userId)}
              onGoImport={() => setActiveTab('import')}
            />
          ) : activeTab === 'autocollect' ? (
            <AutoCollectPage
              userId={userId}
              currentUser={currentUser}
              status={autoStatus}
              onStatusUpdated={(next) => {
                setAutoStatus(next);
                void loadCore(userId);
              }}
              onOpenShop={(sid) => {
                setActiveTab('checklist');
                setSelectedShopId(sid);
              }}
            />
          ) : activeTab === 'analysisai' ? (
            <AnalysisAiPage
              userId={userId}
              currentUser={currentUser}
              onShowcaseLoaded={async () => {
                await loadCore(userId);
                api.getAutoCollectStatus(userId).then((s) => setAutoStatus(s)).catch(() => {});
              }}
              onRulesUpdated={async () => {
                await loadCore(userId);
                api.getAutoCollectStatus(userId).then((s) => setAutoStatus(s)).catch(() => {});
              }}
              onOpenShop={(sid) => {
                setActiveTab('checklist');
                setSelectedShopId(sid);
              }}
            />
          ) : activeTab === 'qianniu' ? (
            <QianniuSyncPage
              userId={userId}
              onGoOAuth={() => {
                setActiveTab('domestic');
                setSelectedShopId(null);
              }}
              onOpenDrilldown={(sid) => {
                setActiveTab('checklist');
                setSelectedShopId(sid);
              }}
              onRefreshCore={() => loadCore(userId)}
            />
          ) : activeTab === 'domestic' ? (
            <DomesticConnectPage
              userId={userId}
              currentUser={currentUser}
              onSyncedShop={(sid) => {
                loadCore(userId);
                setActiveTab('checklist');
                setSelectedShopId(sid);
              }}
              onRefreshCore={() => loadCore(userId)}
            />
          ) : activeTab === 'import' ? (
            <ImportWizardPage
              userId={userId}
              shops={shops}
              onImportSuccess={(sid) => {
                loadCore(userId);
                setActiveTab('checklist');
                setSelectedShopId(sid);
              }}
            />
          ) : (
            <ShopsAndAccessPage
              userId={userId}
              currentUser={currentUser}
              shops={shops}
              onShopCreated={() => loadCore(userId)}
            />
          )}
        </main>
      </div>
    </div>
  );
};
