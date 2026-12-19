import { randomUUID } from 'node:crypto';
import { Shop } from '@inspector/core-engine';
import {
  DOMESTIC_PLATFORM_SPECS,
  DomesticPlatformId,
  evaluateTokenRefreshDecision,
  PLATFORM_TOKEN_REFRESH_POLICIES,
  PlatformTokenRefreshPolicy,
} from '@inspector/platform-adapters';
import { InspectorRepository } from '../storage/repository.js';
import {
  AnalysisRuleConfig,
  AutoCollectRunRow,
  AutoCollectShopResult,
  AutoCollectTrigger,
  ShopSyncStateRow,
  SnapshotRecord,
} from '../types.js';
import { buildAutoCollectDiagnosis } from './auto-diagnosis.js';

export const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000; // 1 小时
export const DEFAULT_MAX_CONSECUTIVE_FAILURES = 5;
export const DEFAULT_BASE_BACKOFF_SEC = 60;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000; // UTC+8 无夏令时
const DAY_MS = 24 * 60 * 60 * 1000;
const DOMESTIC_IDS = new Set<string>(DOMESTIC_PLATFORM_SPECS.map((s) => s.id));

/**
 * 计算下一次北京时间指定整点（默认每天 08:00:00）对应的 UTC 时间。
 * 若当前时间刚好等于或已过今日 08:00:00，则顺延至明日 08:00:00。
 */
export function computeNextBeijingDailyUtc(now: Date, hourBeijing = 8, minuteBeijing = 0): Date {
  const shifted = new Date(now.getTime() + BEIJING_OFFSET_MS);
  const targetShifted = new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
      hourBeijing,
      minuteBeijing,
      0,
      0,
    ),
  );
  if (targetShifted.getTime() <= shifted.getTime()) {
    targetShifted.setUTCDate(targetShifted.getUTCDate() + 1);
  }
  return new Date(targetShifted.getTime() - BEIJING_OFFSET_MS);
}

export interface AutoCollectServiceDeps {
  repo: InspectorRepository;
  listAllShops: () => Shop[];
  recomputeShop: (shopId: string, actorName: string) => SnapshotRecord;
  syncDomesticLive: (shopId: string) => Promise<{
    ordersCount: number;
    refundsCount: number;
    duplicateOrders?: boolean;
    duplicateRefunds?: boolean;
    snapshot: SnapshotRecord;
  }>;
  /** 可选自动续期回调（按各平台官方刷新窗口自动触发） */
  refreshDomesticToken?: (shopId: string) => Promise<unknown>;
  hasRefreshToken?: (shopId: string) => boolean;
  maxConsecutiveFailures?: number;
  baseBackoffSec?: number;
  cooldownMs?: number;
  scheduleHourBeijing?: number;
  nowFn?: () => Date;
  getRuleConfig?: () => AnalysisRuleConfig;
}

export interface AutoCollectStatus {
  cooldownMs: number;
  scheduleLabel: string;
  schedulerRunning: boolean;
  isRunningNow: boolean;
  nextScheduledAtUtc: string;
  lastEffectiveRunAtUtc: string | null;
  cooldownRemainingMs: number;
  canRunNow: boolean;
  latestRun: AutoCollectRunRow | null;
  lastEffectiveRun: AutoCollectRunRow | null;
  recentRuns: AutoCollectRunRow[];
  tokenPolicies: Record<DomesticPlatformId, PlatformTokenRefreshPolicy>;
  shopSyncStates: ShopSyncStateRow[];
}

/**
 * 自动采集与多维分析调度服务：
 * - 启动时（STARTUP）或打开工作台时（APP_OPEN）触发一次采集与分析
 * - 每天北京时间 08:00（DAILY_0800）定时触发一次采集与分析
 * - 距离上次有效采集间隔不足 1 小时（cooldownMs）时自动跳过，避免重复打接口与重复计算
 */
export class AutoCollectService {
  private readonly cooldownMs: number;
  private readonly scheduleHourBeijing: number;
  private readonly nowFn: () => Date;
  private inFlight: Promise<AutoCollectRunRow> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private schedulerRunning = false;

