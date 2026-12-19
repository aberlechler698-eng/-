import { describe, expect, it } from 'vitest';
import { OrderLine, RefundEvent } from '@inspector/core-engine';
import { openDatabase } from '../src/db.js';
import { SqliteInspectorRepository } from '../src/storage/sqlite-repository.js';
import { AutoCollectService } from '../src/services/auto-collect-service.js';
import { InspectorService } from '../src/service.js';

describe('SQLite 50,000 行性能基准与自动续期退避重试验证', () => {
  it('50,000 行历史订单下，时间窗裁剪查询仅加载最近窗口并保持毫秒~秒级完成', () => {
    const db = openDatabase(':memory:');
    const repo = new SqliteInspectorRepository(db);
    const service = new InspectorService(repo);
    service.resetAndSeedSection01Demo();
    const shop = service.createShop('admin', {
      code: 'PERF-50K',
      name: '性能压测大店',
      platform: 'taobao',
      site: 'CN',
      reportTimezone: 'Asia/Shanghai',
      defaultCurrency: 'CNY',
      ownerName: '压测',
      dataSourceType: 'PLATFORM_API',
    });
    // 但确保 admin 已授权
    const totalRows = 50_000;
    const recentRows = 600;
    const batchId = 'b_perf_50k';
    const coverageStartUtc = '2025-01-01T00:00:00.000Z';
    const coverageEndUtc = '2026-12-22T00:00:00.000Z';

    const orders: OrderLine[] = [];
    const oldStartMs = Date.parse('2025-02-01T00:00:00.000Z');
    const recentStartMs = Date.parse('2026-12-01T08:00:00.000Z');
    for (let i = 0; i < totalRows; i++) {
      const isRecent = i >= totalRows - recentRows;
      const paidMs = isRecent
        ? recentStartMs + (i % 14) * 86400 * 1000
        : oldStartMs + (i % 300) * 86400 * 1000;
      const paidIso = new Date(paidMs).toISOString();
      orders.push({
        shopId: shop.id,
        platform: 'taobao',
        site: 'CN',
        orderId: `ORD-${i}`,
        subOrderId: `SUB-${i}`,
        sku: isRecent ? 'SKU-HOT' : 'SKU-OLD',
        productName: isRecent ? '近期热卖品' : '历史商品',
        paidAtRaw: paidIso,
        paidAtUtc: paidIso,
        sourceTimezone: 'Asia/Shanghai',
        paymentStatus: 'paid',
        isPaid: true,
        amount: 99,
        currency: 'CNY',
        batchId,
        sourceRowNo: i + 2,
        dataOrigin: 'DEMO',
      });
    }

    const refunds: RefundEvent[] = [];
    for (let i = 0; i < 2500; i++) {
      const isRecent = i < 20;
      const refIso = new Date(
        isRecent ? recentStartMs + 2 * 86400 * 1000 : oldStartMs + (i % 300) * 86400 * 1000,
      ).toISOString();
      refunds.push({
        shopId: shop.id,
        platform: 'taobao',
        site: 'CN',
        orderId: `ORD-${totalRows - 1 - i}`,
        subOrderId: `SUB-${totalRows - 1 - i}`,
        refundId: `RF-${i}`,
        refundStatusRaw: 'SUCCESS',
        refundOutcome: 'SUCCEEDED',
        refundSuccessAtRaw: refIso,
        refundSuccessAtUtc: refIso,
        sourceTimezone: 'Asia/Shanghai',
        refundAmount: 99,
        currency: 'CNY',
        refundReason: '压测样本',
        isPartial: false,
        isShippingOnly: false,
        batchId: 'b_perf_rf',
        sourceRowNo: i + 2,
        dataOrigin: 'DEMO',
      });
    }

    const tWrite0 = Date.now();
    repo.runInTransaction(() => {
      repo.insertImportBatch({
        id: batchId,
        shopId: shop.id,
        dataType: 'orders',
        sourceType: 'PLATFORM_API',
        dataOrigin: 'DEMO',
        fileName: 'perf_50k_orders',
        fileHash: 'perf_hash_ord',
        coverageStartUtc,
        coverageEndUtc,
        isCoverageVerified: true,
        rowCount: orders.length,
        validRowCount: orders.length,
        issueRowCount: 0,
        importedBy: 'perf',
        importedAt: coverageEndUtc,
      });
      repo.insertOrderLines(batchId, orders);
      repo.insertImportBatch({
        id: 'b_perf_rf',
        shopId: shop.id,
        dataType: 'refunds',
        sourceType: 'PLATFORM_API',
        dataOrigin: 'DEMO',
        fileName: 'perf_rf',
        fileHash: 'perf_hash_rf',
        coverageStartUtc,
        coverageEndUtc,
        isCoverageVerified: true,
        rowCount: refunds.length,
        validRowCount: refunds.length,
        issueRowCount: 0,
        importedBy: 'perf',
        importedAt: coverageEndUtc,
      });
      repo.insertRefundEvents('b_perf_rf', refunds);
    });
    const writeMs = Date.now() - tWrite0;

    // 验证复合索引裁剪确实生效（远小于 50,000 行）
    const tQuery0 = Date.now();
    const trimmedOrders = repo.listOrderLinesByShopSince(shop.id, '2026-11-17T00:00:00.000Z');
    const queryMs = Date.now() - tQuery0;
    expect(trimmedOrders.length).toBe(recentRows);

    const tRecomp0 = Date.now();
    const snap = service.recomputeShop(shop.id, 'perf');
    const recompMs = Date.now() - tRecomp0;

    expect(snap).toBeDefined();
    expect(snap.currDenom + snap.prevDenom).toBeGreaterThanOrEqual(recentRows - 50);
    console.info(`[PERF 50k] write=${writeMs}ms, windowedQuery(${trimmedOrders.length} rows)=${queryMs}ms, recompute=${recompMs}ms`);
    // 确保写入、窗口查询与重算都在合理耗时内完成
    expect(writeMs).toBeLessThan(15000);
    expect(queryMs).toBeLessThan(1000);
    expect(recompMs).toBeLessThan(3000);
  });

  it('AutoCollectService 能够自动续期临期 Token，并在连续失败时执行指数退避与熔断暂停', async () => {
    const db = openDatabase(':memory:');
    const repo = new SqliteInspectorRepository(db);
    const service = new InspectorService(repo);
    service.resetAndSeedSection01Demo();

    let nowMs = Date.parse('2026-12-22T00:00:00.000Z');
    // 为淘宝 A 店写入 1 小时内即将过期（进入 6h 续期窗口）的凭据
    service.saveDomesticCredentials('admin', 'shop_a', 'taobao', {
      appKey: 'ak',
      appSecret: 'as',
      accessToken: 'at_old',
      refreshToken: 'rt_ok',
    });
    const credRow = repo.findShopApiCredential('shop_a')!;
    repo.upsertShopApiCredential({
      ...credRow,
      authStatus: 'AUTHORIZED',
      expiresAtUtc: new Date(nowMs + 30 * 60 * 1000).toISOString(),
    });

    let refreshedCount = 0;
    let shouldFailSync = true;
    const auto = new AutoCollectService({
      repo,
      listAllShops: () => service.listShops('admin').filter((s) => s.id === 'shop_a'),
      recomputeShop: (sid, actor) => service.recomputeShop(sid, actor),
      refreshDomesticToken: async (sid) => {
        refreshedCount += 1;
        const row = repo.findShopApiCredential(sid)!;
        repo.upsertShopApiCredential({
          ...row,
          authStatus: 'AUTHORIZED',
          expiresAtUtc: new Date(nowMs + 24 * 3600 * 1000).toISOString(),
        });
      },
      hasRefreshToken: () => true,
      syncDomesticLive: async () => {
        if (shouldFailSync) throw new Error('网关 503 临时抖动');
        return {
          ordersCount: 10,
          refundsCount: 1,
          snapshot: service.recomputeShop('shop_a', 'test'),
        };
      },
      maxConsecutiveFailures: 2,
      baseBackoffSec: 60,
      cooldownMs: 0,
      nowFn: () => new Date(nowMs),
    });

    // 第 1 次触发：自动续期成功 + 同步失败 → 进入退避（consecutiveFailures=1）
    await auto.trigger('DAILY_0800', { force: true });
    expect(refreshedCount).toBe(1);
    let st = repo.findShopSyncState('shop_a')!;
    expect(st.consecutiveFailures).toBe(1);
    expect(st.retryPaused).toBe(false);
    expect(st.lastTokenRefreshStatus).toBe('REFRESHED_OK');
    expect(st.nextRetryAtUtc).not.toBeNull();

    // 退避未到期前（+10s）：自动跳过实连
    nowMs += 10 * 1000;
    const skippedRun = await auto.trigger('DAILY_0800', { force: true });
    expect(skippedRun.run.shopResults[0].message).toContain('退避等待窗口');

    // 超过退避时间（+120s）再失败第 2 次 → 触发暂停（retryPaused=true）
    nowMs += 120 * 1000;
    await auto.trigger('DAILY_0800', { force: true });
    st = repo.findShopSyncState('shop_a')!;
    expect(st.consecutiveFailures).toBe(2);
    expect(st.retryPaused).toBe(true);

    // 恢复正常后，手动触发可穿透暂停并清零失败计数
    shouldFailSync = false;
    await auto.trigger('MANUAL', { force: true });
    st = repo.findShopSyncState('shop_a')!;
    expect(st.consecutiveFailures).toBe(0);
    expect(st.retryPaused).toBe(false);
    expect(st.lastSuccessAtUtc).not.toBeNull();
  });
});
