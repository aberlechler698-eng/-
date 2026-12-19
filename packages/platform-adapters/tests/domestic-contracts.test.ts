import { describe, expect, it } from 'vitest';
import { evaluateShopRefund168h, ImportBatch, Shop } from '@inspector/core-engine';
import {
  DoudianClient,
  JdJosClient,
  PinduoduoClient,
  syncDomesticShop,
  TaobaoTopClient,
  WeixinStoreClient,
  XiaohongshuClient,
} from '../src/index.js';

describe('国内电商 6 平台协议签名与契约测试（移植自 MIT TonyWang-hub/mcp-cn-commerce）', () => {
  it('淘宝 TOP 官方固定 MD5 签名向量必须严格匹配 66987CB115214E59E6EC978214934FB8', () => {
    const client = new TaobaoTopClient({
      appKey: '12345678',
      appSecret: 'helloworld',
      accessToken: 'test',
    });
    const sign = client.signParams({
      method: 'taobao.item.seller.get',
      app_key: '12345678',
      session: 'test',
      timestamp: '2016-01-01 12:00:00',
      format: 'json',
      v: '2.0',
      sign_method: 'md5',
      fields: 'num_iid,title,nick,price,num',
      num_iid: '11223344',
    });
    expect(sign).toBe('66987CB115214E59E6EC978214934FB8');
  });

  it('淘宝增量窗口超过 1 天必须在发网前被拒绝', async () => {
    const client = new TaobaoTopClient({ appKey: 'k', appSecret: 's', accessToken: 't' });
    await expect(
      client.call('taobao.trades.sold.increment.get', {
        fields: 'tid',
        start_modified: '2026-12-01 00:00:00',
        end_modified: '2026-12-03 00:00:00',
      }),
    ).rejects.toThrow(/不超过 1 天/);
  });

  it('抖店 HMAC-SHA256 签名递归排序稳定且拦截 page*size > 50000', async () => {
    const client = new DoudianClient({
      appKey: 'dy_key',
      appSecret: 'dy_secret',
      accessToken: 'dy_token',
      shopId: '88888',
    });
    const req1 = client.buildSignedRequest('order/searchList', { size: 10, page: 0, nested: { b: 2, a: 1 } }, '1700000000');
    const req2 = client.buildSignedRequest('order/searchList', { nested: { a: 1, b: 2 }, page: 0, size: 10 }, '1700000000');
    expect(req1.paramJson).toBe('{"nested":{"a":1,"b":2},"page":0,"size":10}');
    expect(req1.query.sign).toBe(req2.query.sign);
    expect(req1.query.method).toBe('order.searchList');
    expect(req1.query.sign_method).toBe('hmac-sha256');

    await expect(client.request('afterSale/List', { page: 501, size: 100 })).rejects.toThrow(/50000/);
  });

  it('京东 JOS 表单签名正确封装 360buy_param_json 且拦截超 1 月查询窗', async () => {
    const client = new JdJosClient({
      appKey: 'jd_key',
      appSecret: 'jd_secret',
      accessToken: 'jd_token',
      sourceId: 'JOS',
    });
    const form = client.buildSignedForm('jingdong.vender.shop.query', { b: 2, a: 1 }, '2026-12-18 10:00:00');
    expect(form['360buy_param_json']).toBe('{"a":1,"b":2}');
    expect(form.sign).toMatch(/^[A-F0-9]{32}$/);

    await expect(client.getOrderList('2026-10-01 00:00:00', '2026-12-01 00:00:00')).rejects.toThrow(/1 个自然月/);
  });

  it('拼多多拒绝业务参数覆盖系统协议字段并正确生成大写 MD5 签名', () => {
    const client = new PinduoduoClient({
      appKey: 'pdd_cid',
      appSecret: 'pdd_secret',
      accessToken: 'pdd_token',
    });
    expect(() => client.buildSignedForm('pdd.goods.list.get', { client_id: 'evil' })).toThrow(/禁止覆盖协议字段/);
    const form = client.buildSignedForm('pdd.goods.list.get', { page: 1, page_size: 20 }, '1700000000');
    expect(form.type).toBe('pdd.goods.list.get');
    expect(form.sign).toMatch(/^[A-F0-9]{32}$/);
  });

  it('小红书 OAuth v2 仅签系统字段且忽略业务参数变化', () => {
    const client = new XiaohongshuClient({
      appKey: 'xhs_app',
      appSecret: 'xhs_secret',
      accessToken: 'xhs_token',
    });
    const b1 = client.buildSignedBody('order.getOrderList', { pageNo: 1 }, '1700000000');
    const b2 = client.buildSignedBody('order.getOrderList', { pageNo: 2, extra: 'abc' }, '1700000000');
    expect(b1.sign).toBe(b2.sign);
    expect(b1.sign).toMatch(/^[a-f0-9]{32}$/);
  });

  it('微信小店 managed 模式自动换取 token 并在 40001 过期时自动刷新重试一次', async () => {
    let tokenCalls = 0;
    let infoCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/cgi-bin/token')) {
        tokenCalls += 1;
        return new Response(JSON.stringify({ access_token: `tok_${tokenCalls}`, expires_in: 7200 }));
      }
      infoCalls += 1;
      if (infoCalls === 1) {
        return new Response(JSON.stringify({ errcode: 40001, errmsg: 'invalid credential' }));
      }
      return new Response(JSON.stringify({ errcode: 0, info: { username: 'wx_shop_01' } }));
    };

    const client = new WeixinStoreClient(
      { appKey: 'wx_appid', appSecret: 'wx_secret', accessToken: '', tokenMode: 'managed' },
      { fetchImpl: mockFetch },
    );
    const res = await client.getShopInfo();
    expect(tokenCalls).toBe(2);
    expect(infoCalls).toBe(2);
    expect((res.info as Record<string, unknown>).username).toBe('wx_shop_01');
  });

  it('淘宝与抖店契约回放数据可直接接入 168h 核心规则引擎并准确触发异常', async () => {
    const tbShop: Shop = {
      id: 'shop_tb_1',
      code: 'TB-CN-01',
      name: '淘宝旗舰店（契约回放）',
      platform: 'taobao',
      site: 'CN',
      reportTimezone: 'Asia/Shanghai',
      defaultCurrency: 'CNY',
      ownerName: '陈运营',
      dataSourceType: 'PLATFORM_API',
      operatingMode: 'SELF_OPERATED',
      erpSource: null,
      isActive: true,
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    const syncRes = await syncDomesticShop({
      platform: 'taobao',
      shop: tbShop,
      creds: { appKey: '', appSecret: '', accessToken: '' },
      batchIdOrders: 'b_tb_ord',
      batchIdRefunds: 'b_tb_ref',
      coverageStartUtc: '2026-12-01T00:00:00.000Z',
      coverageEndUtc: '2026-12-22T00:00:00.000Z',
      mode: 'CONTRACT_MOCK',
    });

    const batches: ImportBatch[] = [
      {
        id: 'b_tb_ord',
        shopId: tbShop.id,
        dataType: 'orders',
        sourceType: 'PLATFORM_API',
        dataOrigin: 'DEMO',
        fileName: 'taobao.trades.sold.get',
        fileHash: 'tb_ord',
        coverageStartUtc: syncRes.coverageStartUtc,
        coverageEndUtc: syncRes.coverageEndUtc,
        isCoverageVerified: true,
        rowCount: syncRes.orders.length,
        validRowCount: syncRes.orders.length,
        issueRowCount: 0,
        importedBy: 'admin',
        importedAt: '2026-12-22T02:00:00.000Z',
      },
      {
        id: 'b_tb_ref',
        shopId: tbShop.id,
        dataType: 'refunds',
        sourceType: 'PLATFORM_API',
        dataOrigin: 'DEMO',
        fileName: 'taobao.refunds.receive.get',
        fileHash: 'tb_ref',
        coverageStartUtc: syncRes.coverageStartUtc,
        coverageEndUtc: syncRes.coverageEndUtc,
        isCoverageVerified: true,
        rowCount: syncRes.refunds.length,
        validRowCount: syncRes.refunds.length,
        issueRowCount: 0,
        importedBy: 'admin',
        importedAt: '2026-12-22T02:00:00.000Z',
      },
    ];

    const evalRes = evaluateShopRefund168h({
      shop: tbShop,
      batches,
      orders: syncRes.orders,
      refunds: syncRes.refunds,
      parseIssues: [],
    });

    expect(evalRes.status).toBe('TRIGGERED');
    expect(evalRes.prevDenom).toBe(120);
    expect(evalRes.prevNumer).toBe(3);
    expect(evalRes.currDenom).toBe(120);
    expect(evalRes.currNumer).toBe(9);
    expect(evalRes.deltaPctPoints).toBe(5);
    expect(evalRes.currencyBreakdowns[0].currency).toBe('CNY');
  });
});