  constructor(private readonly deps: AutoCollectServiceDeps) {
    this.cooldownMs = deps.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.scheduleHourBeijing = deps.scheduleHourBeijing ?? 8;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  private getCooldownInfo(now: Date): {
    lastEffective: AutoCollectRunRow | null;
    remainingMs: number;
  } {
    const lastEffective = this.deps.repo.findLastEffectiveAutoCollectRun();
    if (!lastEffective) return { lastEffective: null, remainingMs: 0 };
    const lastMs = Date.parse(lastEffective.finishedAtUtc);
    if (!Number.isFinite(lastMs)) return { lastEffective, remainingMs: 0 };
    const elapsed = now.getTime() - lastMs;
    const remainingMs = Math.max(0, this.cooldownMs - elapsed);
    return { lastEffective, remainingMs };
  }

  getStatus(limit = 15): AutoCollectStatus {
    const now = this.nowFn();
    const { lastEffective, remainingMs } = this.getCooldownInfo(now);
    const nextAt = computeNextBeijingDailyUtc(now, this.scheduleHourBeijing, 0);
    const recentRuns = this.deps.repo.listAutoCollectRuns(limit);
    const hourStr = String(this.scheduleHourBeijing).padStart(2, '0');
    return {
      cooldownMs: this.cooldownMs,
      scheduleLabel: `每天北京时间 ${hourStr}:00`,
      schedulerRunning: this.schedulerRunning,
      isRunningNow: Boolean(this.inFlight),
      nextScheduledAtUtc: nextAt.toISOString(),
      lastEffectiveRunAtUtc: lastEffective?.finishedAtUtc ?? null,
      cooldownRemainingMs: remainingMs,
      canRunNow: remainingMs === 0,
      latestRun: recentRuns[0] ?? null,
      lastEffectiveRun: lastEffective,
      recentRuns,
      tokenPolicies: PLATFORM_TOKEN_REFRESH_POLICIES,
      shopSyncStates: this.deps.repo.listShopSyncStates(),
    };
  }

  private computeNextRetryIso(nowMs: number, consecutiveFailures: number): string {
    const baseSec = this.deps.baseBackoffSec ?? DEFAULT_BASE_BACKOFF_SEC;
    const delaySec = Math.min(3600, baseSec * Math.pow(2, Math.max(0, consecutiveFailures - 1)));
    return new Date(nowMs + delaySec * 1000).toISOString();
  }

  /**
   * 执行一次“采集 → 重算 → 多维诊断”。
   * - 默认严格遵循 1 小时冷却：若距离上次有效采集不足 cooldownMs，则记录 SKIPPED_COOLDOWN 并立即返回。
   * - 同一时刻有采集在运行时直接复用当前 Promise，防止并发重入。
   */
  async trigger(
    triggerType: AutoCollectTrigger,
    options?: { force?: boolean },
  ): Promise<{ run: AutoCollectRunRow; skipped: boolean }> {
    if (this.inFlight) {
      const run = await this.inFlight;
      return { run, skipped: run.status === 'SKIPPED_COOLDOWN' };
    }

    const now = this.nowFn();
    const force = Boolean(options?.force);

    if (!force) {
      const { lastEffective, remainingMs } = this.getCooldownInfo(now);
      if (lastEffective && remainingMs > 0) {
        const remainMin = Math.ceil(remainingMs / 60000);
        const cooldownMin = Math.round(this.cooldownMs / 60000);
        const skippedRun: AutoCollectRunRow = {
          id: `ac_${randomUUID().slice(0, 10)}`,
          triggerType,
          status: 'SKIPPED_COOLDOWN',
          startedAtUtc: now.toISOString(),
          finishedAtUtc: now.toISOString(),
          durationMs: 0,
          summaryMessage: `距上次采集不足 ${cooldownMin} 分钟（还需等待约 ${remainMin} 分钟），已按冷却规则跳过重复采集。`,
          cooldownRemainingMs: remainingMs,
          shopResults: [],
          analysis: lastEffective.analysis,
        };
        this.deps.repo.insertAutoCollectRun(skippedRun);
        return { run: skippedRun, skipped: true };
      }
    }

    this.inFlight = this.executeRun(triggerType, now).finally(() => {
      this.inFlight = null;
    });
    const run = await this.inFlight;
    return { run, skipped: false };
  }

  private async executeRun(triggerType: AutoCollectTrigger, startDate: Date): Promise<AutoCollectRunRow> {
    const startMs = Date.now();
    const shops = this.deps.listAllShops().filter((s) => s.isActive);
    const credMap = new Map(this.deps.repo.listShopApiCredentials().map((c) => [c.shopId, c]));
    const shopResults: AutoCollectShopResult[] = [];
    const snapshotsByShop = new Map<string, SnapshotRecord>();

    let hasFailure = false;
    let liveSyncedCount = 0;

    const maxFailures = this.deps.maxConsecutiveFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES;

    for (const shop of shops) {
      const cred = credMap.get(shop.id);
      const prevSyncState = this.deps.repo.findShopSyncState(shop.id);
      const isDomestic = DOMESTIC_IDS.has(shop.platform);
      const nowIso = this.nowFn().toISOString();

      let canLiveSync = false;
      let skipStatus: AutoCollectShopResult['collectStatus'] = 'SKIPPED_UNBOUND';
      let skipReason = '未绑定 OAuth/API 凭据，仅对已有本地数据执行分析';
      let tokenRefreshNote = '';
      let lastTokenRefreshAtUtc = prevSyncState?.lastTokenRefreshAtUtc ?? null;
      let lastTokenRefreshStatus = prevSyncState?.lastTokenRefreshStatus ?? '';

      if (!isDomestic) {
        skipStatus = 'SKIPPED_UNSUPPORTED';
        skipReason = `平台 ${shop.platform} 当前走报表导入模式，已分析现有本地数据`;
      } else if (!cred || cred.authStatus === 'REVOKED' || cred.authStatus === 'UNBOUND') {
        skipStatus = 'SKIPPED_UNBOUND';
        skipReason = '未绑定有效授权凭据，已跳过实连拉单并分析现有数据';
      } else if (prevSyncState?.retryPaused && triggerType !== 'MANUAL') {
        skipStatus = 'FAILED';
        skipReason = `连续失败已达 ${prevSyncState.consecutiveFailures} 次已暂停自动重试（请核查后手动重试或重置退避）`;
      } else if (
        prevSyncState?.nextRetryAtUtc &&
        triggerType !== 'MANUAL' &&
        Date.parse(prevSyncState.nextRetryAtUtc) > startDate.getTime()
      ) {
        skipStatus = 'FAILED';
        skipReason = `处于指数退避等待窗口（下次重试：${prevSyncState.nextRetryAtUtc}），本次跳过实连`;
      } else {
        // 1. 按各平台官方刷新窗口自动续期检查
        const platformId = shop.platform as DomesticPlatformId;
        const hasRt = this.deps.hasRefreshToken ? this.deps.hasRefreshToken(shop.id) : true;
        const decision = evaluateTokenRefreshDecision({
          platform: platformId,
          authStatus: cred.authStatus,
          expiresAtUtc: cred.expiresAtUtc,
          refreshExpiresAtUtc: cred.refreshExpiresAtUtc,
          hasRefreshToken: hasRt,
          nowMs: startDate.getTime(),
        });

        if (decision.action === 'REFRESH_NOW' && this.deps.refreshDomesticToken) {
          try {
            await this.deps.refreshDomesticToken(shop.id);
            lastTokenRefreshAtUtc = nowIso;
            lastTokenRefreshStatus = 'REFRESHED_OK';
            tokenRefreshNote = `已自动续期令牌（${decision.reason}）；`;
            canLiveSync = true;
          } catch (refErr) {
            hasFailure = true;
            lastTokenRefreshAtUtc = nowIso;
            lastTokenRefreshStatus = 'REFRESH_FAILED';
            const msg = refErr instanceof Error ? refErr.message.slice(0, 160) : String(refErr);
            const fails = (prevSyncState?.consecutiveFailures ?? 0) + 1;
            const paused = fails >= maxFailures;
            this.deps.repo.upsertShopSyncState({
              shopId: shop.id,
              consecutiveFailures: fails,
              nextRetryAtUtc: paused ? null : this.computeNextRetryIso(startDate.getTime(), fails),
              retryPaused: paused,
              lastError: `自动续期失败：${msg}`,
              lastTokenRefreshAtUtc,
              lastTokenRefreshStatus,
              lastSuccessAtUtc: prevSyncState?.lastSuccessAtUtc ?? null,
              updatedAtUtc: nowIso,
            });
            skipStatus = 'FAILED';
            skipReason = `Token 自动续期失败（第 ${fails} 次）：${msg}${paused ? '，已暂停自动重试' : ''}`;
          }
        } else if (decision.action === 'REAUTH_REQUIRED') {
          skipStatus = 'SKIPPED_EXPIRED';
          skipReason = `${decision.reason}`;
          this.deps.repo.upsertShopSyncState({
            shopId: shop.id,
            consecutiveFailures: prevSyncState?.consecutiveFailures ?? 0,
            nextRetryAtUtc: null,
            retryPaused: true,
            lastError: decision.reason,
            lastTokenRefreshAtUtc,
            lastTokenRefreshStatus: 'REAUTH_REQUIRED',
            lastSuccessAtUtc: prevSyncState?.lastSuccessAtUtc ?? null,
            updatedAtUtc: nowIso,
          });
        } else if (cred.expiresAtUtc && Date.parse(cred.expiresAtUtc) <= startDate.getTime()) {
          skipStatus = 'SKIPPED_EXPIRED';
          skipReason = `授权令牌已过期（${cred.expiresAtUtc}），已跳过实连拉单并分析现有数据`;
        } else {
          canLiveSync = true;
        }
      }

      if (canLiveSync) {
        try {
          const res = await this.deps.syncDomesticLive(shop.id);
          liveSyncedCount += 1;
          snapshotsByShop.set(shop.id, res.snapshot);
          // 同步成功 → 清零退避计数
          this.deps.repo.upsertShopSyncState({
            shopId: shop.id,
            consecutiveFailures: 0,
            nextRetryAtUtc: null,
            retryPaused: false,
            lastError: '',
            lastTokenRefreshAtUtc,
            lastTokenRefreshStatus,
            lastSuccessAtUtc: nowIso,
            updatedAtUtc: nowIso,
          });
          shopResults.push({
            shopId: shop.id,
            shopName: shop.name,
            platform: shop.platform,
            collectStatus: 'SYNCED_LIVE',
            message: `${tokenRefreshNote}实连采集完成：订单 ${res.ordersCount} 条，退款 ${res.refundsCount} 条${res.duplicateOrders && res.duplicateRefunds ? '（内容无变化，已幂等跳过写入）' : ''}`,
            ordersCount: res.ordersCount,
            refundsCount: res.refundsCount,
            duplicateOrders: res.duplicateOrders,
            duplicateRefunds: res.duplicateRefunds,
            recomputedStatus: res.snapshot.status,
            dataOrigin: res.snapshot.dataOrigin,
          });
          continue;
        } catch (err) {
          hasFailure = true;
          const errMsg = err instanceof Error ? err.message.slice(0, 180) : String(err);
          const fails = (prevSyncState?.consecutiveFailures ?? 0) + 1;
          const paused = fails >= maxFailures;
          const nextRetry = paused ? null : this.computeNextRetryIso(startDate.getTime(), fails);
          this.deps.repo.upsertShopSyncState({
            shopId: shop.id,
            consecutiveFailures: fails,
            nextRetryAtUtc: nextRetry,
            retryPaused: paused,
            lastError: errMsg,
            lastTokenRefreshAtUtc,
            lastTokenRefreshStatus,
            lastSuccessAtUtc: prevSyncState?.lastSuccessAtUtc ?? null,
            updatedAtUtc: nowIso,
          });
          const snap = this.deps.recomputeShop(shop.id, '自动巡检调度');
          snapshotsByShop.set(shop.id, snap);
          shopResults.push({
            shopId: shop.id,
            shopName: shop.name,
            platform: shop.platform,
            collectStatus: 'FAILED',
            message: `${tokenRefreshNote}实连拉单失败（连续第 ${fails} 次）：${errMsg}${paused ? '，已暂停自动重试' : `，退避至 ${nextRetry}`}（已回退分析本地快照）`,
            ordersCount: 0,
            refundsCount: 0,
            recomputedStatus: snap.status,
            dataOrigin: snap.dataOrigin,
          });
          continue;
        }
      }

      const snap = this.deps.recomputeShop(shop.id, '自动巡检调度');
      snapshotsByShop.set(shop.id, snap);
      shopResults.push({
        shopId: shop.id,
        shopName: shop.name,
        platform: shop.platform,
        collectStatus: skipStatus,
        message: skipReason,
        ordersCount: 0,
        refundsCount: 0,
        recomputedStatus: snap.status,
        dataOrigin: snap.dataOrigin,
      });
    }

    const finishedDate = this.nowFn();
    const analysis = buildAutoCollectDiagnosis({
      repo: this.deps.repo,
      shops,
      shopResults,
      snapshotsByShop,
      now: finishedDate,
      ruleConfig: this.deps.getRuleConfig?.(),
    });

    const durationMs = Math.max(0, Date.now() - startMs);
    const status = hasFailure ? 'PARTIAL' : 'COMPLETED';
    const summaryMessage = `已处理 ${shops.length} 家店（实连拉取 ${liveSyncedCount} 家，本地分析 ${shops.length - liveSyncedCount} 家）；诊断发现严重 ${analysis.summary.criticalCount} 项、注意 ${analysis.summary.warningCount} 项、待办建议 ${analysis.tasks.length} 条。`;

    const run: AutoCollectRunRow = {
      id: `ac_${randomUUID().slice(0, 10)}`,
      triggerType,
      status,
      startedAtUtc: startDate.toISOString(),
      finishedAtUtc: finishedDate.toISOString(),
      durationMs,
      summaryMessage,
      cooldownRemainingMs: this.cooldownMs,
      shopResults,
      analysis,
    };

    this.deps.repo.insertAutoCollectRun(run);
    return run;
  }

  /**
   * 启动定时调度器：
   * - 每天北京时间指定整点（默认 08:00）触发一次 DAILY_0800 采集
   * - 若 runOnStart 为 true，立即异步触发一次 STARTUP 采集（受 1 小时冷却约束）
   */
  startScheduler(options?: { runOnStart?: boolean; onLog?: (msg: string) => void }): void {
    const log = options?.onLog ?? (() => {});
    if (!this.schedulerRunning) {
      this.schedulerRunning = true;
      this.scheduleNextDaily(log);
    }

    if (options?.runOnStart) {
      void this.trigger('STARTUP')
        .then(({ run, skipped }) => {
          log(
            skipped
              ? `[自动采集·启动跳过] ${run.summaryMessage}`
              : `[自动采集·启动完成] ${run.summaryMessage}`,
          );
        })
        .catch((err) => {
          log(`[自动采集·启动异常] ${err instanceof Error ? err.message : String(err)}`);
        });
    }
  }

  private scheduleNextDaily(log: (msg: string) => void): void {
    if (!this.schedulerRunning) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    const now = this.nowFn();
    const next = computeNextBeijingDailyUtc(now, this.scheduleHourBeijing, 0);
    // 防止超过 32 位 setTimeout 上限；正常一天 86400s 远小于上限
    const delayMs = Math.max(1000, Math.min(next.getTime() - now.getTime(), DAY_MS + 60_000));

    this.timer = setTimeout(() => {
      this.timer = null;
      void this.trigger('DAILY_0800')
        .then(({ run, skipped }) => {
          log(
            skipped
              ? `[自动采集·早${this.scheduleHourBeijing}点跳过] ${run.summaryMessage}`
              : `[自动采集·早${this.scheduleHourBeijing}点完成] ${run.summaryMessage}`,
          );
        })
        .catch((err) => {
          log(`[自动采集·定时异常] ${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => {
          if (this.schedulerRunning) {
            this.scheduleNextDaily(log);
          }
        });
    }, delayMs);

    // 避免定时器阻止进程正常退出
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stopScheduler(): void {
    this.schedulerRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
