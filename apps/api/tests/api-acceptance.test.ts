import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { getDownloadableSampleFiles } from '../src/demo-seed.js';
import { createApp } from '../src/server.js';
import { ForbiddenError, InspectorService } from '../src/service.js';

function createFreshService(): InspectorService {
  const db = openDatabase(':memory:');
  const service = new InspectorService(db);
  service.resetAndSeedSection01Demo();
  return service;
}

describe('跨境电商多店巡检 MVP v0.1 后端集成验收（样例①④⑤⑥）', () => {
  it('验收样例①与⑥：默认演示数据准确复现A/B/C三店，且明确标注为演示模式（真实业务验收未完成）', () => {
    const service = createFreshService();
    const checklist = service.getDailyChecklist('admin');

    expect(checklist.summary.realBusinessAcceptanceStatus).toBe('DEMO_ONLY_UNVERIFIED');
    expect(checklist.summary.demoShopCount).toBe(3);
    expect(checklist.summary.realShopCount).toBe(0);

    expect(checklist.businessAnomalies).toHaveLength(1);
    expect(checklist.businessAnomalies[0].shop.id).toBe('shop_a');
    expect(checklist.businessAnomalies[0].snapshot.currNumer).toBe(18);
    expect(checklist.businessAnomalies[0].snapshot.currDenom).toBe(300);
    expect(checklist.businessAnomalies[0].snapshot.prevNumer).toBe(6);
    expect(checklist.businessAnomalies[0].snapshot.prevDenom).toBe(300);
    expect(checklist.businessAnomalies[0].snapshot.deltaPctPoints).toBe(4);

    expect(checklist.normalOrLowSample).toHaveLength(1);
    expect(checklist.normalOrLowSample[0].shop.id).toBe('shop_b');
    expect(checklist.normalOrLowSample[0].snapshot.currNumer).toBe(4);
    expect(checklist.normalOrLowSample[0].snapshot.prevNumer).toBe(5);

    expect(checklist.dataProblems).toHaveLength(1);
    expect(checklist.dataProblems[0].shop.id).toBe('shop_c');

    // A 店下钻可看到 SKU-X 的 12 笔 168h 退款子订单
    const drillA = service.getShopDrilldown('admin', 'shop_a');
    const skuX = drillA.latestSnapshot.result.skuBreakdowns.find((s) => s.sku === 'SKU-X');
    expect(skuX?.currPaidCount).toBe(60);
    expect(skuX?.currRefunded168hCount).toBe(12);
    const skuX12 = drillA.latestSnapshot.result.evidences.filter(
      (e) => e.batchPeriod === 'curr' && e.sku === 'SKU-X' && e.isRefunded168h,
    );
    expect(skuX12).toHaveLength(12);
  });

  it('验收样例④：同一文件重复上传幂等不增计数；补传更正后标记已修订并完整保留旧结论与人工记录', () => {
    const service = createFreshService();
    const samples = getDownloadableSampleFiles();

    // 1. 运营先在 A 店登记人工核查备注并推进状态
    const drillBefore = service.getShopDrilldown('op_a', 'shop_a');
    const issueBefore = drillBefore.issues[0];
    expect(issueBefore).toBeDefined();
    service.updateIssue('op_a', issueBefore.id, {
      status: 'in_progress',
      assignee: '张敏',
      note: '已核对加州仓批次B，待仓库反馈密封圈批次号',
      elapsedMinutes: 8,
    });

    // 2. 上传 A 店补传更正退款表（新增 2 笔本批 168h 退款 -> 18 变为 20）
    const corrBuf = Buffer.from(samples.shop_a_refunds_correction.content, 'utf8');
    const firstCommit = service.commitImport({
      userId: 'op_a',
      shopId: 'shop_a',
      dataType: 'refunds',
      fileName: samples.shop_a_refunds_correction.fileName,
      buffer: corrBuf,
      coverageStartUtc: '2026-12-01T00:00:00.000Z',
      coverageEndUtc: '2026-12-22T00:00:00.000Z',
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
    });
    expect(firstCommit.duplicate).toBe(false);

    const drillAfterFirst = service.getShopDrilldown('op_a', 'shop_a');
    expect(drillAfterFirst.latestSnapshot.currNumer).toBe(20);
    expect(drillAfterFirst.latestSnapshot.isRevised).toBe(true);
    expect(drillAfterFirst.snapshotHistory).toHaveLength(2);
    // 旧快照完整保留（原结论 18/300）
    expect(drillAfterFirst.snapshotHistory[1].currNumer).toBe(18);
    // 任务未重复派单，旧人工状态与备注完整保留，且追加了修订日志
    expect(drillAfterFirst.issues).toHaveLength(1);
    expect(drillAfterFirst.issues[0].status).toBe('in_progress');
    expect(drillAfterFirst.issues[0].note).toContain('加州仓批次B');
    expect(drillAfterFirst.issues[0].isRevised).toBe(true);
    expect(drillAfterFirst.issues[0].logs.some((l) => l.actionType === 'SNAPSHOT_REVISED')).toBe(true);

    // 3. 同一更正文件再次上传 -> 幂等跳过，指标、快照数与任务数均保持稳定
    const secondCommit = service.commitImport({
      userId: 'op_a',
      shopId: 'shop_a',
      dataType: 'refunds',
      fileName: samples.shop_a_refunds_correction.fileName,
      buffer: corrBuf,
      coverageStartUtc: '2026-12-01T00:00:00.000Z',
      coverageEndUtc: '2026-12-22T00:00:00.000Z',
      isCoverageVerified: true,
      dataOrigin: 'DEMO',
    });
    expect(secondCommit.duplicate).toBe(true);

    const drillAfterSecond = service.getShopDrilldown('op_a', 'shop_a');
    expect(drillAfterSecond.latestSnapshot.currNumer).toBe(20);
    expect(drillAfterSecond.snapshotHistory).toHaveLength(2);
    expect(drillAfterSecond.issues).toHaveLength(1);
  });

  it('验收样例⑤：仅分配到 A 店的运营无法打开 B 店明细或更新 B 店任务（严格 403 隔离）', () => {
    const service = createFreshService();

    // op_a 只能看到 A 店
    const listA = service.getDailyChecklist('op_a');
    expect(listA.allItems.map((i) => i.shop.id)).toEqual(['shop_a']);

    // op_a 访问 A 店正常
    expect(service.getShopDrilldown('op_a', 'shop_a').shop.id).toBe('shop_a');

    // op_a 尝试访问 B 店明细 -> 抛出 ForbiddenError (403)
    expect(() => service.getShopDrilldown('op_a', 'shop_b')).toThrow(ForbiddenError);

    // op_a 尝试操作 C 店的问题记录 -> 抛出 ForbiddenError (403)
    const cIssues = service.getShopDrilldown('admin', 'shop_c').issues;
    expect(cIssues.length).toBeGreaterThan(0);
    expect(() =>
      service.updateIssue('op_a', cIssues[0].id, { status: 'resolved', note: '越权关闭' }),
    ).toThrow(ForbiddenError);
  });

  it('京东 C 店补传退款表后从数据问题解锁为可比较状态，且 CNY 币种准确展示', () => {
    const service = createFreshService();
    const samples = getDownloadableSampleFiles();
    service.commitImport({
      userId: 'op_c',
      shopId: 'shop_c',
      dataType: 'refunds',
      fileName: samples.shop_c_refunds_supplement.fileName,
      buffer: Buffer.from(samples.shop_c_refunds_supplement.content, 'utf8'),
      coverageStartUtc: '2026-12-01T00:00:00.000Z',
      coverageEndUtc: '2026-12-22T00:00:00.000Z',
      isCoverageVerified: true,
      dataOrigin: 'REAL',
    });

    const drillC = service.getShopDrilldown('op_c', 'shop_c');
    expect(drillC.shop.site).toBe('CN');
    expect(drillC.latestSnapshot.status).toBe('TRIGGERED');
    expect(drillC.latestSnapshot.dataOrigin).toBe('REAL');
    expect(drillC.latestSnapshot.currNumer).toBe(10);
    expect(drillC.latestSnapshot.currDenom).toBe(160);
    expect(drillC.latestSnapshot.result.currencyBreakdowns[0].currency).toBe('CNY');
  });

  it('中国区 OAuth 全生命周期：应用配置 → 生成 state 授权链接 → 回调换票 → 防重放拦截 → 刷新令牌 → 撤销停采', async () => {
    const service = createFreshService();

    // 1. 默认三店均为纯中国区（CN / Asia/Shanghai / CNY），无海外演示记录
    const list = service.getDailyChecklist('admin');
    expect(list.allItems.every((i) => i.shop.site === 'CN' && i.shop.defaultCurrency === 'CNY')).toBe(true);

    // 2. 配置淘宝平台 OAuth 应用（AppSecret 加密存库）
    const savedApp = service.saveDomesticOAuthApp('admin', 'taobao', {
      appKey: '12345678',
      appSecret: 'helloworld',
      redirectUri: 'http://127.0.0.1:3080/api/domestic/oauth/taobao/callback',
      grantMode: 'authorization_code',
    });
    expect(savedApp?.configured).toBe(true);
    expect(savedApp?.appSecretMasked).toContain('****');

    // 3. 为淘宝 A 店生成带防重放 state 的授权链接
    const authUrl = service.createDomesticAuthorizeUrl('admin', 'shop_a');
    expect(authUrl.authorizeUrl).toContain('https://oauth.taobao.com/authorize?');
    expect(authUrl.state).toMatch(/^st_/);

    const mockFetch: typeof fetch = async (_input, init) => {
      const body = String(init?.body ?? '');
      if (body.includes('grant_type=authorization_code')) {
        return new Response(
          JSON.stringify({
            access_token: 'tb_live_at_1',
            refresh_token: 'tb_live_rt_1',
            expires_in: 86400,
            re_expires_in: 864000,
            taobao_user_id: '22008899',
            taobao_user_nick: '淘宝旗舰店A',
          }),
        );
      }
      return new Response(
        JSON.stringify({
          access_token: 'tb_live_at_2',
          refresh_token: 'tb_live_rt_2',
          expires_in: 172800,
          taobao_user_id: '22008899',
        }),
      );
    };

    // 4. 回调换票成功
    const cb = await service.handleDomesticOAuthCallback(
      'taobao',
      { code: 'tb_code_ok', state: authUrl.state },
      mockFetch,
    );
    expect(cb.ok).toBe(true);
    expect(cb.externalSubjectId).toBe('22008899');

    const masked = service.getMaskedDomesticCredentials('admin', 'shop_a');
    expect(masked.authStatus).toBe('AUTHORIZED');
    expect(masked.masked?.accessToken).toContain('****');

    // 5. 同一个 state 二次重放回调必须被拦截
    await expect(
      service.handleDomesticOAuthCallback('taobao', { code: 'tb_code_ok', state: authUrl.state }, mockFetch),
    ).rejects.toThrow(/已被使用/);

    // 6. 刷新令牌成功
    const refreshed = await service.refreshDomesticShopToken('admin', 'shop_a', mockFetch);
    expect(refreshed.authStatus).toBe('AUTHORIZED');
    expect(refreshed.lastTestMessage).toContain('OAuth 令牌刷新');

    // 7. 撤销授权立即清空令牌并标为 REVOKED
    const revoked = service.revokeDomesticShopAuth('admin', 'shop_a');
    expect(revoked.authStatus).toBe('REVOKED');
    expect(revoked.configured).toBe(false);
  });

  it('国内电商平台接入闭环：AES-256-GCM 凭据脱敏保存 + 本地签名验算 + 淘宝契约回放自动触发 168h 巡检', async () => {
    const service = createFreshService();
    const tbShop = service.createShop('admin', {
      code: 'CN-TAOBAO-01',
      name: '淘宝官方旗舰店',
      platform: 'taobao',
      site: 'CN',
      reportTimezone: 'Asia/Shanghai',
      defaultCurrency: 'CNY',
      ownerName: '陈运营',
      dataSourceType: 'PLATFORM_API',
    });

    // 保存凭据并确认接口仅回传脱敏值（绝不回传明文 appSecret）
    const saved = service.saveDomesticCredentials('admin', tbShop.id, 'taobao', {
      appKey: '12345678',
      appSecret: 'helloworld',
      accessToken: 'seller_session_token_abc',
    });
    expect(saved.configured).toBe(true);
    expect(saved.masked?.appSecret).toContain('****');
    expect(saved.masked?.appSecret).not.toBe('helloworld');

    // 本地签名验算（不发外网）
    const dryRun = await service.testDomesticShopConnection('admin', {
      platform: 'taobao',
      shopId: tbShop.id,
      mode: 'DRY_RUN_SIGN',
    });
    expect(dryRun.ok).toBe(true);
    expect(dryRun.signaturePreview).toContain('sign=');

    // 淘宝契约回放同步入库并自动重算 168h 规则
    const synced = await service.syncDomesticShopData('admin', tbShop.id, { mode: 'CONTRACT_MOCK' });
    expect(synced.ordersCount).toBe(240);
    expect(synced.refundsCount).toBe(12);
    expect(synced.snapshot.status).toBe('TRIGGERED');
    expect(synced.snapshot.currNumer).toBe(9);
    expect(synced.snapshot.currDenom).toBe(120);

    // 非授权运营无法查看淘宝店凭据或下钻明细
    expect(() => service.getMaskedDomesticCredentials('op_a', tbShop.id)).toThrow(ForbiddenError);
  });

  it('千牛同步总览、内容指纹幂等与撤销保留 grantMode 回归验证', async () => {
    const service = createFreshService();

    // 1. 千牛总览包含默认淘宝 A 店及完整发货前/发货后、售中/售后、仅退款/退货退款分布
    const overview = service.getQianniuOverview('admin');
    expect(overview.shops.length).toBeGreaterThanOrEqual(1);
    expect(overview.totals.tradeTotal).toBe(615);
    expect(overview.totals.needsSellerAction).toBeGreaterThanOrEqual(1);
    expect(overview.totals.csIntervened).toBeGreaterThanOrEqual(1);
    expect(overview.fieldMappings.some((f) => f.syncPolicy === 'STRIPPED_PII')).toBe(true);

    // 2. 两次同步相同内容（不传固定时间戳）应幂等跳过，不新增重复批次
    const first = await service.syncDomesticShopData('admin', 'shop_a', { mode: 'CONTRACT_MOCK' });
    const second = await service.syncDomesticShopData('admin', 'shop_a', { mode: 'CONTRACT_MOCK' });
    expect(first.qianniuSummary?.tradeTotal).toBe(240);
    expect(second.duplicateOrders).toBe(true);
    expect(second.duplicateRefunds).toBe(true);

    // 3. 撤销抖店自用型应用授权后应保留 authorization_self，不被覆盖为 authorization_code
    service.saveDomesticOAuthApp('admin', 'doudian', {
      appKey: 'dy_key',
      appSecret: 'dy_sec',
      grantMode: 'authorization_self',
    });
    const dyMockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          code: 10000,
          data: { access_token: 'dy_at', refresh_token: 'dy_rt', expires_in: 604800, shop_id: '10086' },
        }),
      );
    await service.exchangeDomesticOAuthManual('admin', 'shop_b', { externalShopId: '10086' }, dyMockFetch);
    const revoked = service.revokeDomesticShopAuth('admin', 'shop_b');
    expect(revoked.authStatus).toBe('REVOKED');
    expect(revoked.grantMode).toBe('authorization_self');

    // 4. 全 6 平台总览包含直接可点击的一键鉴权跳转链接与官方后台/控制台入口
    const domOverview = service.getDomesticOverview('admin');
    expect(domOverview.byPlatform).toHaveLength(6);
    expect(domOverview.byPlatform.every((p) => p.links.merchantLoginUrl.startsWith('https://'))).toBe(true);
    expect(domOverview.byPlatform.every((p) => p.links.developerConsoleUrl.startsWith('https://'))).toBe(true);
    expect(domOverview.shops.every((s) => s.links.loginRedirectUrl.includes('/login-redirect'))).toBe(true);
  });

  it('鉴权超链接安全引导：未配置 AppKey 时绝不裸跳无参 oauth.taobao.com/authorize；配置后 302 带 client_id 与 state；越权店铺返回 403', async () => {
    const service = createFreshService();
    const app = createApp(service);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. 淘宝未配置时，target=auth 返回 200 本地中文引导页，而非裸跳 oauth.taobao.com/authorize
      const uncfgPortal = await fetch(
        `${base}/api/domestic/platforms/taobao/portal-redirect?target=auth&userId=admin`,
        { redirect: 'manual' },
      );
      expect(uncfgPortal.status).toBe(200);
      expect(uncfgPortal.headers.get('location')).toBeNull();
      const uncfgPortalHtml = await uncfgPortal.text();
      expect(uncfgPortalHtml).toContain('尚未配置 AppKey / AppSecret');
      expect(uncfgPortalHtml).toContain('https://myseller.taobao.com/');
      expect(uncfgPortalHtml).toContain('https://open.taobao.com/console/index.htm');
      expect(uncfgPortalHtml).toContain('/api/domestic/oauth/taobao/callback');

      // 2. target=merchant 仍直接 302 跳千牛商家后台（无需 AppKey）
      const merchantRes = await fetch(
        `${base}/api/domestic/platforms/taobao/portal-redirect?target=merchant`,
        { redirect: 'manual' },
      );
      expect(merchantRes.status).toBe(302);
      expect(merchantRes.headers.get('location')).toBe('https://myseller.taobao.com/');

      // 3. 店铺未配置时，login-redirect 返回 200 本地引导页（不再静默跳转开发者控制台）
      const uncfgShop = await fetch(
        `${base}/api/domestic/oauth/shop_a/login-redirect?userId=admin`,
        { redirect: 'manual' },
      );
      expect(uncfgShop.status).toBe(200);
      const uncfgShopHtml = await uncfgShop.text();
      expect(uncfgShopHtml).toContain('https://myseller.taobao.com/');
      expect(uncfgShopHtml).toContain('https://open.taobao.com/console/index.htm');

      // 4. 越权账号（op_b 无权访问 shop_a）返回 403 且不泄露平台 OAuth 链接
      const forbRes = await fetch(
        `${base}/api/domestic/oauth/shop_a/login-redirect?userId=op_b`,
        { redirect: 'manual' },
      );
      expect(forbRes.status).toBe(403);
      const forbHtml = await forbRes.text();
      expect(forbHtml).not.toContain('oauth.taobao.com');
      expect(forbHtml).not.toContain('client_id=');

      // 5. 配置淘宝 AppKey/AppSecret 后，login-redirect 与带 shopId 的 portal-redirect 均 302 至带参官方授权页
      service.saveDomesticOAuthApp('admin', 'taobao', {
        appKey: 'tb_test_key_001',
        appSecret: 'tb_test_sec_001',
        redirectUri: 'https://example.com/api/domestic/oauth/taobao/callback',
      });
      const cfgShop = await fetch(
        `${base}/api/domestic/oauth/shop_a/login-redirect?userId=admin`,
        { redirect: 'manual' },
      );
      expect(cfgShop.status).toBe(302);
      const loc = cfgShop.headers.get('location') ?? '';
      expect(loc).toContain('https://oauth.taobao.com/authorize?');
      expect(loc).toContain('client_id=tb_test_key_001');
      expect(loc).toContain('response_type=code');
      expect(loc).toContain('state=st_');

      const cfgPortal = await fetch(
        `${base}/api/domestic/platforms/taobao/portal-redirect?target=auth&userId=admin&shopId=shop_a`,
        { redirect: 'manual' },
      );
      expect(cfgPortal.status).toBe(302);
      expect(cfgPortal.headers.get('location')).toContain('client_id=tb_test_key_001');

      // 6. 已配置但未传 shopId（只有 shop_a 一家淘宝店时自动选中；若有两家则展示选择页）
      const cfgAutoSingle = await fetch(
        `${base}/api/domestic/platforms/taobao/portal-redirect?target=auth&userId=admin`,
        { redirect: 'manual' },
      );
      expect(cfgAutoSingle.status).toBe(302);
      expect(cfgAutoSingle.headers.get('location')).toContain('state=st_');

      // 7. 抖店自用型（免浏览器跳转）返回 200 引导页，不跳转无参授权页
      service.saveDomesticOAuthApp('admin', 'doudian', {
        appKey: 'dy_key_002',
        appSecret: 'dy_sec_002',
        grantMode: 'authorization_self',
      });
      const dyPortal = await fetch(
        `${base}/api/domestic/platforms/doudian/portal-redirect?target=auth&userId=admin`,
        { redirect: 'manual' },
      );
      expect(dyPortal.status).toBe(200);
      const dyHtml = await dyPortal.text();
      expect(dyHtml).toContain('免浏览器跳转模式');
      expect(dyHtml).toContain('https://fxg.jinritemai.com/');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
