# 多店巡检系统 · 全量数据采集、规则化与大语言模型分析报告

- **采集时间（北京时间）**：2026-12-19 13:29:25
- **数据来源**：6 平台全功能脱敏仿真数据集（showcase-seed.ts，内存隔离运行）
- **数据模式**：`DEMO_ONLY`（脱敏仿真数据，真实业务验收尚未完成）
- **隐私边界**：仅汇总脱敏聚合指标、SKU 统计与治理记录，不含任何买家个人信息或明文密钥。

## 一、采集数据总表与 SKU 明细

<!-- INSPECTOR_AUTO_REPORT:SEC01_START -->
### 自动采集数据总览（脱敏汇总 · DEMO 仿真数据，非真实业务验收）

> 采集脚本：`mvp-app/scripts/collect-and-report.ts`　|　来源：6 平台全功能脱敏仿真数据集（showcase-seed.ts，内存隔离运行）　|　采集时间（北京时间）：2026-12-19 13:29:25　|　**隐私声明**：不含任何买家姓名、手机号、地址或未脱敏原始单号。

| 汇总指标 | 数值 | 说明 |
| --- | --- | --- |
| 纳入巡检店铺数 | 6 家 | 覆盖国内多平台（按店独立计算，跨店同号不覆盖） |
| 已采集有效订单行 | 2156 行 | 含上批、本批及观察期订单 |
| 已采集有效退款事件 | 87 条 | 同一子订单多次部分退款按 1 笔子订单去重 |
| 分币种已支付金额（不跨币种相加） | CNY 2156 单 / ¥284,724 | 金额仅作参考，核心口径以子订单笔数为准 |
| 待发货压单总数 | 11 笔（超 24h 11 笔 / 超 36h 9 笔） | 自动识别 `WAIT_SELLER_SEND_GOODS` 等状态 |
| 规则诊断汇总 | 严重 5 · 注意 4 · 观察 2 | 自动派生待办 10 条 |
| 解析异常与拦截记录 | 3 条 | 含非法时区拦截与 PII 敏感列自动剥离 |

#### 全店铺 168 小时退款率对比表

| 店铺与平台 | 负责人 | 来源 | 巡检状态 | 上批退款率 | 本批退款率 | 变动 (pp) | z 值 / 95%显著 | 观察期单量 | 头部 SKU（本批退款/订单，占比） | 高频原因 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 抖店精选店 · B 店（`doudian`） | 李浩 | DEMO | 异常触发 | 6/200（3.00%） | 25/200（12.50%） | +9.50pp | 3.61（显著） | 0 | `SKU-DY-DRESS`（24/120，96%） | 尺码偏小/试穿退回 |
| 京东POP店 · C 店（`jd`） | 王琳 | DEMO | 数据问题 | — | 缺表 | — | — | 0 | — | — |
| 拼多多专营店 · D 店（`pinduoduo`） | 赵磊 | DEMO | 低于样本门槛 | 1/48（2.08%） | 6/52（11.54%） | +9.46pp | 1.93（不显著） | 0 | `SKU-PDD-MOP`（6/52，100%） | 包装破损 |
| 淘宝旗舰店 · A 店（`taobao`） | 张敏 | DEMO | 异常触发 | 6/300（2.00%） | 21/300（7.00%） | +5.00pp | 2.98（显著） | 16 | `SKU-X`（15/60，71.4%） | 密封圈渗水（华东仓批次B） |
| 微信小店 · F 店（`weixin_store`） | 孙凯 | DEMO | 正常 | 4/160（2.50%） | 7/160（4.38%） | +1.87pp | 0.92（不显著） | 0 | `SKU-WX-TEA`（7/160，100%） | 物流延误取消 |
| 小红书集合店 · E 店（`xiaohongshu`） | 周妍 | DEMO | 正常 | 4/200（2.00%） | 4/210（1.90%） | -0.10pp | -0.07（不显著） | 0 | `SKU-XHS-CANDLE`（4/210，100%） | 礼盒赠送重复 |

#### 头部 SKU 退款与变动明细（按本批 168h 退款笔数倒序）

