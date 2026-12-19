import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { ForbiddenError, InspectorService } from '../src/service.js';
import { isLocalOrPrivateUrl } from '../src/services/local-ai-service.js';

function createShowcaseService(): InspectorService {
  const db = openDatabase(':memory:');
  const service = new InspectorService(db);
  service.resetAndSeedShowcaseDemo();
  return service;
}

describe('全功能脱敏展示数据、可配置规则引擎与本地 AI（GitHub Skill）专项分析', () => {
  it('6 平台全功能脱敏展示数据正确覆盖所有核心诊断维度与数据治理场景', () => {
    const service = createShowcaseService();
    const checklist = service.getDailyChecklist('admin');
    expect(checklist.allItems).toHaveLength(6);
    expect(checklist.summary.realBusinessAcceptanceStatus).toBe('DEMO_ONLY_UNVERIFIED');

    const analysis = service.evaluateRulesOnDemand('admin');
    expect(analysis.dataMode).toBe('DEMO_ONLY');
    expect(analysis.summary.shippingStatusAvailable).toBe(true);
    expect(analysis.summary.pendingShipTotal).toBeGreaterThanOrEqual(10);

    // 1. 淘宝 A 店：率升型主导（RATE_DRIVEN）
    const decompA = analysis.mixRateDecompositions?.find((d) => d.shopId === 'shop_a');
    expect(decompA).toBeDefined();
    expect(decompA?.driver).toBe('RATE_DRIVEN');
    expect(Math.abs((decompA!.rateEffectPp + decompA!.mixEffectPp) - decompA!.totalDeltaPp)).toBeLessThan(0.05);

    // 2. 抖店 B 店：辛普森悖论结构变化主导（MIX_DRIVEN）
    const decompB = analysis.mixRateDecompositions?.find((d) => d.shopId === 'shop_b');
    expect(decompB).toBeDefined();
    expect(decompB?.driver).toBe('MIX_DRIVEN');
    expect((decompB?.mixShareOfDeltaPct ?? 0)).toBeGreaterThan(90);
    expect(Math.abs((decompB!.rateEffectPp + decompB!.mixEffectPp) - decompB!.totalDeltaPp)).toBeLessThan(0.05);

    // 3. 京东 C 店缺退款表；拼多多 D 店低样本 + 非法时区 + PII 自动剥离；微信小店 F 店令牌预警
    expect(analysis.insights.some((i) => i.dimension === 'DATA_QUALITY' && i.shopId === 'shop_c')).toBe(true);
    expect(analysis.insights.some((i) => i.dimension === 'DATA_QUALITY' && i.shopId === 'shop_pdd')).toBe(true);
    expect(analysis.insights.some((i) => i.dimension === 'AUTH_HEALTH' && i.shopId === 'shop_wx')).toBe(true);
    expect(checklist.normalOrLowSample.find((x) => x.shop.id === 'shop_pdd')?.snapshot.status).toBe('BELOW_MIN_SAMPLE');

    const pddIssues = service.getShopDrilldown('admin', 'shop_pdd').parseIssues;
    expect(pddIssues.some((p) => p.code === 'PII_STRIPPED')).toBe(true);
    expect(pddIssues.some((p) => p.code === 'UNKNOWN_TIMEZONE')).toBe(true);

    // 4. 规则追踪表完整输出
    expect(analysis.ruleTraces?.some((r) => r.ruleId === 'R-MIX-RATE' && r.status === 'HIT')).toBe(true);
    expect(analysis.ruleTraces?.some((r) => r.ruleId === 'R-PENDING-SHIP' && r.status === 'HIT')).toBe(true);
  });

  it('修改规则阈值后实时重算并联动每日清单、自动诊断，且提高样本门槛不被旧快照误绕过', async () => {
    const service = createShowcaseService();
    await service.triggerAutoCollect('admin', 'MANUAL', { force: true });

    expect(() =>
      service.updateAnalysisRuleConfig('op_a', { refundDeltaWarnPp: 1.5 }),
    ).toThrow(ForbiddenError);

    // 1. 默认 3.0pp / 100 单时：淘宝 A 店与抖店 B 店触发，微信小店 F 店（+1.88pp）不触发
    const before = service.evaluateRulesOnDemand('admin');
    expect(before.insights.some((i) => i.dimension === 'REFUND_168H' && i.shopId === 'shop_wx')).toBe(false);
    expect(service.getDailyChecklist('admin').businessAnomalies.map((x) => x.shop.id).sort()).toEqual([
      'shop_a',
      'shop_b',
    ]);

    // 2. 下调涨幅阈值至 1.5pp 后，微信小店 F 店在多维诊断与每日巡检清单中同步触发
    service.updateAnalysisRuleConfig('admin', { refundDeltaWarnPp: 1.5 });
    const afterLower = service.evaluateRulesOnDemand('admin');
    expect(afterLower.insights.some((i) => i.dimension === 'REFUND_168H' && i.shopId === 'shop_wx')).toBe(true);
    const checklistLower = service.getDailyChecklist('admin');
    expect(checklistLower.ruleConfig.refundDeltaWarnPp).toBe(1.5);
    expect(checklistLower.businessAnomalies.some((x) => x.shop.id === 'shop_wx')).toBe(true);

    // 3. 调高最小样本门槛至 500 单（淘宝 A=300、抖店 B=400 均不足 500）：
    //    多维诊断、每日巡检清单与最新有效自动采集视图均应同步取消异常命中，同时保留 A 店人工跟进记录
    service.updateAnalysisRuleConfig('admin', { minSampleDenom: 500, refundDeltaWarnPp: 3.0 });
    const afterHighMin = service.evaluateRulesOnDemand('admin');
    expect(afterHighMin.insights.filter((i) => i.ruleId === 'R-REFUND-168H')).toHaveLength(0);

    const checklistHighMin = service.getDailyChecklist('admin');
    expect(checklistHighMin.ruleConfig.minSampleDenom).toBe(500);
    expect(checklistHighMin.businessAnomalies).toHaveLength(0);
    expect(checklistHighMin.normalOrLowSample.find((x) => x.shop.id === 'shop_a')?.snapshot.status).toBe(
      'BELOW_MIN_SAMPLE',
    );
    expect(checklistHighMin.normalOrLowSample.find((x) => x.shop.id === 'shop_b')?.snapshot.status).toBe(
      'BELOW_MIN_SAMPLE',
    );
    // A 店已有人工 in_progress 记录必须保留，B 店无人工操作的待核查项自动归档
    const shopAItem = checklistHighMin.allItems.find((x) => x.shop.id === 'shop_a');
    const shopBItem = checklistHighMin.allItems.find((x) => x.shop.id === 'shop_b');
    expect(shopAItem?.openIssues.some((i) => i.status === 'in_progress')).toBe(true);
    expect(shopBItem?.openIssues).toHaveLength(0);

    // 自动采集与诊断页的最新有效记录同步刷新，且不破坏 1 小时冷却状态
    const acStatus = service.getAutoCollectStatus('admin');
    expect(acStatus.canRunNow).toBe(false);
    expect(acStatus.lastEffectiveRun?.analysis?.insights.filter((i) => i.ruleId === 'R-REFUND-168H')).toHaveLength(0);

    // 4. 重置展示数据后自动恢复默认规则阈值（100 / 3.0pp）
    service.resetAndSeedShowcaseDemo();
    const restored = service.getAnalysisRuleConfig();
    expect(restored.minSampleDenom).toBe(100);
    expect(restored.refundDeltaWarnPp).toBe(3.0);
  });

  it('GitHub Skill Prompt 零 PII 校验 + 本地地址安全保护 + Ollama 专项分析闭环', async () => {
    const service = createShowcaseService();

    // 校验已加载真实 GitHub SKILL.md
    const skills = service.listRegisteredSkills();
    expect(skills.some((s) => s.id === 'metric-movement-explainer' && s.loadedFrom === 'DISK_FILE')).toBe(true);
    expect(skills.some((s) => s.id === 'ecommerce-returns-management' && s.loadedFrom === 'DISK_FILE')).toBe(true);

    // Prompt 预览绝不包含模拟买家电话/姓名
    const preview = service.previewLocalAiPrompt('admin', {
      focusQuestion: '抖店是不是质量问题？',
    });
    expect(preview.userPrompt).not.toContain('13800000000');
    expect(preview.userPrompt).not.toContain('模拟买家');
    expect(preview.systemPrompt).toContain('Metric Movement Explainer');

    // 本地地址安全守卫
    expect(isLocalOrPrivateUrl('http://127.0.0.1:11434')).toBe(true);
    expect(isLocalOrPrivateUrl('http://localhost:1234/v1')).toBe(true);
    expect(isLocalOrPrivateUrl('http://192.168.1.50:11434')).toBe(true);
    expect(isLocalOrPrivateUrl('https://api.example-public.com/v1')).toBe(false);

    // 模拟 Ollama 正常返回结构化 JSON
    const mockOllamaFetch: typeof fetch = async (url) => {
      if (String(url).endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }));
      }
      return new Response(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              headline: '⚠️ 演示数据：淘宝 A 店为真实率升异常，抖店 B 店为结构变化（辛普森悖论）。',
              dataChecksSummary: '京东 C 店缺退款表、拼多多 D 店低于样本门槛并存在非法时区，均已隔离。',
              findings: [
                {
                  headline: '抖店 B 店并非质量恶化',
                  severity: 'warning',
                  shopName: '抖店精选店 · B 店',
                  hypothesis: '直播间针织连衣裙占比从 10% 升至 60%，带动总体退款率上升。',
                  evidenceCited: '结构效应占比 > 90%，连衣裙单品退款率稳定在 20%。',
                  rejectedHypothesis: '排除品控批量故障假设。',
                  recommendedAction: '按单品独立追踪退货率并优化尺码指引。',
                  confidence: 'high',
                },
              ],
              nextActions: ['优先冻结复检淘宝 A 店 SKU-X 华东仓批次 B'],
            }),
          },
        }),
      );
    };

    const testConn = await service.testLocalAi('admin', undefined, mockOllamaFetch);
    expect(testConn.ok).toBe(true);
    expect(testConn.models).toEqual(['qwen2.5:7b']);

    const { record } = await service.runLocalAiAnalysis('admin', {
      focusQuestion: '请区分率升与结构变化',
      fetchImpl: mockOllamaFetch,
    });
    expect(record.status).toBe('SUCCEEDED');
    expect(record.findings).toHaveLength(1);
    expect(record.findings[0].rejectedHypothesis).toContain('排除品控');

    // 验证历史落库及单店运营 RBAC 隔离（op_a 不可见 admin 的全局 AI 历史）
    const history = service.listLocalAiAnalyses('admin');
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe(record.id);
    expect(service.listLocalAiAnalyses('op_a')).toHaveLength(0);

    // 验证离线时诚实回退为 OFFLINE 状态（不伪造 AI 结论）
    const offlineFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED 127.0.0.1:11434');
    };
    const offRes = await service.runLocalAiAnalysis('admin', { fetchImpl: offlineFetch });
    expect(offRes.record.status).toBe('OFFLINE');
    expect(offRes.record.findings).toHaveLength(0);

    // op_a 自己发起的本地 AI 分析仅自己与负责人可见
    const opRes = await service.runLocalAiAnalysis('op_a', { fetchImpl: offlineFetch });
    expect(service.listLocalAiAnalyses('op_a').map((x) => x.id)).toEqual([opRes.record.id]);
    expect(service.listLocalAiAnalyses('admin')).toHaveLength(3);
  });

  it('DEMO 待发货压单超时不受演示机系统日期影响，且重复重置展示数据不堆积重复计时行', async () => {
    const pastService = new InspectorService(openDatabase(':memory:'), {
      autoCollect: { nowFn: () => new Date('2025-01-01T00:00:00.000Z') },
    });
    pastService.resetAndSeedShowcaseDemo();
    const pastRun = await pastService.triggerAutoCollect('admin', 'MANUAL', { force: true });

    const futureService = new InspectorService(openDatabase(':memory:'), {
      autoCollect: { nowFn: () => new Date('2028-06-01T00:00:00.000Z') },
    });
    futureService.resetAndSeedShowcaseDemo();
    const futureRun = await futureService.triggerAutoCollect('admin', 'MANUAL', { force: true });

    // 无论系统时间早于 2026-12 或晚至 2028 年，DEMO 压单超期统计保持完全一致，不归零也不飙升至数千小时
    expect(pastRun.run.analysis?.summary.pendingShipTotal).toBeGreaterThanOrEqual(10);
    expect(pastRun.run.analysis?.summary.pendingShipOver24h).toBeGreaterThanOrEqual(10);
    expect(pastRun.run.analysis?.summary.pendingShipOver36h).toBeGreaterThanOrEqual(8);
    expect(pastRun.run.analysis?.summary.pendingShipOver24h).toBe(
      futureRun.run.analysis?.summary.pendingShipOver24h,
    );
    expect(pastRun.run.analysis?.summary.pendingShipOver36h).toBe(
      futureRun.run.analysis?.summary.pendingShipOver36h,
    );

    // 连续两次加载 6 平台展示数据，试用计时保持恰好 2 条（无重复追加）
    futureService.resetAndSeedShowcaseDemo();
    expect(futureService.listTrialTimings('admin')).toHaveLength(2);
  });
});
