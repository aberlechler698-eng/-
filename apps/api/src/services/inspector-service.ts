import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  BatchDataType,
  ColumnMapping,
  createDefaultRuleRegistry,
  DataOrigin,
  DataSourceType,
  DEFAULT_RULE_CONFIG,
  IssueKind,
  IssueWorkflowStatus,
  parseImportBuffer,
  previewImportBuffer,
  RuleConfig,
  RuleRegistry,
  Shop,
  ShopInspectionResult,
} from '@inspector/core-engine';
import {
  ConnectorRegistry,
  createDefaultConnectorRegistry,
  DomesticCredentials,
  DomesticPlatformId,
  FetchLike,
  OAuthGrantMode,
  PLATFORM_CATALOG,
  PlatformCatalogEntry,
  TaobaoFetchStrategy,
} from '@inspector/platform-adapters';
import { CredentialCipher } from '../crypto.js';
import { buildSection01DemoFixtures, hashString } from '../demo-seed.js';
import { buildShowcaseDemoFixtures } from '../showcase-seed.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors.js';
import { InspectorRepository } from '../storage/repository.js';
import { SqliteInspectorRepository } from '../storage/sqlite-repository.js';
import { DomesticOAuthService } from './domestic-oauth-service.js';
import { AutoCollectService, AutoCollectStatus } from './auto-collect-service.js';
import {
  buildAutoCollectDiagnosis,
  normalizeAnalysisRuleConfig,
} from './auto-diagnosis.js';
import {
  buildSkillDrivenPrompts,
  FetchFn,
  listRegisteredSkillsWithStatus,
  maskLocalAiConfig,
  normalizeLocalAiConfig,
  runLocalAiSpecialAnalysis,
  testLocalAiConnection,
} from './local-ai-service.js';
import {
  AddTrialTimingInput,
  AnalysisRuleConfig,
  AutoCollectAnalysis,
  AutoCollectRunRow,
  AutoCollectTrigger,
  CreateShopInput,
  DEFAULT_ANALYSIS_RULE_CONFIG,
  DEFAULT_LOCAL_AI_CONFIG,
  LocalAiAnalysisRecord,
  LocalAiConfig,
  LocalAiConfigMasked,
  LocalAiSkillId,
  SnapshotRecord,
  UpdateIssueInput,
  UpdatePlatformCheckInput,
  UserAccount,
} from '../types.js';

export interface InspectorServiceOptions {
  ruleRegistry?: RuleRegistry;
  connectorRegistry?: ConnectorRegistry;
  dbPath?: string;
  autoCollect?: {
    cooldownMs?: number;
    scheduleHourBeijing?: number;
    nowFn?: () => Date;
  };
}

function isRepository(dbOrRepo: DatabaseSync | InspectorRepository): dbOrRepo is InspectorRepository {
  return typeof (dbOrRepo as InspectorRepository).runInTransaction === 'function';
}

/**
 * 巡检核心应用服务（无直接数据库耦合）：
 * - 持久化完全经由 InspectorRepository 抽象层完成
 * - 规则计算经由 RuleRegistry 调度，便于后续扩展新规则
 * - 平台能力查询接入 ConnectorRegistry，真实反映各渠道连接器就绪状态
 */
export class InspectorService {
  private readonly repo: InspectorRepository;
  private readonly ruleRegistry: RuleRegistry;
  private readonly connectorRegistry: ConnectorRegistry;
  private readonly cipher: CredentialCipher;
  private readonly domesticOAuth: DomesticOAuthService;
  private readonly autoCollect: AutoCollectService;

  constructor(dbOrRepo: DatabaseSync | InspectorRepository, options?: InspectorServiceOptions) {
    this.repo = isRepository(dbOrRepo) ? dbOrRepo : new SqliteInspectorRepository(dbOrRepo);
    this.ruleRegistry = options?.ruleRegistry ?? createDefaultRuleRegistry();
    this.connectorRegistry = options?.connectorRegistry ?? createDefaultConnectorRegistry();
    this.cipher = new CredentialCipher(options?.dbPath ?? ':memory:');
    this.domesticOAuth = new DomesticOAuthService({
      repo: this.repo,
      cipher: this.cipher,
      listShops: (uid) => this.listShops(uid),
      assertShopAccess: (uid, sid) => this.assertShopAccess(uid, sid),
      assertManager: (uid, label) => this.assertManager(uid, label),
      recomputeShop: (sid, actor) => this.recomputeShop(sid, actor),
    });
    this.autoCollect = new AutoCollectService({
      repo: this.repo,
      listAllShops: () => this.listShops('admin'),
      recomputeShop: (sid, actor) => this.recomputeShop(sid, actor),
      syncDomesticLive: (sid) => this.domesticOAuth.syncDomesticShopData('admin', sid, { mode: 'LIVE' }),
      refreshDomesticToken: (sid) => this.domesticOAuth.refreshDomesticShopToken('admin', sid),
      hasRefreshToken: (sid) => this.domesticOAuth.hasShopRefreshToken(sid),
      cooldownMs: options?.autoCollect?.cooldownMs,
      scheduleHourBeijing: options?.autoCollect?.scheduleHourBeijing,
      nowFn: options?.autoCollect?.nowFn,
      getRuleConfig: () => this.getAnalysisRuleConfig(),
    });
  }

  listRules() {
    return this.ruleRegistry.list();
  }

  /**
   * 初始化内置账号与中国区默认演示数据：
   * 若本地库仅含旧版海外演示记录（US/UK/DE 且无真实业务数据或凭据），自动切换为纯中国区演示记录。
   */
  seedDemoIfEmpty(): void {
    if (this.repo.countShops() === 0 || this.repo.hasOnlyLegacyOverseasDemo()) {
      this.resetAndSeedSection01Demo();
    }
  }