| 店铺 | SKU | 商品名称 | 上批（退/单，率） | 本批（退/单，率） | 变动 (pp) | 占本店退款比 | 高频退款原因 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 抖店精选店 · B 店 | `SKU-DY-DRESS` | 直播爆款针织连衣裙（高退货类目） | 4/20（20.00%） | 24/120（20.00%） | +0.00pp | 96% | 尺码偏小/试穿退回 |
| 淘宝旗舰店 · A 店 | `SKU-X` | 便携意式咖啡机 X（国标220V） | 2/60（3.33%） | 15/60（25.00%） | +21.67pp | 71.4% | 密封圈渗水（华东仓批次B） |
| 微信小店 · F 店 | `SKU-WX-TEA` | 手冲白茶试饮组合 | 4/160（2.50%） | 7/160（4.37%） | +1.87pp | 100% | 物流延误取消 |
| 拼多多专营店 · D 店 | `SKU-PDD-MOP` | 平板拖把替换装 | 1/48（2.08%） | 6/52（11.54%） | +9.46pp | 100% | 包装破损 |
| 小红书集合店 · E 店 | `SKU-XHS-CANDLE` | 木质香薰蜡烛礼盒 | 4/200（2.00%） | 4/210（1.90%） | -0.10pp | 100% | 礼盒赠送重复 |
| 淘宝旗舰店 · A 店 | `SKU-Z` | 硅胶隔热垫 Z | 2/120（1.67%） | 3/120（2.50%） | +0.83pp | 14.3% | 7天无理由/尺码不合适 |
| 淘宝旗舰店 · A 店 | `SKU-Y` | 不锈钢滤杯套装 Y | 2/120（1.67%） | 3/120（2.50%） | +0.83pp | 14.3% | 7天无理由/尺码不合适 |
| 抖店精选店 · B 店 | `SKU-DY-MUG` | 日用陶瓷保温杯（标品） | 2/180（1.11%） | 1/80（1.25%） | +0.14pp | 4% | 拍多退回 |

<!-- INSPECTOR_AUTO_REPORT:SEC01_END -->

## 二、确定性规则审计与 Kitagawa 率/结构分解

<!-- INSPECTOR_AUTO_REPORT:SEC04_START -->
### 确定性规则引擎审计与 Kitagawa 率/结构分解

> 当前生效阈值：最小样本 `≥ 100` 单 · 涨幅注意 `≥ 3pp` / 严重 `≥ 5pp` · 单 SKU 集中度 `≥ 40%` · Mix/Rate 主导占比 `≥ 55%` · 待发货超时 `24h / 36h` · OAuth 到期预警 `24h`。

#### 规则执行审计表

| 规则编号 | 规则名称 | 当前阈值 | 执行状态 | 命中数 | 审计备注 |
| --- | --- | --- | --- | --- | --- |
| `R-REFUND-168H` | 168h 早期退款率异常升高 | 分母≥100，涨幅≥3pp（严重≥5pp） | 已命中 | 2 | 覆盖 6 家店铺 |
| `R-MIX-RATE` | Kitagawa 结构/率双因素分解 | 主导占比≥55% | 已命中 | 2 | 已完成 5 家店铺分解 |
| `R-SKU-CONC` | 单 SKU 退款集中度预警 | ≥3单且占比≥40% | 已命中 | 2 | 防止头部爆款异常被整店均值稀释 |
| `R-PENDING-SHIP` | 待发货压单超时预警 | 超24h注意 / 超36h严重 | 已命中 | 1 | 待发货 11 笔 |
| `R-DATA-QUAL` | 数据完整性与解析异常闸门 | 零缺表 & 零错误解析行 | 已命中 | 2 | 缺失报表绝不误计为零退款率 |
| `R-AUTH-HEALTH` | OAuth 令牌健康度巡检 | 提前 24h 预警 | 已命中 | 1 | 防止次日早 8 点定时采集失效 |
| `R-SHOP-SHARE` | 跨店退款集中度分布 | 占比≥60%且≥5条 | 未命中（正常） | 0 | 总退款事件 87 条 |

#### Kitagawa 率效应 vs. 结构效应分解表（源自 `metric-movement-explainer` Skill）

数学恒等式：`率效应 (Rate Effect) + 结构效应 (Mix Effect) = 总变动 (Δpp)`，用于识别辛普森悖论，防止把商品/推流结构变化误判为单品质量恶化。

| 店铺 | 上批率 → 本批率 | 总变动 (pp) | 率效应 (pp) | 结构效应 (pp) | 率占比 | 结构占比 | 主导判定 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 抖店精选店 · B 店 | 3.00% → 12.50% | +9.50pp | +0.09pp | +9.41pp | 1% | 99% | 结构主导（辛普森悖论） |
| 拼多多专营店 · D 店 | 2.08% → 11.54% | +9.46pp | +9.46pp | +0.00pp | — | — | 样本不足 |
| 淘宝旗舰店 · A 店 | 2.00% → 7.00% | +5.00pp | +5.00pp | +0.00pp | 100% | 0% | 率升主导（真实波动） |
| 微信小店 · F 店 | 2.50% → 4.38% | +1.88pp | +1.87pp | +0.00pp | 100% | 0% | 率升主导（真实波动） |
| 小红书集合店 · E 店 | 2.00% → 1.90% | -0.10pp | -0.10pp | +0.00pp | — | — | 基本稳定 |

**典型对比说明（SKU 级分解明细）：**

