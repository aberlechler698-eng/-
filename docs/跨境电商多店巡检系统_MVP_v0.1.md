# 跨境电商多店巡检系统 MVP v0.1

**内部评审稿 · wjh**  
一家跨境电商公司在多个平台经营多家店。运营每天打开一张清单，就能看出哪些店的数据还没到、哪些商品值得复查，并把处理结果留给下一班同事。

**已确认**　公司内部使用，有真实巡检需求。尚未取得店铺数据和 API 授权。开发优先复用已有项目和源码。  
**本稿建议**　先用公司允许导出的报表验证退款异常排查。平台、ERP、试点店铺、指标和阈值均待确认。以下数字均为演示数据。

## 01　运营早上能做什么

运营导入报表后，先看哪些店需要处理。点击一行可查看分子、分母、涉及的商品和订单，再登记负责人和核查结果。次日导入新报表时，未处理的问题继续保留。

| 店铺与站点 | 本批与上批 | 系统提示 | 运营下一步 |
| --- | --- | --- | --- |
| A 店 · 美国站 | 18/300 对 6/300 | 2% 升至 6%，增加 4 个百分点 | 打开商品明细，核对退款原因 |
| B 店 · 英国站 | 4/200 对 5/200 | 未触发本条规则 | 沿用日常抽查 |
| C 店 · 德国站 | 退款表缺失 | 无法比较 | 联系数据负责人补表 |

A 店中，SKU X 本批有 60 笔已支付子订单，其中 12 笔发生退款。其余商品合计 240 笔，其中 6 笔发生退款。运营优先抽查 X 的 12 笔记录，核对是否涉及同一规格、仓库或取消原因。**仅凭退款集中，不能认定商品有质量问题。**

首版是否值得继续，取决于运营能否更快找到需要处理的订单，并说清楚判断依据。记录导表、核对和登记的全部时间。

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

## 02　首版做到哪里

| 功能 | 首版交付标准 |
| --- | --- |
| 店铺台账 | 记录平台、店铺、站点、报表时区、默认币种、运营负责人和数据来源。列出所有应巡检店铺，缺表的店也要出现。 |
| 报表导入 | 先支持一种真实来源的一套 CSV 或 XLSX 模板。预览映射、统计周期、行数和异常行，确认后入库。重复导入不增加计数。 |
| 每日清单 | 分开显示经营异常与数据问题。展示最新覆盖时间、上次成功导入、可比较店数和待处理数量。 |
| 证据下钻 | 店铺 → 商品 → 去标识化子订单。展示两期分母、退款笔数、规则版本和来源批次，可回到原报表核对。 |
| 处理记录 | 待核查 → 处理中 → 已解决或误报。登记负责人、备注和时间。重算保留旧证据及人工记录。 |

**试点范围建议**　优先选择同一 ERP 已覆盖的两个平台、每个平台至少一家店。若仅有一家可提供样本，先验证计算和查单；第二家验证店铺隔离，第二个平台验证字段映射。单店通过时不宣称跨平台可用。

**首版暂缓建议**　四平台同时直连、行业分位、统一健康总分、自动生成全店 AI 报告、联网诊断、多渠道推送、PDF 和对外收费。原方案中的国内平台及千牛指标仅作历史参考，实际平台名单由公司确认。

## 03　没有授权时，先验证数据能不能用

1. 请一名运营在自己的后台回放一次最近处理过的异常。记录从哪张表开始、如何找到订单、谁负责处置，以及一共花了多久。此步无需提供账号。
2. 优先查公司现用 ERP 能否在获准范围内导出订单和退款。若无统一来源，先看一家店的后台报表表头。只凭表头可以评估字段，不能确认数据完整。
3. 获准后，选同一家店、覆盖相同期间的脱敏订单表和退款表，以及一份能人工核对的汇总。先找一笔部分退款、一笔多次退款和一笔未退款订单，检查能否逐笔关联。
4. 如果只能取得店铺日报，降为原表汇总与缺报提醒，隐藏商品归因和订单下钻。只有模拟数据时只演示流程，保留真实数据验收项。

### 最少需要哪些字段

| 来源 | 必需字段 | 缺失时如何处理 |
| --- | --- | --- |
| 店铺与批次 | 平台、店铺标识、站点、时区、覆盖起止时间、来源批次 | 店铺或时间不清晰时不合并。导入时间不能替代数据覆盖时间。 |
| 已支付订单行 | 稳定子订单标识、支付时间、支付状态或已支付筛选依据 | 仅有整单编号且无法拆分时，暂停子订单口径。已退款订单也须留在原分母内。 |
| 退款明细 | 对应子订单标识、退款状态、退款成功时间；有退款流水号时保留 | 仅有申请时间、无法关联或无法证明覆盖完整时，标为无法比较。 |
| 商品与金额 | 商品或 SKU 标识用于下钻；金额展示另需退款流水号、金额和原币种 | 缺 SKU 仅看店铺。无可靠金额依据时隐藏金额，保留可核验的笔数。 |

**跨境处理。** 以平台、店铺、站点及子订单标识共同区分记录。平台 SKU 未经公司商品映射表确认，分店展示。按原始时区与偏移解析时间，统一换为 UTC 计算时长，页面显示站点当地时间。各币种分开列示，首版不折汇、不跨币种求和。

**数据边界。** 仅接收公司批准的业务字段。首版无需买家姓名、地址、电话、聊天全文、密码或店铺令牌。按被分配的店铺控制明细访问，负责人可查看获准范围的汇总。原始文件留存期限、访问人员和存放位置由公司确认；试点数据不发送到外部模型。

## 04　第一条规则如何复核