  resetAndSeedSection01Demo(): void {
    this.repo.resetOperationalData();
    // 演示重置同步恢复默认规则阈值，避免残留先前的阈值调参影响标准样例
    this.repo.setSettingJson(
      InspectorService.RULE_CONFIG_KEY,
      DEFAULT_ANALYSIS_RULE_CONFIG,
      new Date().toISOString(),
    );

    const now = '2026-12-22T01:00:00.000Z';

    // 创建 4 个中国区内部账号，用于演示与验证“店铺级权限隔离”
    this.repo.insertUser({
      id: 'admin',
      username: 'admin',
      displayName: '陈总监（运营负责人）',
      role: 'MANAGER',
      title: '全部授权店铺 · 可查看汇总与明细',
    });
    this.repo.insertUser({
      id: 'op_a',
      username: 'op_a',
      displayName: '张敏（淘宝A店运营）',
      role: 'OPERATOR',
      title: '仅授权 淘宝旗舰店 · A 店',
    });
    this.repo.insertUser({
      id: 'op_b',
      username: 'op_b',
      displayName: '李浩（抖店B店运营）',
      role: 'OPERATOR',
      title: '仅授权 抖店精选店 · B 店',
    });
    this.repo.insertUser({
      id: 'op_c',
      username: 'op_c',
      displayName: '王琳（京东C店运营）',
      role: 'OPERATOR',
      title: '仅授权 京东POP店 · C 店',
    });

    // 创建纯中国区三家演示店铺（CN / Asia/Shanghai / CNY）
    const demoShops: Shop[] = [
      {
        id: 'shop_a',
        code: 'CN-TB-A',
        name: '淘宝旗舰店 · A 店',
        platform: 'taobao',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '张敏',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '淘宝 TOP OAuth / 报表导入',
        isActive: true,
        createdAt: now,
      },
      {
        id: 'shop_b',
        code: 'CN-DY-B',
        name: '抖店精选店 · B 店',
        platform: 'doudian',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '李浩',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '抖店开放平台 OAuth / 报表导入',
        isActive: true,
        createdAt: now,
      },
      {
        id: 'shop_c',
        code: 'CN-JD-C',
        name: '京东POP店 · C 店',
        platform: 'jd',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '王琳',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '京东 JOS OAuth / 报表导入',
        isActive: true,
        createdAt: now,
      },
    ];
    for (const shop of demoShops) {
      this.repo.insertShop(shop);
    }

    // 分配店铺权限范围
    this.repo.grantShopAccess('admin', 'shop_a');
    this.repo.grantShopAccess('admin', 'shop_b');
    this.repo.grantShopAccess('admin', 'shop_c');
    this.repo.grantShopAccess('op_a', 'shop_a');
    this.repo.grantShopAccess('op_b', 'shop_b');
    this.repo.grantShopAccess('op_c', 'shop_c');

    // 导入中国区演示 CSV（严格标为 DEMO 数据）
    const fx = buildSection01DemoFixtures();
    this.commitImport({
      userId: 'admin',
      shopId: 'shop_a',
      dataType: 'orders',
      fileName: 'DEMO_淘宝旗舰店A_已支付订单_20261201_20261221.csv',
      buffer: Buffer.from(fx.shopAOrdersCsv, 'utf8'),
      coverageStartUtc: fx.coverageStartUtc,
      coverageEndUtc: fx.coverageEndUtc,
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
      skipRecompute: true,
    });
    this.commitImport({
      userId: 'admin',
      shopId: 'shop_a',
      dataType: 'refunds',
      fileName: 'DEMO_淘宝旗舰店A_退款明细_20261201_20261221.csv',
      buffer: Buffer.from(fx.shopARefundsCsv, 'utf8'),
      coverageStartUtc: fx.coverageStartUtc,
      coverageEndUtc: fx.coverageEndUtc,
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
    });

    this.commitImport({
      userId: 'admin',
      shopId: 'shop_b',
      dataType: 'orders',
      fileName: 'DEMO_抖店精选店B_已支付订单_20261201_20261221.csv',
      buffer: Buffer.from(fx.shopBOrdersCsv, 'utf8'),
      coverageStartUtc: fx.coverageStartUtc,
      coverageEndUtc: fx.coverageEndUtc,
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
      skipRecompute: true,
    });
    this.commitImport({
      userId: 'admin',
      shopId: 'shop_b',
      dataType: 'refunds',
      fileName: 'DEMO_抖店精选店B_退款明细_20261201_20261221.csv',
      buffer: Buffer.from(fx.shopBRefundsCsv, 'utf8'),
      coverageStartUtc: fx.coverageStartUtc,
      coverageEndUtc: fx.coverageEndUtc,
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
    });

    // C 店仅导入订单表，不导入退款表
    this.commitImport({
      userId: 'admin',
      shopId: 'shop_c',
      dataType: 'orders',
      fileName: 'DEMO_京东POP店C_已支付订单_20261201_20261221.csv',
      buffer: Buffer.from(fx.shopCOrdersCsv, 'utf8'),
      coverageStartUtc: fx.coverageStartUtc,
      coverageEndUtc: fx.coverageEndUtc,
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
    });
  }

  /**
   * 重置并加载「全功能展示 · 6 平台脱敏仿真数据」：
   * 覆盖率升型异常、辛普森悖论结构变化、待发货压单、缺退款表、低样本防误报、
   * PII 自动剥离、非法时区、健康基线、令牌即将到期、人工处理记录与试用计时。
   */
  resetAndSeedShowcaseDemo(): { shopCount: number; message: string } {
    this.repo.resetOperationalData();
    const nowIso = new Date().toISOString();
    // 演示重置同步恢复默认规则阈值，确保 6 平台展示场景开箱口径一致
    this.repo.setSettingJson(InspectorService.RULE_CONFIG_KEY, DEFAULT_ANALYSIS_RULE_CONFIG, nowIso);
    const createdAt = '2026-12-22T01:00:00.000Z';

    this.repo.insertUser({
      id: 'admin',
      username: 'admin',
      displayName: '陈总监（运营负责人）',
      role: 'MANAGER',
      title: '全部授权店铺 · 可查看汇总与明细',
    });
    this.repo.insertUser({
      id: 'op_a',
      username: 'op_a',
      displayName: '张敏（淘宝A店运营）',
      role: 'OPERATOR',
      title: '仅授权 淘宝旗舰店 · A 店',
    });
    this.repo.insertUser({
      id: 'op_b',
      username: 'op_b',
      displayName: '李浩（抖店B店运营）',
      role: 'OPERATOR',
      title: '仅授权 抖店精选店 · B 店',
    });
    this.repo.insertUser({
      id: 'op_c',
      username: 'op_c',
      displayName: '王琳（京东C店运营）',
      role: 'OPERATOR',
      title: '仅授权 京东POP店 · C 店',
    });

    const showcaseShops: Shop[] = [
      {
        id: 'shop_a',
        code: 'CN-TB-A',
        name: '淘宝旗舰店 · A 店',
        platform: 'taobao',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '张敏',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '千牛工作台 / TOP OAuth（脱敏仿真）',
        isActive: true,
        createdAt,
      },
      {
        id: 'shop_b',
        code: 'CN-DY-B',
        name: '抖店精选店 · B 店',
        platform: 'doudian',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '李浩',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '抖店开放平台（脱敏仿真）',
        isActive: true,
        createdAt,
      },
      {
        id: 'shop_c',
        code: 'CN-JD-C',
        name: '京东POP店 · C 店',
        platform: 'jd',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '王琳',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '京东 JOS（脱敏仿真）',
        isActive: true,
        createdAt,
      },
      {
        id: 'shop_pdd',
        code: 'CN-PDD-D',
        name: '拼多多专营店 · D 店',
        platform: 'pinduoduo',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '赵磊',
        dataSourceType: 'CSV_IMPORT',
        operatingMode: 'SELF_OPERATED',
        erpSource: '报表导入（脱敏仿真）',
        isActive: true,
        createdAt,
      },
      {
        id: 'shop_xhs',
        code: 'CN-XHS-E',
        name: '小红书集合店 · E 店',
        platform: 'xiaohongshu',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '周妍',
        dataSourceType: 'CSV_IMPORT',
        operatingMode: 'SELF_OPERATED',
        erpSource: '报表导入（脱敏仿真）',
        isActive: true,
        createdAt,
      },
      {
        id: 'shop_wx',
        code: 'CN-WX-F',
        name: '微信小店 · F 店',
        platform: 'weixin_store',
        site: 'CN',
        reportTimezone: 'Asia/Shanghai',
        defaultCurrency: 'CNY',
        ownerName: '孙凯',
        dataSourceType: 'PLATFORM_API',
        operatingMode: 'SELF_OPERATED',
        erpSource: '微信小店 API（脱敏仿真）',
        isActive: true,
        createdAt,
      },
    ];

    for (const s of showcaseShops) {
      this.repo.insertShop(s);
      this.repo.grantShopAccess('admin', s.id);
    }
    this.repo.grantShopAccess('op_a', 'shop_a');
    this.repo.grantShopAccess('op_b', 'shop_b');
    this.repo.grantShopAccess('op_c', 'shop_c');

    const fx = buildShowcaseDemoFixtures();
    const pairs: Array<[string, string, string, string | null, string]> = [
      ['shop_a', '淘宝旗舰店A', fx.shopAOrdersCsv, fx.shopARefundsCsv, 'DEMO_SHOWCASE_TB'],
      ['shop_b', '抖店精选店B', fx.shopBOrdersCsv, fx.shopBRefundsCsv, 'DEMO_SHOWCASE_DY'],
      ['shop_c', '京东POP店C', fx.shopCOrdersCsv, null, 'DEMO_SHOWCASE_JD'],
      ['shop_pdd', '拼多多专营店D', fx.shopPddOrdersCsv, fx.shopPddRefundsCsv, 'DEMO_SHOWCASE_PDD'],
      ['shop_xhs', '小红书集合店E', fx.shopXhsOrdersCsv, fx.shopXhsRefundsCsv, 'DEMO_SHOWCASE_XHS'],
      ['shop_wx', '微信小店F', fx.shopWxOrdersCsv, fx.shopWxRefundsCsv, 'DEMO_SHOWCASE_WX'],
    ];

    for (const [shopId, label, ordCsv, refCsv, prefix] of pairs) {
      this.commitImport({
        userId: 'admin',
        shopId,
        dataType: 'orders',
        fileName: `${prefix}_${label}_脱敏订单.csv`,
        buffer: Buffer.from(ordCsv, 'utf8'),
        coverageStartUtc: fx.coverageStartUtc,
        coverageEndUtc: fx.coverageEndUtc,
        isCoverageVerified: true,
        dataOrigin: 'DEMO',
        skipRecompute: Boolean(refCsv),
      });
      if (refCsv) {
        this.commitImport({
          userId: 'admin',
          shopId,
          dataType: 'refunds',
          fileName: `${prefix}_${label}_脱敏退款.csv`,
          buffer: Buffer.from(refCsv, 'utf8'),
          coverageStartUtc: fx.coverageStartUtc,
          coverageEndUtc: fx.coverageEndUtc,
          isCoverageVerified: true,
          dataOrigin: 'DEMO',
        });
      }
    }

    // 为微信小店 F 店插入一条“即将到期”的脱敏授权健康状态（不包含任何真实密钥）
    const expireSoonUtc = new Date(Date.now() + 10 * 3600 * 1000).toISOString();
    this.repo.upsertShopApiCredential({
      shopId: 'shop_wx',
      platform: 'weixin_store',
      encryptedPayload: this.cipher.encryptJson({
        appKey: 'DEMO_WX_PLACEHOLDER',
        appSecret: 'DEMO_MASKED',
        accessToken: 'DEMO_TOKEN',
      }),
      authStatus: 'EXPIRING_SOON',
      expiresAtUtc: expireSoonUtc,
      refreshExpiresAtUtc: null,
      externalSubjectId: 'DEMO_WX_001',
      externalSubjectName: '微信小店·演示占位',
      scopesJson: '["orders.read","aftersale.read"]',
      grantMode: 'client_credentials',
      lastTestStatus: 'DEMO_SIMULATED',
      lastTestMessage: '演示状态：模拟令牌将于 10 小时后过期，用于触发 AUTH_HEALTH 预警',
      updatedBy: 'admin',
      updatedAt: nowIso,
    });

    // 为淘宝 A 店预置一条人工核查流转记录，演示闭环跟踪
    const aIssues = this.repo.listOpenIssuesByShop('shop_a');
    if (aIssues[0]) {
      this.updateIssue('op_a', aIssues[0].id, {
        status: 'in_progress',
        assignee: '张敏',
        note: '【演示记录】已联系华东仓复核 SKU-X 批次 B 密封圈，待品控反馈抽检结果。',
        elapsedMinutes: 6,
      });
    }

    // 预置 2 条试用计时对比记录（手工导出 vs 系统巡检）
    this.addTrialTiming('admin', {
      workDate: '2026-12-17',
      operatorName: '张敏',
      shopScope: '6 家中国区店铺（演示回放）',
      mode: 'BASELINE_REPLAY',
      exportMinutes: 28,
      checkMinutes: 22,
      recordMinutes: 10,
      baselineMinutes: 60,
      anomalyVerified: true,
      note: '人工逐店导出 Excel 核对 168h 退款耗时（演示基准）',
    });
    this.addTrialTiming('admin', {
      workDate: '2026-12-18',
      operatorName: '张敏',
      shopScope: '6 家中国区店铺（演示试用）',
      mode: 'SYSTEM_TRIAL',
      exportMinutes: 3,
      checkMinutes: 6,
      recordMinutes: 2,
      baselineMinutes: 60,
      anomalyVerified: true,
      note: '使用规则引擎 + Mix/Rate 分解自动定位异常（演示试用）',
    });

    return {
      shopCount: showcaseShops.length,
      message: '已加载 6 大国内平台全功能脱敏仿真数据（含率升型异常、辛普森悖论、待发货压单、缺表、低样本、PII 剥离与授权预警）。',
    };
  }