| 店铺 | SKU | 订单占比（上批 → 本批） | 自身退款率（上批 → 本批） | 率效应 (pp) | 结构效应 (pp) | 合计贡献 (pp) |
| --- | --- | --- | --- | --- | --- | --- |
| 抖店精选店 · B 店 | `SKU-DY-DRESS` | 10.0% → 60.0% | 20.0% → 20.0% | +0.00pp | +10.00pp | +10.00pp |
| 抖店精选店 · B 店 | `SKU-DY-MUG` | 90.0% → 40.0% | 1.1% → 1.3% | +0.09pp | -0.59pp | -0.50pp |
| 淘宝旗舰店 · A 店 | `SKU-X` | 20.0% → 20.0% | 3.3% → 25.0% | +4.33pp | +0.00pp | +4.33pp |
| 淘宝旗舰店 · A 店 | `SKU-Z` | 40.0% → 40.0% | 1.7% → 2.5% | +0.33pp | +0.00pp | +0.33pp |
| 淘宝旗舰店 · A 店 | `SKU-Y` | 40.0% → 40.0% | 1.7% → 2.5% | +0.33pp | +0.00pp | +0.33pp |
| 微信小店 · F 店 | `SKU-WX-TEA` | 100.0% → 100.0% | 2.5% → 4.4% | +1.87pp | +0.00pp | +1.87pp |

#### 规则引擎命中结论与自动派生待办清单

| 级别 | 维度 / 规则 | 店铺 | 结论标题 | 关键指标 | 建议动作 |
| --- | --- | --- | --- | --- | --- |
| 严重 | `R-SKU-CONC` | 抖店精选店 · B 店 | 抖店精选店 · B 店 单品 SKU-DY-DRESS 贡献了 96% 的 168h 退款 | 退款占比 96% | 立即复查 SKU-DY-DRESS 问题库存批次，核对商品详情描述、尺码表与实物差异 |
| 严重 | `R-REFUND-168H` | 淘宝旗舰店 · A 店 | 淘宝旗舰店 · A 店 168h 退款率升高（+5pp） | 7% (+5pp) | 优先排查 淘宝旗舰店 · A 店 的 SKU-X 近 7 天发货批次、质检与售后原因 |
| 严重 | `R-MIX-RATE` | 淘宝旗舰店 · A 店 | 淘宝旗舰店 · A 店 确认率升主导：单品自身退款率贡献 100% | 率效应占比 100% | 锁定率效应最高的 SKU-X，抽检对应仓库批次与品控 |
| 严重 | `R-SKU-CONC` | 淘宝旗舰店 · A 店 | 淘宝旗舰店 · A 店 单品 SKU-X 贡献了 71% 的 168h 退款 | 退款占比 71% | 立即复查 SKU-X 问题库存批次，核对商品详情描述、尺码表与实物差异 |
| 严重 | `R-PENDING-SHIP` | 淘宝旗舰店 · A 店 | 检测到 11 笔待发货订单（超 24h 11 笔） | 压单 11 | 按付款时间倒序优先催办超 24h 订单，避免超时赔付与体验分下滑 |
| 注意 | `R-REFUND-168H` | 抖店精选店 · B 店 | 抖店精选店 · B 店 168h 退款率升高（+9.5pp） | 12.5% (+9.5pp) | 先复核 抖店精选店 · B 店 推流与商品结构变化，勿盲目按质量故障下架 SKU |
| 注意 | `R-MIX-RATE` | 抖店精选店 · B 店 | 抖店精选店 · B 店 疑似辛普森悖论：结构变化贡献 99% | 结构占比 99% | 核对直播/投放结构变化，按单品独立监控退款率并评估退货成本 |
| 注意 | `R-DATA-QUAL` | 京东POP店 · C 店 | 京东POP店 · C 店 存在数据缺口，影响巡检结论 | 缺关键报表 | 前往「报表导入」或 OAuth 同步中心补齐 京东POP店 · C 店 缺失的订单/退款表并核对异常行 |
| 注意 | `R-DATA-QUAL` | 拼多多专营店 · D 店 | 拼多多专营店 · D 店 存在数据缺口，影响巡检结论 | 2 条异常行 | 前往「报表导入」或 OAuth 同步中心补齐 拼多多专营店 · D 店 缺失的订单/退款表并核对异常行 |
| 观察 | `R-AUTH-HEALTH` | 微信小店 · F 店 | 微信小店 · F 店 授权令牌将在 10 小时内到期 | 剩 10h | 在「中国区平台 OAuth」提前执行一次令牌刷新 |
| 观察 | `R-VOL-GAP` | 拼多多专营店 · D 店 | 店铺单量差距明显：淘宝旗舰店 · A 店 为 拼多多专营店 · D 店 的 6.2 倍 | 616 vs 100 | 对比两店同款 SKU 转化率与客单价，评估是否需要补充活动或素材 |

