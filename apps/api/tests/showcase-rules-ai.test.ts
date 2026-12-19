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

  it('修改规则阈值后实时重算生效，且仅负责人可修改', () => {
    const service = createShowcaseService();
    expect(() =>
      service.updateAnalysisRuleConfig('op_a', { refundDeltaWarnPp: 1.5 }),
    ).toThrow(ForbiddenError);

    // 默认 3.0pp 时微信小店 F 店（+1.88pp）不触发
    const before = service.evaluateRulesOnDemand('admin');
    expect(before.insights.some((i) => i.dimension === 'REFUND_168H' && i.shopId === 'shop_wx')).toBe(false);

    // 下调阈值至 1.5pp 后，微信小店 F 店立即触发
    service.updateAnalysisRuleConfig('admin', { refundDeltaWarnPp: 1.5 });
    const after = service.evaluateRulesOnDemand('admin');
    expect(after.insights.some((i) => i.dimension === 'REFUND_168H' && i.shopId === 'shop_wx')).toBe(true);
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

    // 验证历史落库
    const history = service.listLocalAiAnalyses('admin');
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe(record.id);

    // 验证离线时诚实回退为 OFFLINE 状态（不伪造 AI 结论）
    const offlineFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED 127.0.0.1:11434');
    };
    const offRes = await service.runLocalAiAnalysis('admin', { fetchImpl: offlineFetch });
    expect(offRes.record.status).toBe('OFFLINE');
    expect(offRes.record.findings).toHaveLength(0);
  });
});