建议使用公司内部指标 **支付后 168 小时内成功退款的子订单占比**。它只观察早期退款，可能包含发货前取消，无法衡量完整的跨境退货周期。若实际痛点是签收后退货，应改用签收时间和公司认可的观察周期。

用 T 表示同店订单和退款数据都已完整覆盖的最晚共同截止时刻。每段按 24 小时折算一天，起点计入，终点不计入。

| 项目 | 计算方式 |
| --- | --- |
| 上批 | 支付时间从 T 前 21 天到 T 前 14 天 |
| 本批 | 支付时间从 T 前 14 天到 T 前 7 天 |
| 最近 7 天 | 尚未全部观察满 168 小时，不纳入比较。页面明确标出对应支付日期。 |
| 分母 | 该批已支付子订单去重数。分母为零时显示无法计算。 |
| 分子 | 其中从支付时刻起、未满 168 小时发生至少一次成功退款的子订单数。部分退款计入，同一子订单多次成功只计一次。 |
| 提醒条件 | 演示阈值为两批分母各至少 100，本批占比比上批增加至少 3 个百分点。低于样本门槛仅展示数值。 |

例如 T 为 12 月 22 日 00 时 UTC，上批为 12 月 1 日至 7 日，本批为 8 日至 14 日。15 日至 21 日的支付订单仍在观察中。时间范围不足、明细缺失或来源未能证明完整时，暂停告警。已确认完整且确无成功退款时，分子才可为零。

**更正与去重。** 同店、同一规则版本、同一批次区间的重跑只更新该次证据。补表导致结论改变时标记已修订，保留旧值。连续多个统计日仍触发时，给同一未关闭问题追加记录，避免重复派单。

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

## 05　怎样复用现有项目

先查公司是否已有可扩展的后台、报表模块和店铺权限体系。能在现有系统内增加巡检页时，优先沿用登录、组织权限和数据入口。以下均为待评估候选，尚未选定或移植。

| 层次 | 可复用内容 | 需要单独验证 |
| --- | --- | --- |
| 公司现有 ERP 或后台 | 店铺目录、报表、账号和访问范围 | 能否导出所需字段，能否授权扩展，跨店查看是否符合内部权限 |
| 独立后台候选 | [NestJS Boilerplate](https://github.com/brocoders/nestjs-boilerplate) 的认证、数据库迁移与部署配置 | 若无现成主体，再评估与原 NestJS、PostgreSQL 方案的兼容性 |
| 前端候选 | [Ant Design Pro](https://github.com/ant-design/ant-design-pro) 的管理界面、表格及表单 | 确认技术栈和维护成本，已有前端时只参考必要组件 |
| 平台接入 | 参考 [mcp-cn-commerce 的验收记录](https://github.com/TonyWang-hub/mcp-cn-commerce/blob/main/docs/live-acceptance/taobao.md)区分模拟验证与真店验证 | 目标跨境平台尚未确定，不把国内平台客户端计入已具备能力 |
| 公司自有逻辑 | 统一订单与退款口径、来源追溯、核查任务和误报记录 | 用实际报表和运营复核结果验收，保留可替换的数据入口 |

优先选一个主体。确定复用前记录仓库、版本、许可、依赖、计划改动和维护人。先用一种文件导入方式验证业务，后续更换为获批接口时沿用同一套订单、退款和核查规则。

## 06　如何决定继续、缩小或停止

| 验证次序 | 通过依据 | 不通过时 |
| --- | --- | --- |
| ① 需求回放 | 运营能指出一次真实异常、判断依据、处置动作和现有耗时 | 找出真正需要处理的异常，重新选择首条规则 |
| ② 数据对账 | 同一期间分子和分母均与人工复核一致，差异逐笔可解释 | 暂停自动告警，补字段或改为较粗的统计口径 |
| ③ 多店与跨平台 | 同号订单不串店，重复上传不重复计数，第二平台能够独立核对，未授权人员看不到明细 | 限定已验证的平台与店铺 |
| ④ 真实试用 | 建议连续 5 个工作日计时，含导表时间的日均用时较原流程减少至少 30%，并能复核一条真实或历史异常 | 若多数时间花在导表，优先查已有 ERP 定时输出；若结果无法指导行动，先改规则 |

试用时记录漏报、误报和每条提醒的处置结果。若仍需逐店重复核查全部数据，暂停扩平台和 AI 功能。上述 5 天与 30% 为讨论用目标，尚未实测。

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

### 首批验收样例

- [ ] 导入第 01 节样例，A 店触发提醒，B 店不触发，C 店显示缺表。A 店可下钻至 SKU X 对应的 12 笔子订单。
- [ ] 同一子订单有两次部分退款，只占一个分子名额。恰好在第 168 小时成功的退款不计入本指标。
- [ ] 两家店出现相同子订单号不会互相覆盖；美元与欧元各自列示；无法解析的时区进入待核对清单。
- [ ] 同一文件上传两次，指标和任务数量保持稳定。补传更正后能查看上一次结论和处理记录。
- [ ] 只分配到 A 店的运营不能打开 B 店的订单明细。负责人只能查看已授权范围。
- [ ] 真实数据与模拟示例明确区分。没有真店数据时，真实业务验收保持未完成。

## 07　下一轮需要公司确认

1. 日常巡检主要在哪个 ERP、平台后台或共享报表中完成，覆盖哪些站点？
2. 最近一次最费时或损失最大的异常是什么？退款、履约、库存或其他问题会改变第一条规则。
3. 哪位运营可以回放过程，谁能批准使用脱敏样本？现有系统是否允许扩展或有可复用源码？

本稿从《电商多商户店铺巡检系统·整体架构方案》收敛为一家跨境公司内部试点。原稿保留，本文用于评审，尚未开始系统开发。