| 优先级 | 建议岗位 | 待办事项 | 触发依据 | 建议截止（北京时间） |
| --- | --- | --- | --- | --- |
| P0 | 运营 | 立即复查 SKU-DY-DRESS 问题库存批次，核对商品详情描述、尺码表与实物差异 | 抖店精选店 · B 店 单品 SKU-DY-DRESS 贡献了 96% 的 168h 退款 | 2026-12-19 17:29 |
| P0 | 客服 | 优先排查 淘宝旗舰店 · A 店 的 SKU-X 近 7 天发货批次、质检与售后原因 | 淘宝旗舰店 · A 店 168h 退款率升高（+5pp） | 2026-12-19 17:29 |
| P0 | 运营 | 锁定率效应最高的 SKU-X，抽检对应仓库批次与品控 | 淘宝旗舰店 · A 店 确认率升主导：单品自身退款率贡献 100% | 2026-12-19 17:29 |
| P0 | 运营 | 立即复查 SKU-X 问题库存批次，核对商品详情描述、尺码表与实物差异 | 淘宝旗舰店 · A 店 单品 SKU-X 贡献了 71% 的 168h 退款 | 2026-12-19 17:29 |
| P0 | 仓储 | 按付款时间倒序优先催办超 24h 订单，避免超时赔付与体验分下滑 | 检测到 11 笔待发货订单（超 24h 11 笔） | 2026-12-19 17:29 |
| P1 | 客服 | 先复核 抖店精选店 · B 店 推流与商品结构变化，勿盲目按质量故障下架 SKU | 抖店精选店 · B 店 168h 退款率升高（+9.5pp） | 2026-12-20 01:29 |
| P1 | 运营 | 核对直播/投放结构变化，按单品独立监控退款率并评估退货成本 | 抖店精选店 · B 店 疑似辛普森悖论：结构变化贡献 99% | 2026-12-20 01:29 |
| P1 | 数据 | 前往「报表导入」或 OAuth 同步中心补齐 京东POP店 · C 店 缺失的订单/退款表并核对异常行 | 京东POP店 · C 店 存在数据缺口，影响巡检结论 | 2026-12-20 01:29 |
| P1 | 数据 | 前往「报表导入」或 OAuth 同步中心补齐 拼多多专营店 · D 店 缺失的订单/退款表并核对异常行 | 拼多多专营店 · D 店 存在数据缺口，影响巡检结论 | 2026-12-20 01:29 |
| P2 | 数据 | 在「中国区平台 OAuth」提前执行一次令牌刷新 | 微信小店 · F 店 授权令牌将在 10 小时内到期 | 2026-12-21 13:29 |

<!-- INSPECTOR_AUTO_REPORT:SEC04_END -->

## 三、数据治理核查与本地 AI（GitHub Skill）专项分析

<!-- INSPECTOR_AUTO_REPORT:SEC06_START -->
### 数据治理核查记录与大语言模型（GitHub Skill）专项分析

#### 解析异常、PII 自动剥离与边界核对明细

| 店铺 | 168h 整点排除 | 多次部分退款去重 | 异常行总数 | 异常代码 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 抖店精选店 · B 店 | 0 笔 | 0 笔 | 0 条 | — | 数据完整性核验通过 |
| 京东POP店 · C 店 | 0 笔 | 0 笔 | 0 条 | — | 缺退款表，暂停计算（不误计为零） |
| 拼多多专营店 · D 店 | 0 笔 | 0 笔 | 3 条 | `PII_STRIPPED`, `UNKNOWN_TIMEZONE` | 低于最小样本门槛，防误报 |
| 淘宝旗舰店 · A 店 | 1 笔 | 1 笔 | 0 条 | — | 数据完整性核验通过 |
| 微信小店 · F 店 | 0 笔 | 0 笔 | 0 条 | — | 数据完整性核验通过 |
| 小红书集合店 · E 店 | 0 笔 | 0 笔 | 0 条 | — | 数据完整性核验通过 |

| 店铺 | 表类型 | 行号 | 代码 | 级别 | 详情 |
| --- | --- | --- | --- | --- | --- |
| 拼多多专营店 · D 店 | orders | 0 | `PII_STRIPPED` | warning | 检测到敏感列 [buyer_name, phone]，已按数据边界自动忽略，不入库。 |
| 拼多多专营店 · D 店 | orders | 102 | `UNKNOWN_TIMEZONE` | error | 无法解析的时区标识：INVALID_TZ_XYZ |
| 拼多多专营店 · D 店 | orders | 103 | `UNKNOWN_TIMEZONE` | error | 无法解析的时区标识：BAD_ZONE_123 |

#### 试用计时对比与人工核查留痕

