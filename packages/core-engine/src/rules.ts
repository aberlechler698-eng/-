import { EvaluateShopInput, evaluateShopRefund168h } from './refund168h.js';
import { DEFAULT_RULE_CONFIG, ShopInspectionResult } from './types.js';

/**
 * 可插拔巡检规则统一契约：
 * 首版仅启用「支付后 168 小时内成功退款子订单占比」；
 * 后续若运营回放确认需要履约延迟、断货、签收后退货或店铺日报降级规则，
 * 只需实现本接口并注册到 RuleRegistry，无需改造上层调度与核查流。
 */
export interface InspectionRule {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  evaluate(input: EvaluateShopInput): ShopInspectionResult;
}

export const refund168hRule: InspectionRule = {
  id: DEFAULT_RULE_CONFIG.ruleVersion,
  name: '支付后 168 小时内成功退款子订单占比',
  description: '以订单与退款共同完整覆盖截止时刻 T 倒推，对比 T-21~T-14 与 T-14~T-7 两批已支付子订单的早期成功退款率。',
  evaluate(input: EvaluateShopInput): ShopInspectionResult {
    return evaluateShopRefund168h(input);
  },
};

export class RuleRegistry {
  private readonly rules = new Map<string, InspectionRule>();

  register(rule: InspectionRule): void {
    this.rules.set(rule.id, rule);
  }

  get(ruleId: string): InspectionRule | undefined {
    return this.rules.get(ruleId);
  }

  list(): Array<Pick<InspectionRule, 'id' | 'name' | 'description'>> {
    return Array.from(this.rules.values()).map(({ id, name, description }) => ({
      id,
      name,
      description,
    }));
  }

  evaluate(ruleId: string, input: EvaluateShopInput): ShopInspectionResult {
    const rule = this.rules.get(ruleId);
    if (!rule) {
      throw new Error(`未注册的巡检规则：${ruleId}`);
    }
    return rule.evaluate(input);
  }
}

export function createDefaultRuleRegistry(): RuleRegistry {
  const registry = new RuleRegistry();
  registry.register(refund168hRule);
  return registry;
}
