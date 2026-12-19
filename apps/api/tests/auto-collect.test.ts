import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { ForbiddenError, InspectorService } from '../src/service.js';
import { computeNextBeijingDailyUtc } from '../src/services/auto-collect-service.js';

describe('自动采集调度（启动 / 打开 / 每日早 8 点 · 1 小时冷却）与多维诊断', () => {
  it('正确计算下一次北京时间 08:00:00（UTC+8 -> UTC 00:00:00）', () => {
    // 北京时间 07:30 -> UTC 23:30 前一天
    const before = new Date('2026-12-18T23:30:00.000Z');
    expect(computeNextBeijingDailyUtc(before, 8, 0).toISOString()).toBe('2026-12-19T00:00:00.000Z');

    // 刚好北京时间 08:00 -> 顺延到明日 08:00
    const exact = new Date('2026-12-19T00:00:00.000Z');
    expect(computeNextBeijingDailyUtc(exact, 8, 0).toISOString()).toBe('2026-12-20T00:00:00.000Z');

    // 北京时间 09:15 -> 顺延到明日 08:00
    const after = new Date('2026-12-19T01:15:00.000Z');
    expect(computeNextBeijingDailyUtc(after, 8, 0).toISOString()).toBe('2026-12-20T00:00:00.000Z');
  });

  it('首次打开正常采集分析；30 分钟内重复触发被冷却跳过；满 1 小时后重新采集', async () => {
    let clockMs = Date.parse('2026-12-19T00:00:00.000Z');
    const db = openDatabase(':memory:');
    const service = new InspectorService(db, {
      autoCollect: {
        cooldownMs: 60 * 60 * 1000,
        scheduleHourBeijing: 8,
        nowFn: () => new Date(clockMs),
      },
    });
    service.resetAndSeedSection01Demo();

    // 1. 首次启动采集
    const r1 = await service.triggerAutoCollect('admin', 'STARTUP');
    expect(r1.skipped).toBe(false);
    expect(r1.run.status).toBe('COMPLETED');
    expect(r1.run.shopResults).toHaveLength(3);
    expect(r1.run.analysis?.dataMode).toBe('DEMO_ONLY');
    expect(r1.run.analysis?.insights.some((i) => i.dimension === 'REFUND_168H' && i.shopId === 'shop_a')).toBe(true);
    expect(r1.run.analysis?.insights.some((i) => i.dimension === 'DATA_QUALITY' && i.shopId === 'shop_c')).toBe(true);
    expect(r1.run.analysis?.tasks.length).toBeGreaterThan(0);
    // CSV 导入现已将“订单状态”写入 tradeStatusLabel，demo-seed 中含 WAIT_SELLER_SEND_GOODS 订单
    expect(r1.run.analysis?.summary.shippingStatusAvailable).toBe(true);
    expect(r1.run.analysis?.summary.pendingShipTotal).toBeGreaterThan(0);

    // 2. 30 分钟后再次打开页面 -> 自动跳过
    clockMs += 30 * 60 * 1000;
    const r2 = await service.triggerAutoCollect('admin', 'APP_OPEN');
    expect(r2.skipped).toBe(true);
    expect(r2.run.status).toBe('SKIPPED_COOLDOWN');
    expect(r2.status.canRunNow).toBe(false);
    expect(r2.status.cooldownRemainingMs).toBe(30 * 60 * 1000);
    // 跳过记录仍保留上一轮的有效分析供展示
    expect(r2.run.analysis?.insights.length).toBeGreaterThan(0);

    // 3. 59 分钟 59 秒 -> 仍跳过
    clockMs += 29 * 60 * 1000 + 59 * 1000;
    const r3 = await service.triggerAutoCollect('admin', 'DAILY_0800');
    expect(r3.skipped).toBe(true);

    // 4. 再过 1 秒（刚好满 60 分钟）-> 重新采集成功
    clockMs += 1000;
    const r4 = await service.triggerAutoCollect('admin', 'APP_OPEN');
    expect(r4.skipped).toBe(false);
    expect(r4.run.status).toBe('COMPLETED');
    expect(r4.status.recentRuns).toHaveLength(4);
  });

  it('跨进程/重启后仍保持 1 小时冷却；普通运营受店铺级隔离且禁止 force 强制采集', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inspector-ac-'));
    const dbPath = join(dir, 'test.sqlite');
    try {
      const t0 = Date.parse('2026-12-19T02:00:00.000Z');
      const db1 = openDatabase(dbPath);
      const s1 = new InspectorService(db1, { dbPath, autoCollect: { nowFn: () => new Date(t0) } });
      s1.resetAndSeedSection01Demo();
      const first = await s1.triggerAutoCollect('admin', 'STARTUP');
      expect(first.skipped).toBe(false);
      db1.close();

      // 模拟 20 分钟后重启软件打开新实例
      const t1 = t0 + 20 * 60 * 1000;
      const db2 = openDatabase(dbPath);
      const s2 = new InspectorService(db2, { dbPath, autoCollect: { nowFn: () => new Date(t1) } });
      const second = await s2.triggerAutoCollect('admin', 'STARTUP');
      expect(second.skipped).toBe(true);
      expect(second.run.status).toBe('SKIPPED_COOLDOWN');

      // 普通运营 op_a 只能看到 A 店，且无法强制忽略冷却
      const opStatus = s2.getAutoCollectStatus('op_a');
      expect(opStatus.lastEffectiveRun?.shopResults.map((x) => x.shopId)).toEqual(['shop_a']);
      expect(opStatus.lastEffectiveRun?.analysis?.insights.every((i) => !i.shopId || i.shopId === 'shop_a')).toBe(true);
      await expect(s2.triggerAutoCollect('op_a', 'MANUAL', { force: true })).rejects.toThrow(ForbiddenError);

      // 负责人可强制跳过冷却执行
      const forced = await s2.triggerAutoCollect('admin', 'MANUAL', { force: true });
      expect(forced.skipped).toBe(false);
      expect(forced.run.status).toBe('COMPLETED');
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