| 日期 | 人员 | 模式 | 导表(min) | 核对(min) | 登记(min) | 总计(min) | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-18 | 张敏 | 系统试用 | 3 | 6 | 2 | 11 | 使用规则引擎 + Mix/Rate 分解自动定位异常（演示试用） |
| 2026-12-17 | 张敏 | 人工基准回放 | 28 | 22 | 10 | 60 | 人工逐店导出 Excel 核对 168h 退款耗时（演示基准） |

| 店铺 | 问题类型 | 处理状态 | 负责人 | 耗时(min) | 人工核查备注 |
| --- | --- | --- | --- | --- | --- |
| 抖店精选店 · B 店 | 经营异常 | pending | 李浩 | — | — |
| 京东POP店 · C 店 | 数据问题 | pending | 王琳 | — | — |
| 淘宝旗舰店 · A 店 | 经营异常 | in_progress | 张敏 | 6 | 【演示记录】已联系华东仓复核 SKU-X 批次 B 密封圈，待品控反馈抽检结果。 |

#### 大语言模型（本地部署 AI · 挂载 GitHub 开源 Skill）专项分析

| Skill | 开源仓库 | Star / 协议 | 加载状态 |
| --- | --- | --- | --- |
| `metric-movement-explainer` | https://github.com/nimrodfisher/data-analytics-skills | 598 ★ / MIT | 已读取本地 SKILL.md |
| `ecommerce-returns-management` | https://github.com/nexscope-ai/eCommerce-Skills | 1,735 ★ / MIT | 已读取本地 SKILL.md |

> **模型推理状态**：未完成（`OFFLINE` · 目标 `ollama` `http://127.0.0.1:11434` / `qwen2.5:7b`）。原因：fetch failed。**本报告未伪造任何 AI 输出。**

启动本地模型后即可重新运行脚本补齐 AI 专项分析：

```powershell
ollama run qwen2.5:7b
cd d:\tianyi\mvp-app
npm run report:collect -- --source=showcase --ai-provider=ollama --ai-model=qwen2.5:7b
```

<details><summary>点击展开本次生成的零 PII 脱敏 Skill Prompt 预览（供审计或粘贴至任意本地/合规模型）</summary>

