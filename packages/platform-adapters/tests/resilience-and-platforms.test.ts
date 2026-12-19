import { describe, expect, it } from 'vitest';
import { evaluateShopRefund168h, ImportBatch, Shop } from '@inspector/core-engine';
import {
  evaluateTokenRefreshDecision,
  resetPlatformRateLimiter,
  resilientFetch,
  syncDomesticShop,
} from '../src/index.js';

function makeShop(id: string, platform: Shop['platform']): Shop {
  return {
    id,
    code: `CN-${platform.toUpperCase()}`,
    name: `${platform}测试店`,
    platform,
    site: 'CN',
    reportTimezone: 'Asia/Shanghai',
    defaultCurrency: 'CNY',
    ownerName: '测试运营',
    dataSourceType: 'PLATFORM_API',
    operatingMode: 'SELF_OPERATED',
    erpSource: null,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('网络韧性层（超时 / QPS 限流 / 指数退避重试）测试', () => {
  it('命中 HTTP 429 与平台业务限流码时自动指数退避重试直至成功', async () => {
    resetPlatformRateLimiter('taobao');
    let calls = 0;
    const delays: number[] = [];
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response('rate limit', { status: 429 });
      if (calls === 2) {
        return new Response(
          JSON.stringify({ error_response: { code: '7', msg: 'App Call Limited' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const resp = await resilientFetch('https://example.com/api', undefined, {
      platform: 'taobao',
      fetchImpl: mockFetch,
      maxRetries: 3,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      minIntervalMs: 0,
      randomFn: () => 0.5, // jitterFactor=1.0
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
    expect(await resp.json()).toEqual({ ok: true });
  });

  it('请求超时触发 AbortController 并在重试耗尽后抛出明确错误', async () => {
    resetPlatformRateLimiter('jd');
    let calls = 0;
    const slowFetch: typeof fetch = async (_input, init) => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });
    };

    await expect(
      resilientFetch('https://example.com/slow', undefined, {
        platform: 'jd',
        fetchImpl: slowFetch,
        timeoutMs: 20,
        maxRetries: 1,
        baseDelayMs: 5,
        minIntervalMs: 0,
        sleepFn: async () => {},
      }),
    ).rejects.toThrow(/重试 1 次后仍失败/);
    expect(calls).toBe(2);
  });
});

describe('6 大国内平台 Token 自动续期窗口策略测试', () => {
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');

  it('京东：到期前 24h 内允许刷新，过期后强制 REAUTH_REQUIRED', () => {
    expect(
      evaluateTokenRefreshDecision({
        platform: 'jd',
        authStatus: 'AUTHORIZED',
        expiresAtUtc: new Date(nowMs + 12 * 3600 * 1000).toISOString(),
        refreshExpiresAtUtc: null,
        hasRefreshToken: true,
        nowMs,
      }).action,
    ).toBe('REFRESH_NOW');

    expect(
      evaluateTokenRefreshDecision({
        platform: 'jd',
        authStatus: 'AUTHORIZED',
        expiresAtUtc: new Date(nowMs - 1000).toISOString(),
        refreshExpiresAtUtc: null,
        hasRefreshToken: true,
        nowMs,
      }).action,
    ).toBe('REAUTH_REQUIRED');
  });

  it('小红书：仅剩余 ≤30min 或已过期允许刷新；其余时间 KEEP', () => {
    expect(
      evaluateTokenRefreshDecision({
        platform: 'xiaohongshu',
        authStatus: 'AUTHORIZED',
        expiresAtUtc: new Date(nowMs + 2 * 3600 * 1000).toISOString(),
        refreshExpiresAtUtc: null,
        hasRefreshToken: true,
        nowMs,
      }).action,
    ).toBe('KEEP');

    expect(
      evaluateTokenRefreshDecision({
        platform: 'xiaohongshu',
        authStatus: 'AUTHORIZED',
        expiresAtUtc: new Date(nowMs + 15 * 60 * 1000).toISOString(),
        refreshExpiresAtUtc: null,
        hasRefreshToken: true,
        nowMs,
      }).action,
    ).toBe('REFRESH_NOW');

    expect(
      evaluateTokenRefreshDecision({
        platform: 'xiaohongshu',
        authStatus: 'EXPIRED',
        expiresAtUtc: new Date(nowMs - 600 * 1000).toISOString(),
        refreshExpiresAtUtc: new Date(nowMs + 86400 * 1000).toISOString(),
        hasRefreshToken: true,
        nowMs,
      }).action,
    ).toBe('REFRESH_NOW');
  });

  it('微信小店：无需 refresh_token，剩余 ≤10min 或已过期直接自动续期', () => {
    expect(
      evaluateTokenRefreshDecision({
        platform: 'weixin_store',
        authStatus: 'AUTHORIZED',
        expiresAtUtc: new Date(nowMs + 5 * 60 * 1000).toISOString(),
        refreshExpiresAtUtc: null,
        hasRefreshToken: false,
        nowMs,
      }).action,
    ).toBe('REFRESH_NOW');
  });
});

describe('全部 6 大国内平台专属契约回放与归一化测试', () => {
  const platforms = ['taobao', 'doudian', 'jd', 'pinduoduo', 'xiaohongshu', 'weixin_store'] as const;

  for (const pid of platforms) {
    it(`平台 ${pid} 拥有专属契约回放、归一化器与平台状态汇总，并可接入 168h 核心规则`, async () => {
      const shop = makeShop(`shop_${pid}`, pid);
      const res = await syncDomesticShop({
        platform: pid,
        shop,
        creds: { appKey: '', appSecret: '', accessToken: '' },
        batchIdOrders: `b_${pid}_ord`,
        batchIdRefunds: `b_${pid}_ref`,
        coverageStartUtc: '2026-12-01T00:00:00.000Z',
        coverageEndUtc: '2026-12-22T00:00:00.000Z',
        mode: 'CONTRACT_MOCK',
      });

      expect(res.orders.length).toBeGreaterThanOrEqual(200);
      expect(res.refunds.length).toBeGreaterThanOrEqual(5);
      expect(res.platformSummary?.platform).toBe(pid);
      expect(res.platformSummary?.tradeTotal).toBe(res.orders.length);

      const batches: ImportBatch[] = [
        {
          id: `b_${pid}_ord`,
          shopId: shop.id,
          dataType: 'orders',
          sourceType: 'PLATFORM_API',
          dataOrigin: 'DEMO',
          fileName: `${pid}_ord`,
          fileHash: `h_${pid}_ord`,
          coverageStartUtc: res.coverageStartUtc,
          coverageEndUtc: res.coverageEndUtc,
          isCoverageVerified: true,
          rowCount: res.orders.length,
          validRowCount: res.orders.length,
          issueRowCount: 0,
          importedBy: 'test',
          importedAt: '2026-12-22T02:00:00.000Z',
        },
        {
          id: `b_${pid}_ref`,
          shopId: shop.id,
          dataType: 'refunds',
          sourceType: 'PLATFORM_API',
          dataOrigin: 'DEMO',
          fileName: `${pid}_ref`,
          fileHash: `h_${pid}_ref`,
          coverageStartUtc: res.coverageStartUtc,
          coverageEndUtc: res.coverageEndUtc,
          isCoverageVerified: true,
          rowCount: res.refunds.length,
          validRowCount: res.refunds.length,
          issueRowCount: 0,
          importedBy: 'test',
          importedAt: '2026-12-22T02:00:00.000Z',
        },
      ];

      const evalRes = evaluateShopRefund168h({
        shop,
        batches,
        orders: res.orders,
        refunds: res.refunds,
        parseIssues: [],
      });
      expect(evalRes.status).toBe('TRIGGERED');
      expect(evalRes.currDenom).toBeGreaterThanOrEqual(100);
    });
  }
});