  listUsers(): UserAccount[] {
    return this.repo.listUsers();
  }

  getUser(userId: string): UserAccount {
    const user = this.repo.findUserById(userId);
    if (!user) {
      throw new ForbiddenError(`未识别的用户身份：${userId}`);
    }
    return user;
  }

  assertShopAccess(userId: string, shopId: string): UserAccount {
    const user = this.getUser(userId);
    if (!user.authorizedShopIds.includes(shopId)) {
      throw new ForbiddenError(`越权拦截：当前账号「${user.displayName}」未分配店铺 ${shopId} 的访问权限。`);
    }
    return user;
  }

  assertManager(userId: string, actionLabel: string): UserAccount {
    const user = this.getUser(userId);
    if (user.role !== 'MANAGER') {
      throw new ForbiddenError(`越权拦截：仅运营负责人可${actionLabel}。`);
    }
    return user;
  }

  listShops(userId: string): Shop[] {
    const user = this.getUser(userId);
    return this.repo.listShopsByIds(user.authorizedShopIds);
  }

  createShop(userId: string, payload: CreateShopInput): Shop {
    const user = this.assertManager(userId, '新增巡检店铺台账');
    if (!payload.code?.trim() || !payload.name?.trim() || !payload.platform?.trim() || !payload.site?.trim()) {
      throw new BadRequestError('店铺编码、店铺名称、平台与站点为必填项。');
    }

    const shop: Shop = {
      id: `shop_${randomUUID().slice(0, 8)}`,
      code: payload.code.trim(),
      name: payload.name.trim(),
      platform: payload.platform.trim(),
      site: payload.site.trim().toUpperCase(),
      reportTimezone: payload.reportTimezone.trim() || 'UTC',
      defaultCurrency: payload.defaultCurrency.trim().toUpperCase() || 'USD',
      ownerName: payload.ownerName.trim() || '未指定',
      dataSourceType: payload.dataSourceType ?? 'CSV_IMPORT',
      operatingMode: payload.operatingMode ?? 'SELF_OPERATED',
      erpSource: payload.erpSource ?? null,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    this.repo.insertShop(shop);
    this.repo.grantShopAccess(user.id, shop.id, 'FULL');

    // 立即生成一条“缺表”初始快照，确保新店立刻出现在每日清单中
    this.recomputeShop(shop.id, user.displayName);
    return shop;
  }

  previewImport(params: {
    userId: string;
    shopId: string;
    dataType: BatchDataType;
    buffer: Buffer;
    mappingOverride?: ColumnMapping;
  }) {
    this.assertShopAccess(params.userId, params.shopId);
    const shop = this.repo.findShopById(params.shopId);
    if (!shop) throw new NotFoundError('店铺不存在');
    return previewImportBuffer({
      buffer: params.buffer,
      shop,
      dataType: params.dataType,
      mappingOverride: params.mappingOverride,
    });
  }

  /**
   * 确认导入 CSV/XLSX：
   * - 按 (shop_id, data_type, file_hash, coverage_start_utc, coverage_end_utc) 严格幂等去重
   * - 重复上传相同文件直接返回 duplicate=true，不新增行、不重派任务
   * - 新批次或补传文件入库后立即重算快照，若结论变化则标记“已修订”并保留旧证据与人工记录
   */
  commitImport(params: {
    userId: string;
    shopId: string;
    dataType: BatchDataType;
    fileName: string;
    buffer: Buffer;
    coverageStartUtc: string;
    coverageEndUtc: string;
    isCoverageVerified: boolean;
    dataOrigin: DataOrigin;
    mappingOverride?: ColumnMapping;
    skipRecompute?: boolean;
  }) {
    const user = this.assertShopAccess(params.userId, params.shopId);
    const shop = this.repo.findShopById(params.shopId);
    if (!shop) throw new NotFoundError('店铺不存在');

    const batchId = `batch_${randomUUID().slice(0, 10)}`;
    const parsed = parseImportBuffer({
      buffer: params.buffer,
      shop,
      dataType: params.dataType,
      batchId,
      dataOrigin: params.dataOrigin,
      mappingOverride: params.mappingOverride,
    });

    const covStart = params.coverageStartUtc || parsed.inferredCoverageStartUtc;
    const covEnd = params.coverageEndUtc || parsed.inferredCoverageEndUtc;
    if (!covStart || !covEnd || Date.parse(covEnd) <= Date.parse(covStart)) {
      throw new BadRequestError('必须提供有效的统计覆盖起止时间（导入时间不能替代数据覆盖时间）。');
    }

    const existingBatch = this.repo.findDuplicateBatch({
      shopId: shop.id,
      dataType: params.dataType,
      fileHash: parsed.fileHash,
      coverageStartUtc: covStart,
      coverageEndUtc: covEnd,
    });

    if (existingBatch) {
      return {
        duplicate: true,
        message: '检测到相同文件与相同覆盖区间已导入过，已按幂等规则跳过，指标与待办任务数量保持稳定。',
        batch: existingBatch,
        issueCount: existingBatch.issueRowCount,
        snapshot: this.repo.findLatestSnapshot(shop.id),
      };
    }

    const now = new Date().toISOString();
    const sourceType: DataSourceType = params.fileName.toLowerCase().endsWith('.xlsx')
      ? 'XLSX_IMPORT'
      : 'CSV_IMPORT';
    const validCount = params.dataType === 'orders' ? parsed.orders.length : parsed.refunds.length;
    const errorIssueCount = parsed.issues.filter((i) => i.severity === 'error').length;

    const batchRecord = {
      id: batchId,
      shopId: shop.id,
      dataType: params.dataType,
      sourceType,
      dataOrigin: params.dataOrigin,
      fileName: params.fileName,
      fileHash: parsed.fileHash,
      coverageStartUtc: covStart,
      coverageEndUtc: covEnd,
      isCoverageVerified: params.isCoverageVerified,
      rowCount: parsed.totalRows,
      validRowCount: validCount,
      issueRowCount: errorIssueCount,
      importedBy: user.displayName,
      importedAt: now,
    };

    this.repo.runInTransaction(() => {
      this.repo.insertImportBatch(batchRecord);
      if (params.dataType === 'orders') {
        this.repo.insertOrderLines(batchId, parsed.orders);
      } else {
        this.repo.insertRefundEvents(batchId, parsed.refunds);
      }
      this.repo.insertParseIssues(batchId, shop.id, parsed.issues, now);
    });

    const snapshot = params.skipRecompute ? null : this.recomputeShop(shop.id, user.displayName);
    return {
      duplicate: false,
      message:
        errorIssueCount > 0
          ? `已入库 ${validCount} 条有效记录，另有 ${errorIssueCount} 条异常行进入待核对清单。`
          : `已成功入库 ${validCount} 条记录并完成重算。`,
      batch: batchRecord,
      detectedPiiHeaders: parsed.detectedPiiHeaders,
      issueCount: errorIssueCount,
      snapshot,
    };
  }

  /**
   * 重算单个店铺的巡检指标快照（经由 RuleRegistry 调度）：
   * - 指纹一致直接复用，避免生成冗余版本
   * - 补表导致结论变化时标为已修订，保留历史快照与人工记录
   */
  recomputeShop(shopId: string, actorName: string, ruleConfig?: Partial<RuleConfig>): SnapshotRecord {
    const shop = this.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');

    const persistedRules = this.getAnalysisRuleConfig();
    const mergedConfig: RuleConfig = {
      ...DEFAULT_RULE_CONFIG,
      minDenominator: persistedRules.minSampleDenom,
      minDeltaPctPoints: persistedRules.refundDeltaWarnPp,
      ...(ruleConfig ?? {}),
    };
    const batches = this.repo.listBatchesByShop(shopId, 'asc');
    // 窗口裁剪读取：利用 (shop_id, paid_at_utc) 复合索引仅加载有效计算窗口 + 14 天缓冲，避免大店铺全量扫表
    const maxCoverageEnd = this.repo.findLatestCoverageEndUtc(shopId);
    let orders;
    let refunds;
    if (maxCoverageEnd) {
      const lookbackDays = mergedConfig.batchDays * 2 + Math.ceil(mergedConfig.windowHours / 24) + 14;
      const sinceIso = new Date(Date.parse(maxCoverageEnd) - lookbackDays * 86400 * 1000).toISOString();
      orders = this.repo.listOrderLinesByShopSince(shopId, sinceIso);
      refunds = this.repo.listRefundEventsByShopSince(shopId, sinceIso);
    } else {
      orders = this.repo.listOrderLinesByShop(shopId);
      refunds = this.repo.listRefundEventsByShop(shopId);
    }
    const parseIssues = this.repo.listParseIssuesByShop(shopId, true);

    const result = this.ruleRegistry.evaluate(mergedConfig.ruleVersion, {
      shop,
      batches,
      orders,
      refunds,
      parseIssues,
      ruleConfig: mergedConfig,
    });

    const fingerprint = JSON.stringify({
      status: result.status,
      minDenominator: mergedConfig.minDenominator,
      minDeltaPctPoints: mergedConfig.minDeltaPctPoints,
      tCutoffUtc: result.tCutoffUtc,
      prevDenom: result.prevDenom,
      prevNumer: result.prevNumer,
      currDenom: result.currDenom,
      currNumer: result.currNumer,
      deltaPctPoints: result.deltaPctPoints,
      dataIssues: result.dataIssues.map((d) => d.code).sort(),
      batches: result.sourceBatchIds.slice().sort(),
    });

    const prevLatest = this.repo.findLatestSnapshot(shop.id, result.ruleVersion);
    if (prevLatest && prevLatest.fingerprint === fingerprint) {
      return prevLatest;
    }

    const now = new Date().toISOString();
    const snapshotId = `snap_${randomUUID().slice(0, 10)}`;
    const conclusionChanged =
      Boolean(prevLatest) &&
      (prevLatest!.status !== result.status ||
        prevLatest!.currNumer !== result.currNumer ||
        prevLatest!.currDenom !== result.currDenom ||
        prevLatest!.prevNumer !== result.prevNumer ||
        prevLatest!.prevDenom !== result.prevDenom);

    const nextSnapshot: SnapshotRecord = {
      id: snapshotId,
      shopId: shop.id,
      ruleVersion: result.ruleVersion,
      dataOrigin: result.dataOrigin,
      status: result.status,
      isTriggered: result.isTriggered,
      tCutoffUtc: result.tCutoffUtc,
      prevDenom: result.prevDenom,
      prevNumer: result.prevNumer,
      currDenom: result.currDenom,
      currNumer: result.currNumer,
      deltaPctPoints: result.deltaPctPoints,
      systemHint: result.systemHint,
      revisionNo: prevLatest ? prevLatest.revisionNo + 1 : 1,
      isLatest: true,
      isRevised: conclusionChanged,
      previousSnapshotId: prevLatest ? prevLatest.id : null,
      fingerprint,
      computedAt: now,
      result,
    };

    this.repo.runInTransaction(() => {
      if (prevLatest) {
        this.repo.markSnapshotsNotLatest(shop.id, result.ruleVersion);
      }
      this.repo.insertSnapshot(nextSnapshot);
      this.syncIssueForSnapshot({
        shop,
        snapshotId,
        result,
        prevLatest,
        conclusionChanged,
        actorName,
        now,
      });
    });

    return nextSnapshot;
  }

  private syncIssueForSnapshot(params: {
    shop: Shop;
    snapshotId: string;
    result: ShopInspectionResult;
    prevLatest: SnapshotRecord | null;
    conclusionChanged: boolean;
    actorName: string;
    now: string;
  }) {
    const { shop, snapshotId, result, prevLatest, conclusionChanged, actorName, now } = params;

    const targetKind: IssueKind | null =
      result.status === 'TRIGGERED'
        ? 'BUSINESS_ANOMALY'
        : result.status === 'DATA_ISSUE'
          ? 'DATA_PROBLEM'
          : null;

    const openIssues = this.repo.listOpenIssuesByShop(shop.id, result.ruleVersion);

    if (targetKind) {
      const matchingOpen = openIssues.find((i) => i.issueKind === targetKind);
      const title =
        targetKind === 'BUSINESS_ANOMALY'
          ? `${shop.name} · 168h 退款率异常（${result.currNumer}/${result.currDenom} 对 ${result.prevNumer}/${result.prevDenom}）`
          : `${shop.name} · 数据问题（${result.systemHint}）`;

      if (matchingOpen) {
        this.repo.updateIssueOnRetrigger({
          issueId: matchingOpen.id,
          title,
          latestSnapshotId: snapshotId,
          conclusionChanged,
          dataOrigin: result.dataOrigin,
          updatedAt: now,
        });

        const logMessage = conclusionChanged
          ? `补传/重算修订：结论由「${prevLatest?.systemHint ?? ''}」（${prevLatest?.currNumer}/${prevLatest?.currDenom}）更新为「${result.systemHint}」（${result.currNumer}/${result.currDenom}），已保留历史人工记录。`
          : `连续巡检再次触发本条规则（已合并至当前未关闭问题，避免重复派单）。`;

        this.repo.insertIssueLog({
          id: `log_${randomUUID().slice(0, 10)}`,
          issueId: matchingOpen.id,
          actionType: conclusionChanged ? 'SNAPSHOT_REVISED' : 'RE_TRIGGERED',
          actor: actorName,
          fromStatus: matchingOpen.status,
          toStatus: matchingOpen.status,
          message: logMessage,
          snapshotId,
          createdAt: now,
        });
      } else {
        const issueId = `iss_${randomUUID().slice(0, 10)}`;
        this.repo.insertIssue({
          id: issueId,
          shopId: shop.id,
          ruleVersion: result.ruleVersion,
          issueKind: targetKind,
          dataOrigin: result.dataOrigin,
          title,
          assignee: shop.ownerName,
          latestSnapshotId: snapshotId,
          isRevised: conclusionChanged,
          createdAt: now,
        });

        this.repo.insertIssueLog({
          id: `log_${randomUUID().slice(0, 10)}`,
          issueId,
          actionType: 'CREATED',
          actor: actorName,
          fromStatus: null,
          toStatus: 'pending',
          message: `系统生成巡检待核查项：${result.systemHint}`,
          snapshotId,
          createdAt: now,
        });
      }
    }

    // 补表或阈值调整后若原问题已解除：无人工操作则自动归档，有人工操作则保留状态并追加修订日志
    for (const oi of openIssues) {
      if (oi.issueKind === 'DATA_PROBLEM' && result.status !== 'DATA_ISSUE') {
        const hasHumanActivity = oi.status !== 'pending' || oi.note.trim() !== '';
        const nextStatus: IssueWorkflowStatus = hasHumanActivity ? oi.status : 'resolved';
        this.repo.updateIssueOnDataProblemCleared({
          issueId: oi.id,
          nextStatus,
          latestSnapshotId: snapshotId,
          updatedAt: now,
        });
        this.repo.insertIssueLog({
          id: `log_${randomUUID().slice(0, 10)}`,
          issueId: oi.id,
          actionType: 'SNAPSHOT_REVISED',
          actor: actorName,
          fromStatus: oi.status,
          toStatus: nextStatus,
          message: hasHumanActivity
            ? `补表后数据问题已解除，新快照结论：${result.systemHint}（已保留您的人工记录，请确认后关闭）。`
            : `补表后数据缺口已自动解除，新快照结论：${result.systemHint}。`,
          snapshotId,
          createdAt: now,
        });
      } else if (oi.issueKind === 'BUSINESS_ANOMALY' && result.status !== 'TRIGGERED') {
        const hasHumanActivity = oi.status !== 'pending' || oi.note.trim() !== '';
        const nextStatus: IssueWorkflowStatus = hasHumanActivity ? oi.status : 'resolved';
        this.repo.updateIssueOnDataProblemCleared({
          issueId: oi.id,
          nextStatus,
          latestSnapshotId: snapshotId,
          updatedAt: now,
        });
        this.repo.insertIssueLog({
          id: `log_${randomUUID().slice(0, 10)}`,
          issueId: oi.id,
          actionType: 'SNAPSHOT_REVISED',
          actor: actorName,
          fromStatus: oi.status,
          toStatus: nextStatus,
          message: hasHumanActivity
            ? `重算或阈值调整后未再触发异常，新快照结论：${result.systemHint}（已保留您的人工记录，请确认后关闭）。`
            : `重算或阈值调整后未再触发异常，已自动归档：${result.systemHint}。`,
          snapshotId,
          createdAt: now,
        });
      }
    }
  }

  /**
   * 每日清单：严格按当前登录用户的店铺权限范围过滤，分开展示“经营异常”与“数据问题”
   */
  getDailyChecklist(userId: string) {
    const user = this.getUser(userId);
    const shops = this.listShops(userId);

    const items = shops.map((shop) => {
      let latest = this.repo.findLatestSnapshot(shop.id);
      if (!latest) {
        latest = this.recomputeShop(shop.id, '系统自动初始化');
      }
      const openIssues = this.repo.listOpenIssuesByShop(shop.id);
      const lastImportAt = this.repo.findLatestImportAt(shop.id);
      const parseIssues = this.repo.listParseIssuesByShop(shop.id, true);

      return {
        shop,
        snapshot: {
          id: latest.id,
          ruleVersion: latest.ruleVersion,
          dataOrigin: latest.dataOrigin,
          status: latest.status,
          isTriggered: latest.isTriggered,
          tCutoffUtc: latest.tCutoffUtc,
          prevDenom: latest.prevDenom,
          prevNumer: latest.prevNumer,
          currDenom: latest.currDenom,
          currNumer: latest.currNumer,
          deltaPctPoints: latest.deltaPctPoints,
          systemHint: latest.systemHint,
          nextAction: latest.result.nextAction,
          revisionNo: latest.revisionNo,
          isRevised: latest.isRevised,
          prevRangeLocalLabel: latest.result.prevRangeLocalLabel,
          currRangeLocalLabel: latest.result.currRangeLocalLabel,
          observingRangeLocalLabel: latest.result.observingRangeLocalLabel,
          observingOrderCount: latest.result.observingOrderCount,
          statisticalCheck: latest.result.statisticalCheck,
          dataIssues: latest.result.dataIssues,
          currencyBreakdowns: latest.result.currencyBreakdowns,
          topSku: latest.result.skuBreakdowns[0] ?? null,
          computedAt: latest.computedAt,
        },
        lastImportAt,
        openIssues: openIssues.map((i) => ({
          id: i.id,
          issueKind: i.issueKind,
          status: i.status,
          title: i.title,
          assignee: i.assignee,
          note: i.note,
          triggerCount: i.triggerCount,
          isRevised: i.isRevised,
          updatedAt: i.updatedAt,
        })),
        unresolvedParseIssues: parseIssues.map((p) => ({
          id: p.id,
          batchId: p.batchId,
          dataType: p.dataType,
          sourceRowNo: p.sourceRowNo,
          code: p.code,
          severity: p.severity,
          message: p.message,
          rawSnippet: p.rawSnippet,
        })),
      };
    });

    const businessAnomalies = items.filter((i) => i.snapshot.status === 'TRIGGERED');
    const dataProblems = items.filter(
      (i) => i.snapshot.status === 'DATA_ISSUE' || i.unresolvedParseIssues.some((p) => p.severity === 'error'),
    );
    const normalOrLowSample = items.filter(
      (i) => i.snapshot.status === 'NORMAL' || i.snapshot.status === 'BELOW_MIN_SAMPLE',
    );

    const cutoffs = items
      .map((i) => i.snapshot.tCutoffUtc)
      .filter((x): x is string => Boolean(x))
      .sort();
    const importTimes = items
      .map((i) => i.lastImportAt)
      .filter((x): x is string => Boolean(x))
      .sort();

    const realShopCount = items.filter((i) => i.snapshot.dataOrigin === 'REAL').length;
    const demoShopCount = items.filter((i) => i.snapshot.dataOrigin === 'DEMO').length;

    return {
      user,
      ruleConfig: this.getAnalysisRuleConfig(),
      summary: {
        totalAuthorizedShops: items.length,
        comparableShopCount: items.filter((i) => i.snapshot.status !== 'DATA_ISSUE').length,
        businessAnomalyCount: businessAnomalies.length,
        dataProblemCount: dataProblems.length,
        openIssueCount: items.reduce((sum, i) => sum + i.openIssues.length, 0),
        latestCutoffUtc: cutoffs.length > 0 ? cutoffs[cutoffs.length - 1] : null,
        lastImportAt: importTimes.length > 0 ? importTimes[importTimes.length - 1] : null,
        realShopCount,
        demoShopCount,
        realBusinessAcceptanceStatus: realShopCount > 0 ? 'HAS_REAL_IMPORT_PENDING_REVIEW' : 'DEMO_ONLY_UNVERIFIED',
      },
      businessAnomalies,
      dataProblems,
      normalOrLowSample,
      allItems: items,
    };
  }

  /**
   * 店铺证据下钻（店铺 -> SKU -> 去标识化子订单 + 历史修订版本 + 人工处理记录）
   */
  getShopDrilldown(userId: string, shopId: string) {
    this.assertShopAccess(userId, shopId);

    const shop = this.repo.findShopById(shopId);
    if (!shop) throw new NotFoundError('店铺不存在');

    let latest = this.repo.findLatestSnapshot(shopId);
    if (!latest) {
      latest = this.recomputeShop(shopId, '系统自动初始化');
    }

    return {
      shop,
      latestSnapshot: latest,
      snapshotHistory: this.repo.listSnapshotHistory(shopId, 10),
      batches: this.repo.listBatchesByShop(shopId, 'desc'),
      issues: this.repo.listIssuesWithLogsByShop(shopId),
      parseIssues: this.repo.listParseIssuesByShop(shopId, false),
    };
  }

  updateIssue(userId: string, issueId: string, payload: UpdateIssueInput) {
    const issue = this.repo.findIssueById(issueId);
    if (!issue) throw new NotFoundError('问题记录不存在');

    const user = this.assertShopAccess(userId, issue.shopId);

    const oldStatus = issue.status;
    const nextStatus = payload.status ?? oldStatus;
    const nextAssignee = payload.assignee?.trim() || issue.assignee;
    const nextNote = payload.note !== undefined ? payload.note : issue.note;
    const nextElapsed = payload.elapsedMinutes !== undefined ? payload.elapsedMinutes : issue.elapsedMinutes;
    const now = new Date().toISOString();

    this.repo.updateIssueByActor({
      issueId,
      status: nextStatus,
      assignee: nextAssignee,
      note: nextNote,
      elapsedMinutes: nextElapsed,
      updatedAt: now,
    });

    const msgParts: string[] = [];
    if (nextStatus !== oldStatus) {
      msgParts.push(`状态变更：${oldStatus} → ${nextStatus}`);
    }
    if (nextAssignee !== issue.assignee) {
      msgParts.push(`负责人调整为：${nextAssignee}`);
    }
    if (payload.note !== undefined && payload.note.trim()) {
      msgParts.push(`核查备注：${payload.note.trim()}`);
    }
    if (payload.elapsedMinutes !== undefined && payload.elapsedMinutes !== null) {
      msgParts.push(`本次核查耗时：${payload.elapsedMinutes} 分钟`);
    }

    this.repo.insertIssueLog({
      id: `log_${randomUUID().slice(0, 10)}`,
      issueId,
      actionType: nextStatus !== oldStatus ? 'STATUS_CHANGE' : 'NOTE_ADDED',
      actor: user.displayName,
      fromStatus: oldStatus,
      toStatus: nextStatus,
      message: msgParts.join('；') || '更新核查记录',
      snapshotId: issue.latestSnapshotId,
      createdAt: now,
    });

    return this.getShopDrilldown(userId, issue.shopId).issues.find((i) => i.id === issueId);
  }

  listTrialTimings(userId?: string) {
    if (userId) this.getUser(userId);
    return this.repo.listTrialTimings();
  }

  addTrialTiming(userId: string, payload: AddTrialTimingInput) {
    this.getUser(userId);
    const id = `tm_${randomUUID().slice(0, 8)}`;
    const total = Number((payload.exportMinutes + payload.checkMinutes + payload.recordMinutes).toFixed(1));
    const record = {
      id,
      workDate: payload.workDate,
      operatorName: payload.operatorName,
      shopScope: payload.shopScope,
      mode: payload.mode,
      exportMinutes: payload.exportMinutes,
      checkMinutes: payload.checkMinutes,
      recordMinutes: payload.recordMinutes,
      totalMinutes: total,
      baselineMinutes: payload.baselineMinutes ?? null,
      anomalyVerified: payload.anomalyVerified,
      note: payload.note ?? '',
      createdAt: new Date().toISOString(),
    };
    this.repo.insertTrialTiming(record);
    return record;
  }

  getPlatformCatalogWithChecks(userId?: string) {
    if (userId) this.getUser(userId);
    const savedNotes = this.repo.listPlatformCheckNotes();
    const savedMap = new Map(savedNotes.map((n) => [n.platformId, n]));

    const entries = PLATFORM_CATALOG.map((p: PlatformCatalogEntry) => {
      const s = savedMap.get(p.id);
      const connector = this.connectorRegistry.describe(p.id);
      return {
        ...p,
        companyInUse: s ? s.companyInUse : false,
        erpCovered: s ? s.erpCovered : '',
        ownerName: s ? s.ownerName : '',
        liveVerifiedShops: s ? s.liveVerifiedShops : p.defaultLiveVerifiedShopCount,
        connectorMode: connector.mode,
        isLiveReady: connector.isLiveReady,
        fiveStage: s
          ? {
              accessible: s.accessible,
              readableOrders: s.readableOrders,
              readableAfterSales: s.readableAfterSales,
              computable168hRate: s.computable168hRate,
              sustainableSync: s.sustainableSync,
            }
          : p.defaultFiveStage,
        note: s ? s.note : '',
        updatedAt: s ? s.updatedAt : null,
      };
    });

    const totalLiveVerifiedShops = entries.reduce((sum, e) => sum + e.liveVerifiedShops, 0);
    return {
      totalCandidatePlatforms: entries.filter((e) => e.category !== 'ERP_BRIDGE').length,
      totalLiveVerifiedShops,
      registeredConnectors: this.connectorRegistry.listRegisteredIds().length,
      entries,
    };
  }

  updatePlatformCheck(userId: string, platformId: string, payload: UpdatePlatformCheckInput) {
    this.assertManager(userId, '维护平台接入与五级验收状态');
    const existsInCatalog = PLATFORM_CATALOG.some((p) => p.id === platformId);
    if (!existsInCatalog) {
      return undefined;
    }
    this.repo.upsertPlatformCheckNote(platformId, payload, new Date().toISOString());
    return this.getPlatformCatalogWithChecks(userId).entries.find((e) => e.id === platformId);
  }

  // ─── 中国区 6 大电商平台 OAuth 授权中心与千牛工作台同步（委托至 DomesticOAuthService） ───

  listDomesticPlatforms(userId: string) {
    return this.domesticOAuth.listDomesticPlatforms(userId);
  }

  saveDomesticOAuthApp(
    userId: string,
    platform: DomesticPlatformId,
    payload: {
      appKey?: string;
      appSecret?: string;
      redirectUri?: string;
      scope?: string;
      serviceId?: string;
      grantMode?: OAuthGrantMode;
    },
  ) {
    return this.domesticOAuth.saveDomesticOAuthApp(userId, platform, payload);
  }

  createDomesticAuthorizeUrl(
    userId: string,
    shopId: string,
    options?: { externalShopId?: string; baseOrigin?: string },
  ) {
    return this.domesticOAuth.createDomesticAuthorizeUrl(userId, shopId, options);
  }

  handleDomesticOAuthCallback(
    platform: DomesticPlatformId,
    query: { code?: string; state?: string; error?: string; errorDescription?: string },
    fetchImpl?: FetchLike,
    baseOrigin?: string,
  ) {
    return this.domesticOAuth.handleDomesticOAuthCallback(platform, query, fetchImpl, baseOrigin);
  }

  exchangeDomesticOAuthManual(
    userId: string,
    shopId: string,
    payload: { code?: string; externalShopId?: string },
    fetchImpl?: FetchLike,
    baseOrigin?: string,
  ) {
    return this.domesticOAuth.exchangeDomesticOAuthManual(userId, shopId, payload, fetchImpl, baseOrigin);
  }

  refreshDomesticShopToken(userId: string, shopId: string, fetchImpl?: FetchLike) {
    return this.domesticOAuth.refreshDomesticShopToken(userId, shopId, fetchImpl);
  }

  revokeDomesticShopAuth(userId: string, shopId: string) {
    return this.domesticOAuth.revokeDomesticShopAuth(userId, shopId);
  }

  getMaskedDomesticCredentials(userId: string, shopId: string) {
    return this.domesticOAuth.getMaskedDomesticCredentials(userId, shopId);
  }

  saveDomesticCredentials(
    userId: string,
    shopId: string,
    platform: DomesticPlatformId,
    creds: DomesticCredentials & { refreshToken?: string },
  ) {
    return this.domesticOAuth.saveDomesticCredentials(userId, shopId, platform, creds);
  }

  testDomesticShopConnection(
    userId: string,
    payload: {
      platform: DomesticPlatformId;
      shopId?: string;
      mode: 'DRY_RUN_SIGN' | 'LIVE_CALL';
      credsOverride?: Partial<DomesticCredentials>;
    },
  ) {
    return this.domesticOAuth.testDomesticShopConnection(userId, payload);
  }

  syncDomesticShopData(
    userId: string,
    shopId: string,
    params: {
      mode: 'LIVE' | 'CONTRACT_MOCK';
      coverageStartUtc?: string;
      coverageEndUtc?: string;
      taobaoStrategy?: TaobaoFetchStrategy;
      includeQianniuWorkflowStates?: boolean;
    },
    fetchImpl?: FetchLike,
  ) {
    return this.domesticOAuth.syncDomesticShopData(userId, shopId, params, fetchImpl);
  }

  getQianniuOverview(userId: string) {
    return this.domesticOAuth.getQianniuOverview(userId);
  }

  getQianniuFieldMap() {
    return this.domesticOAuth.getQianniuFieldMap();
  }

  getDomesticOverview(userId: string, platformFilter?: DomesticPlatformId) {
    return this.domesticOAuth.getDomesticOverview(userId, platformFilter);
  }

  resetShopRetryState(userId: string, shopId: string) {
    return this.domesticOAuth.resetShopRetryState(userId, shopId);
  }

  // ─── 自动采集调度（启动 / 打开 / 每日早 8 点）与 1 小时冷却防抖 ───

  startAutoCollectScheduler(options?: { runOnStart?: boolean; onLog?: (msg: string) => void }): void {
    this.autoCollect.startScheduler(options);
  }

  stopAutoCollectScheduler(): void {
    this.autoCollect.stopScheduler();
  }

  private scopeAutoCollectRunForUser(run: AutoCollectRunRow, user: UserAccount): AutoCollectRunRow {
    if (user.role === 'MANAGER') return run;
    const allowed = new Set(user.authorizedShopIds);
    const shopResults = run.shopResults.filter((s) => allowed.has(s.shopId));
    const analysis = run.analysis
      ? (() => {
          const scopedInsights = run.analysis.insights.filter((ins) => !ins.shopId || allowed.has(ins.shopId));
          const scopedTasks = run.analysis.tasks.filter((t) => !t.shopId || allowed.has(t.shopId));
          const scopedDecomps = run.analysis.mixRateDecompositions?.filter((d) => allowed.has(d.shopId));
          const topRef = run.analysis.summary.refundConcentrationTopShop;
          const scopedTopRef = topRef && allowed.has(topRef.shopId) ? topRef : null;
          const liveSyncedShops = shopResults.filter((s) => s.collectStatus === 'SYNCED_LIVE').length;
          return {
            ...run.analysis,
            summary: {
              ...run.analysis.summary,
              totalShops: shopResults.length,
              liveSyncedShops,
              localAnalyzedShops: shopResults.length - liveSyncedShops,
              criticalCount: scopedInsights.filter((i) => i.level === 'critical').length,
              warningCount: scopedInsights.filter((i) => i.level === 'warning').length,
              infoCount: scopedInsights.filter((i) => i.level === 'info').length,
              refundConcentrationTopShop: scopedTopRef,
            },
            mixRateDecompositions: scopedDecomps,
            insights: scopedInsights,
            tasks: scopedTasks,
          };
        })()
      : null;
    const summaryMessage =
      run.status === 'SKIPPED_COOLDOWN'
        ? run.summaryMessage
        : analysis
          ? `已授权 ${shopResults.length} 家店（实连 ${analysis.summary.liveSyncedShops} 家，本地分析 ${analysis.summary.localAnalyzedShops} 家）；严重 ${analysis.summary.criticalCount} 项、注意 ${analysis.summary.warningCount} 项、待办 ${analysis.tasks.length} 条。`
          : run.summaryMessage;
    return { ...run, summaryMessage, shopResults, analysis };
  }

  getAutoCollectStatus(userId: string): AutoCollectStatus {
    const user = this.getUser(userId);
    const status = this.autoCollect.getStatus();
    return {
      ...status,
      latestRun: status.latestRun ? this.scopeAutoCollectRunForUser(status.latestRun, user) : null,
      lastEffectiveRun: status.lastEffectiveRun
        ? this.scopeAutoCollectRunForUser(status.lastEffectiveRun, user)
        : null,
      recentRuns: status.recentRuns.map((r) => this.scopeAutoCollectRunForUser(r, user)),
    };
  }

  async triggerAutoCollect(
    userId: string,
    triggerType: AutoCollectTrigger = 'MANUAL',
    options?: { force?: boolean },
  ): Promise<{ run: AutoCollectRunRow; skipped: boolean; status: AutoCollectStatus }> {
    const user = this.getUser(userId);
    if (options?.force && user.role !== 'MANAGER') {
      throw new ForbiddenError('越权拦截：仅运营负责人可忽略 1 小时冷却强制触发采集。');
    }
    const { run, skipped } = await this.autoCollect.trigger(triggerType, options);
    return {
      run: this.scopeAutoCollectRunForUser(run, user),
      skipped,
      status: this.getAutoCollectStatus(userId),
    };
  }

  // ─── 可配置确定性分析规则 & Kitagawa 分解 ───

  private static readonly RULE_CONFIG_KEY = 'analysis_rule_config_v1';
  private static readonly LOCAL_AI_CONFIG_KEY = 'local_ai_config_v1';

  getAnalysisRuleConfig(): AnalysisRuleConfig {
    const saved = this.repo.getSettingJson<Partial<AnalysisRuleConfig>>(InspectorService.RULE_CONFIG_KEY);
    return normalizeAnalysisRuleConfig(saved ?? DEFAULT_ANALYSIS_RULE_CONFIG);
  }

  updateAnalysisRuleConfig(userId: string, raw: Partial<AnalysisRuleConfig>): AnalysisRuleConfig {
    const manager = this.assertManager(userId, '修改分析规则阈值');
    const next = normalizeAnalysisRuleConfig({ ...this.getAnalysisRuleConfig(), ...raw });
    this.repo.setSettingJson(InspectorService.RULE_CONFIG_KEY, next, new Date().toISOString());

    // 联动重算全部活跃店铺快照，确保“每日巡检清单”“证据下钻”与“规则与 AI 分析”口径统一
    const activeShops = this.listShops(userId).filter((s) => s.isActive);
    const snapshotsByShop = new Map<string, SnapshotRecord>();
    for (const shop of activeShops) {
      const snap = this.recomputeShop(shop.id, `${manager.displayName}（规则阈值调整）`, {
        minDenominator: next.minSampleDenom,
        minDeltaPctPoints: next.refundDeltaWarnPp,
      });
      snapshotsByShop.set(shop.id, snap);
    }

    // 若存在历史有效自动采集记录，原位刷新其多维诊断分析结果（不重置 1 小时冷却计时）
    const lastEffective = this.repo.findLastEffectiveAutoCollectRun();
    if (lastEffective) {
      const prevResultByShop = new Map(lastEffective.shopResults.map((r) => [r.shopId, r]));
      const updatedShopResults = activeShops.map((shop) => {
        const prev = prevResultByShop.get(shop.id);
        const snap = snapshotsByShop.get(shop.id)!;
        if (prev) {
          return {
            ...prev,
            recomputedStatus: snap.status,
            dataOrigin: snap.dataOrigin,
          };
        }
        return {
          shopId: shop.id,
          shopName: shop.name,
          platform: shop.platform,
          collectStatus: 'SKIPPED_UNBOUND' as const,
          message: '规则阈值更新后同步重算本地快照',
          ordersCount: 0,
          refundsCount: 0,
          recomputedStatus: snap.status,
          dataOrigin: snap.dataOrigin,
        };
      });
      const refreshedAnalysis = buildAutoCollectDiagnosis({
        repo: this.repo,
        shops: activeShops,
        shopResults: updatedShopResults,
        snapshotsByShop,
        now: new Date(),
        ruleConfig: next,
      });
      const liveSyncedCount = updatedShopResults.filter((r) => r.collectStatus === 'SYNCED_LIVE').length;
      const summaryMessage = `已处理 ${activeShops.length} 家店（实连拉取 ${liveSyncedCount} 家，本地分析 ${activeShops.length - liveSyncedCount} 家）；规则调整后诊断发现严重 ${refreshedAnalysis.summary.criticalCount} 项、注意 ${refreshedAnalysis.summary.warningCount} 项、待办建议 ${refreshedAnalysis.tasks.length} 条。`;
      this.repo.updateAutoCollectRunAnalysis({
        runId: lastEffective.id,
        analysis: refreshedAnalysis,
        shopResults: updatedShopResults,
        summaryMessage,
      });
    }

    return next;
  }

  evaluateRulesOnDemand(userId: string): AutoCollectAnalysis {
    const user = this.getUser(userId);
    const shops = this.listShops(userId).filter((s) => s.isActive);
    const snapshotsByShop = new Map<string, SnapshotRecord>();
    const shopResults = shops.map((shop) => {
      const snap = this.repo.findLatestSnapshot(shop.id) ?? this.recomputeShop(shop.id, user.displayName);
      snapshotsByShop.set(shop.id, snap);
      return {
        shopId: shop.id,
        shopName: shop.name,
        platform: shop.platform,
        collectStatus: 'SKIPPED_UNBOUND' as const,
        message: '按当前规则配置实时评估',
        ordersCount: 0,
        refundsCount: 0,
        recomputedStatus: snap.status,
        dataOrigin: snap.dataOrigin,
      };
    });

    return buildAutoCollectDiagnosis({
      repo: this.repo,
      shops,
      shopResults,
      snapshotsByShop,
      now: new Date(),
      ruleConfig: this.getAnalysisRuleConfig(),
    });
  }

  // ─── GitHub Skill 与外部本地部署 AI 特殊分析 ───

  listRegisteredSkills() {
    return listRegisteredSkillsWithStatus();
  }

  private getLocalAiConfigRaw(): LocalAiConfig {
    const saved = this.repo.getSettingJson<Partial<LocalAiConfig>>(InspectorService.LOCAL_AI_CONFIG_KEY);
    return normalizeLocalAiConfig(saved ?? DEFAULT_LOCAL_AI_CONFIG, DEFAULT_LOCAL_AI_CONFIG);
  }

  getLocalAiConfigMasked(userId: string): LocalAiConfigMasked {
    this.getUser(userId);
    return maskLocalAiConfig(this.getLocalAiConfigRaw());
  }

  updateLocalAiConfig(userId: string, raw: Partial<LocalAiConfig>): LocalAiConfigMasked {
    this.assertManager(userId, '修改本地 AI 接入配置');
    const current = this.getLocalAiConfigRaw();
    const next = normalizeLocalAiConfig(raw, current);
    this.repo.setSettingJson(InspectorService.LOCAL_AI_CONFIG_KEY, next, new Date().toISOString());
    return maskLocalAiConfig(next);
  }

  async testLocalAi(userId: string, override?: Partial<LocalAiConfig>, fetchImpl?: FetchFn) {
    this.getUser(userId);
    const merged = normalizeLocalAiConfig(override ?? {}, this.getLocalAiConfigRaw());
    return testLocalAiConnection(merged, fetchImpl);
  }

  previewLocalAiPrompt(
    userId: string,
    options?: { focusQuestion?: string; skillIds?: LocalAiSkillId[] },
  ) {
    const analysis = this.evaluateRulesOnDemand(userId);
    const cfg = this.getLocalAiConfigRaw();
    const skillIds =
      options?.skillIds && options.skillIds.length > 0 ? options.skillIds : cfg.skillIds;
    return {
      ...buildSkillDrivenPrompts(analysis, skillIds, options?.focusQuestion),
      skillIds,
      dataMode: analysis.dataMode,
      piiGuarantee: '仅包含脱敏聚合指标、SKU 统计、Kitagawa 分解结果与规则命中记录，零买家 PII。',
    };
  }

  async runLocalAiAnalysis(
    userId: string,
    options?: { focusQuestion?: string; skillIds?: LocalAiSkillId[]; fetchImpl?: FetchFn },
  ): Promise<{ record: LocalAiAnalysisRecord; analysis: AutoCollectAnalysis }> {
    const analysis = this.evaluateRulesOnDemand(userId);
    const cfg = this.getLocalAiConfigRaw();
    const runCfg: LocalAiConfig =
      options?.skillIds && options.skillIds.length > 0
        ? normalizeLocalAiConfig({ skillIds: options.skillIds }, cfg)
        : cfg;
    const record: LocalAiAnalysisRecord = {
      ...(await runLocalAiSpecialAnalysis(runCfg, analysis, {
        focusQuestion: options?.focusQuestion,
        fetchImpl: options?.fetchImpl,
      })),
      createdByUserId: userId,
    };
    this.repo.insertLocalAiAnalysis(record);
    return { record, analysis };
  }

  listLocalAiAnalyses(userId: string, limit = 15): LocalAiAnalysisRecord[] {
    const user = this.getUser(userId);
    // 负责人可看全局分析历史；单店运营仅可见自己发起的分析，避免越权透出其他店铺结论
    return user.role === 'MANAGER'
      ? this.repo.listLocalAiAnalyses(limit)
      : this.repo.listLocalAiAnalyses(limit, user.id);
  }
}