```text
[SYSTEM]
你是一名严谨的电商经营异动诊断专家。你接收的是系统“确定性规则引擎”已经计算完毕的**完全脱敏聚合数据**（不含任何买家个人信息或原始单号）。
请严格遵守以下来自 GitHub 开源 Skill 的分析方法论：
### Skill: Metric Movement Explainer（异动分解与归因） (https://github.com/nimrodfisher/data-analytics-skills)
---
name: metric-movement-explainer
description: Explain why a metric moved, splitting a change into data issues, mix vs. rate effects, volume vs. value, and segment contributions. Use when someone asks "why did revenue/conversion/churn/signups drop (or spike)?", when a dashboard number looks wrong, for anomaly investigation, root-cause analysis, or a metric post-mortem.
---

# Metric Movement Explainer

The question every analyst gets weekly: *"Why did X change?"* This skill answers it with numbers that add up: "paid social explains 71% of the drop, mostly from mix", not a list of guesses.

## When to use
- A key metric dropped or spiked and someone wants to know why
- Deciding whether a change is real signal or noise
- A dashboard number "looks wrong" and you need to rule out data issues first
- Writing a post-mortem for an incident that hit business metrics
- Explaining a past trend change (weeks or months ago)

## Process
1. **Pin down the metric**: exact definition, filter...

[USER]
用户特别追问：请基于全量采集数据与 Kitagawa 率/结构分解结果，区分真实率升异常与辛普森悖论，排查数据缺口与低样本干扰，给出可执行整改优先级。

【脱敏聚合分析数据包（JSON）】
{
  "generatedAtUtc": "2026-12-19T05:29:25.494Z",
  "dataMode": "DEMO_ONLY",
  "summary": {
    "totalShops": 6,
    "liveSyncedShops": 0,
    "localAnalyzedShops": 6,
    "criticalCount": 5,
    "warningCount": 4,
    "infoCount": 2,
    "pendingShipTotal": 11,
    "pendingShipOver24h": 11,
    "pendingShipOver36h": 9,
    "shippingStatusAvailable": true,
    "refundConcentrationTopShop": {
      "shopId": "shop_b",
      "shopName": "抖店精选店 · B 店",
      "count": 31,
      "sharePct": 36
    },
    "currencyTotals": [
      {
        "currency": "CNY",
        "orderCount": 2156,
        "paidAmount": 284724
      }
    ]
  },
  "ruleConfig": {
    "refundDeltaWarnPp": 3,
    "refundDeltaCriticalPp": 5,
    "minSampleDenom": 100,
    "skuConcentrationWarnPct": 40,
    "skuConcentrationCriticalPct": 60,
    "skuConcentrationMinCount": 3,
    "pendingShipWarnHours": 24,
    "pendingShipCriticalHours": 36,
    "shopRefundShareWarnPct": 60,
    "mixShiftShareThresholdPct": 55,
    "authExpireWarnHours": 24,
    "volumeGapRatio": 2
  },
  "ruleTraces": [
    {
      "ruleId": "R-REFUND-168H",
      "ruleName": "168h 早期退款率异常升高",
      "dimension": "REFUND_168H",
      "thresholdLabel": "分母≥100，涨幅≥3pp（严重≥5pp）",
      "hitCount": 2,
      "status": "HIT",
      "note": "覆盖 6 家店铺"
    },
    {
      "ruleId": "R-MIX-RATE",
      "ruleName": "Kitagawa 结构/率双因素分解",
      "dimension": "MIX_RATE_SHIFT",
      "thresholdLabel": "主导占比≥55%",
      "hitCount": 2,
      "status": "HIT",
      "note": "已完成 5 家店铺分解"
    },
    {
      "ruleId": "R-SKU-CONC",
      "ruleName": "单 SKU 退款集中度预警",
      "dimension": "SKU_CONCENTRATION",
      "thresholdLabel": "≥3单且占比≥40%",
      "hitCount": 2,
      "status": "HIT",
      "note": "防止头部爆款异常被整店均值稀释"
    },
    {
      "ruleId": "R-PENDING-SHIP",
      "ruleName": "待发货压单超时预警",
      "dimension": "PENDING_SHIP",
      "thresholdLabel": "超24h注意 / 超36h严重",
      "hitCount": 1,
      "status": "HIT",
      "note": "待发货 11 笔"
    },
    {
      "ruleId": "R-DATA-QUAL",
      "ruleName": "数据完整性与解析异常闸门",
      "dimension": "DATA_QUALITY",
      "thresholdLabel": "零缺表 & 零错误解析行",
      "hitCount": 2,
      "status": "HIT",
      "note": "缺失报表绝不误计为零退款率"
    },
    {
      "ruleId": "R-AUTH-HEALTH",
      "ruleName": "OAuth 令牌健康度巡检",
      "dimension": "AUTH_HEALTH",
      "thresholdLabel": "提前 24h 预警",
      "hitCount": 1,
      "status": "HIT",
      "note": "防止次日早 8 点定时采集失效"
    },
    {
      "ruleId": "R-SHOP-SHARE",
      "ruleName": "跨店退款集中度分布",
      "dimension": "SHOP_IMBALANCE",
      "thresholdLabel": "占比≥60%且≥5条",
      "hitCount": 0,
      "status": "CLEAR",
      "note": "总退款事件 87 条"
    }
  ],
  "mixRateDecompositions": [
    {
      "shopName": "抖店精选店 · B 店",
      "platform": "doudian",
      "dataOrigin": "DEMO",
      "prevRatePct": 3,
      "currRatePct": 12.5,
      "totalDeltaPp": 9.5,
      "rateEffectPp": 0.09,
      "mixEffectPp": 9.41,
      "rateShareOfDeltaPct": 1,
      "mixShareOfDeltaPct": 99,
      "driver": "MIX_DRIVEN",
      "topSegments": [
        {
          "sku": "SKU-DY-DRESS",
          "productName": "直播爆款针织连衣裙（高退货类目）",
          "prevSharePct": 10,
          "currSharePct": 60,
          "prevRatePct": 20,
          "currRatePct": 20,
          "rateEffectPp": 0,
          "mixEffectPp": 10,
          "totalContributionPp": 10
        },
        {
          "sku": "SKU-DY-MUG",
          "productName": "日用陶瓷保温杯（标品）",
          "prevSharePct": 90,
          "currSharePct": 40,
          "prevRatePct": 1.11,
          "currRatePct": 1.25,
          "rateEffectPp": 0.09,
          "mixEffectPp": -0.59,
          "totalContributionPp": -0.5
        }
      ]
    },
    {
      "shopName": "拼多多专营店 · D 店",
      "platform": "pinduoduo",
      "dataOrigin": "DEMO",
      "prevRatePct": 2.08,
      "currRatePct": 11.54,
      "totalDeltaPp": 9.46,
      "rateEffectPp": 9.46,
      "mixEffectPp": 0,
      "rateShareOfDeltaPct": null,
      "mixShareOfDeltaPct": null,
      "driver": "INSUFFICIENT",
      "topSegments": [
        {
          "sku": "SKU-PDD-MOP",
          "productName": "平板拖把替换装",
          "prevSharePct": 100,
          "currSharePct": 100,
          "prevRatePct": 2.08,
          "currRatePct": 11.54,
          "rateEffectPp": 9.46,
          "mixEffectPp": 0,
          "totalContributionPp": 9.46
        }
      ]
    },
    {
      "shopName": "淘宝旗舰店 · A 店",
      "platform": "taobao",
      "dataOrigin": "DEMO",
      "prevRatePct": 2,
      "currRatePct": 7,
      "totalDeltaPp": 5,
      "rateEffectPp": 5,
      "mixEffectPp": 0,
      "rateShareOfDeltaPct": 100,
      "mixShareOfDeltaPct": 0,
      "driver": "RATE_DRIVEN",
      "topSegments": [
        {
          "sku": "SKU-X",
          "productName": "便携意式咖啡机 X（国标220V）",
          "prevSharePct": 20,
          "currSharePct": 20,
          "prevRatePct": 3.33,
          "currRatePct": 25,
          "rateEffectPp": 4.33,
          "mixEffectPp": 0,
          "totalContributionPp": 4.33
        },
        {
          "sku": "SKU-Z",
          "productName": "硅胶隔热垫 Z",
          "prevSharePct": 40,
          "currSharePct": 40,
          "prevRatePct": 1.67,
          "currRatePct": 2.5,
          "rateEffectPp": 0.33,
          "mixEffectPp": 0,
          "totalContributionPp": 0.33
        },
        {
          "sku": "SKU-Y",
          "productName": "不锈钢滤杯套装 Y",
          "prevSharePct": 40,
          "currSharePct": 40,
          "prevRatePct": 1.67,
          "currRatePct": 2.5,
          "rateEffectPp": 0.33,
          "mixEffectPp": 0,
          "totalContributionPp": 0.33
        }
      ]
    },
    {
      "shopName": "微信小店 · F 店",
      "platform": "weixin_store",
      "dataOrigin": "DEMO",
      "prevRatePct": 2.5,
      "currRatePct": 4.38,
      "totalDeltaPp": 1.88,
      "rateEffectPp": 1.87,
      "mixEffectPp": 0,
      "rateShareOfDeltaPct": 100,
      "mixShareOfDeltaPct": 0,
      "driver": "RATE_DRIVEN",
      "topSegments": [
        {
          "sku": "SKU-WX-TEA",
          "productName": "手冲白茶试饮组合",
          "prevSharePct": 100,
          "currSharePct": 100,
          "prevRatePct": 2.5,
          "currRatePct": 4.38,
          "rateEffectPp": 1.87,
          "mixEffectPp": 0,
          "totalContributionPp": 1.87
        }
      ]
    },
    {
      "shopName": "小红书集合店 · E 店",
      "platform": "xiaohongshu",
      "dataOrigin": "DEMO",
      "prevRatePct": 2,
      "currRatePct": 1.9,
      "totalDeltaPp": -0.1,
      "rateEffectPp": -0.1,
      "mixEffectPp": 0,
      "rateShareOfDeltaPct": null,
      "mixShareOfDeltaPct": null,
      "driver": "STABLE",
      "topSegments": [
        {
          "sku": "SKU-XHS-CANDLE",
          "productName": "木质香薰蜡烛礼盒",
          "prevSharePct": 100,
          "currSharePct": 100,
          "prevRatePct": 2,
          "currRatePct": 1.9,
          "rateEffectPp": -0.1,
          "mixEffectPp": 0,
          "totalContributionPp": -0.1
        }
      ]
    }
  ],
  "triggeredInsights": [
    {
      "level": "critical",
      "dimension": "SKU_CONCENTRATION",
      "ruleId": "R-SKU-CONC",
      "shopName": "抖店精选店 · B 店",
      "title": "抖店精选店 · B 店 单品 SKU-DY-DRESS 贡献了 96% 的 168h 退款",
      "detail": "SKU-DY-DRESS（直播爆款针织连衣裙（高退货类目））占本批订单 60%，却集中了 24 笔退款（占总退款 96%）。高频原因：尺码偏小/试穿退回。",
      "metric": "退款占比 96%",
      "dataOrigin": "DEMO"
    },
    {
      "level": "critical",
      "dimension": "REFUND_168H",
      "ruleId": "R-REFUND-168H",
      "shopName": "淘宝旗舰店 · A 店",
      "title": "淘宝旗舰店 · A 店 168h 退款率升高（+5pp）",
      "detail": "本批 21/300（7%），对比上批 6/300（2%），z 检验在 95% 置信度下显著；头部异常 SKU 为 SKU-X（15/60，占本批退款 71.4%）。",
      "metric": "7% (+5pp)",
      "dataOrigin": "DEMO"
    },
    {
      "level": "critical",
      "dimension": "MIX_RATE_SHIFT",
      "ruleId": "R-MIX-RATE",
      "shopName": "淘宝旗舰店 · A 店",
      "title": "淘宝旗舰店 · A 店 确认率升主导：单品自身退款率贡献 100%",
      "detail": "总体变化 5pp 中，率效应占 100%（5pp），结构效应仅 0pp；属真实单品退款率恶化，主驱动为 SKU-X。（率效应 +5pp + 结构效应 +0pp = +5pp）",
      "metric": "率效应占比 100%",
      "dataOrigin": "DEMO"
    },
    {
      "level": "critical",
      "dimension": "SKU_CONCENTRATION",
      "ruleId": "R-SKU-CONC",
      "shopName": "淘宝旗舰店 · A 店",
      "title": "淘宝旗舰店 · A 店 单品 SKU-X 贡献了 71% 的 168h 退款",
      "detail": "SKU-X（便携意式咖啡机 X（国标220V））占本批订单 20%，却集中了 15 笔退款（占总退款 71%）。高频原因：密封圈渗水（华东仓批次B）。",
      "metric": "退款占比 71%",
      "dataOrigin": "DEMO"
    },
    {
      "level": "critical",
      "dimension": "PENDING_SHIP",
      "ruleId": "R-PENDING-SHIP",
      "shopName": "淘宝旗舰店 · A 店",
      "title": "检测到 11 笔待发货订单（超 24h 11 笔）",
      "detail": "最久一笔待发货订单位于 淘宝旗舰店 · A 店，距付款已约 213.2 小时，其中超 36 小时 9 笔。",
      "metric": "压单 11",
      "dataOrigin": "DEMO"
    },
    {
      "level": "warning",
      "dimension": "REFUND_168H",
      "ruleId": "R-REFUND-168H",
      "shopName": "抖店精选店 · B 店",
      "title": "抖店精选店 · B 店 168h 退款率升高（+9.5pp）",
      "detail": "本批 25/200（12.5%），对比上批 6/200（3%），z 检验在 95% 置信度下显著；头部异常 SKU 为 SKU-DY-DRESS（24/120，占本批退款 96%）。",
      "metric": "12.5% (+9.5pp)",
      "dataOrigin": "DEMO"
    },
    {
      "level": "warning",
      "dimension": "MIX_RATE_SHIFT",
      "ruleId": "R-MIX-RATE",
      "shopName": "抖店精选店 · B 店",
      "title": "抖店精选店 · B 店 疑似辛普森悖论：结构变化贡献 99%",
      "detail": "总体变化 9.5pp 中，结构效应占 99%（9.41pp），率效应仅 0.09pp；疑似辛普森悖论，主驱动为 SKU-DY-DRESS 占比切换。（率效应 +0.09pp + 结构效应 +9.41pp = +9.5pp）",
      "metric": "结构占比 99%",
      "dataOrigin": "DEMO"
    },
    {
      "level": "warning",
      "dimension": "DATA_QUALITY",
      "ruleId": "R-DATA-QUAL",
      "shopName": "京东POP店 · C 店",
      "title": "京东POP店 · C 店 存在数据缺口，影响巡检结论",
      "detail": "退款表缺失，无法比较。数据未补齐前，该店无法参与跨店同比排查。",
      "metric": "缺关键报表",
      "dataOrigin": "DEMO"
    },
    {
      "level": "warning",
      "dimension": "DATA_QUALITY",
      "ruleId": "R-DATA-QUAL",
      "shopName": "拼多多专营店 · D 店",
      "title": "拼多多专营店 · D 店 存在数据缺口，影响巡检结论",
      "detail": "存在 2 条未处理解析错误行。数据未补齐前，该店无法参与跨店同比排查。",
      "metric": "2 条异常行",
      "dataOrigin": "DEMO"
    },
    {
      "level": "info",
      "dimension": "AUTH_HEALTH",
      "ruleId": "R-AUTH-HEALTH",
      "shopName": "微信小店 · F 店",
      "title": "微信小店 · F 店 授权令牌将在 10 小时内到期",
      "detail": "到期时间 2026-12-19T15:29:25.472Z。提前刷新可避免明日早 8 点定时采集被跳过。",
      "metric": "剩 10h",
      "dataOrigin": "DEMO"
    },
    {
      "level": "info",
      "dimension": "SHOP_IMBALANCE",
      "ruleId": "R-VOL-GAP",
      "shopName": "拼多多专营店 · D 店",
      "title": "店铺单量差距明显：淘宝旗舰店 · A 店 为 拼多多专营店 · D 店 的 6.2 倍",
      "detail": "淘宝旗舰店 · A 店 订单 616 笔，拼多多专营店 · D 店 订单 100 笔。若为主力平台结构差异属正常，否则需检查低量店铺流量与转化。",
      "metric": "616 vs 100",
      "dataOrigin": "DEMO"
    }
  ]
}
```

</details>

<!-- INSPECTOR_AUTO_REPORT:SEC06_END -->
