import { describe, expect, it } from 'vitest';
import {
  buildDomesticAuthorizeUrl,
  exchangeDomesticOAuthToken,
  refreshDomesticOAuthToken,
} from '../src/index.js';

describe('中国区 6 大电商平台 OAuth 授权、换票与刷新契约测试', () => {
  const fixedNow = Date.parse('2026-12-18T12:00:00.000Z');

  it('淘宝 TOP：构造标准 oauth.taobao.com 授权页，并完成换票与刷新', async () => {
    const cfg = {
      platform: 'taobao' as const,
      appKey: 'tb_app_1',
      appSecret: 'tb_sec_1',
      redirectUri: 'http://127.0.0.1:3080/api/domestic/oauth/taobao/callback',
      grantMode: 'authorization_code' as const,
    };

    const auth = buildDomesticAuthorizeUrl(cfg, 'st_123');
    expect(auth.requiresBrowserRedirect).toBe(true);
    expect(auth.authorizeUrl).toContain('https://oauth.taobao.com/authorize?');
    expect(auth.authorizeUrl).toContain('client_id=tb_app_1');
    expect(auth.authorizeUrl).toContain('state=st_123');

    const mockFetch: typeof fetch = async (input, init) => {
      const body = String(init?.body ?? '');
      expect(String(input)).toBe('https://oauth.taobao.com/token');
      if (body.includes('grant_type=authorization_code')) {
        expect(body).toContain('code=tb_code_99');
        return new Response(
          JSON.stringify({
            access_token: 'tb_at_1',
            refresh_token: 'tb_rt_1',
            expires_in: 86400,
            re_expires_in: 864000,
            taobao_user_id: '220012345',
            taobao_user_nick: '官方旗舰店',
          }),
        );
      }
      expect(body).toContain('grant_type=refresh_token');
      return new Response(
        JSON.stringify({
          access_token: 'tb_at_2',
          refresh_token: 'tb_rt_2',
          expires_in: 86400,
          taobao_user_id: '220012345',
        }),
      );
    };

    const tok = await exchangeDomesticOAuthToken({ config: cfg, code: 'tb_code_99', fetchImpl: mockFetch, nowMs: fixedNow });
    expect(tok.accessToken).toBe('tb_at_1');
    expect(tok.externalSubjectId).toBe('220012345');
    expect(tok.expiresAtUtc).toBe('2026-12-19T12:00:00.000Z');

    const ref = await refreshDomesticOAuthToken({ config: cfg, refreshToken: tok.refreshToken, fetchImpl: mockFetch, nowMs: fixedNow });
    expect(ref.accessToken).toBe('tb_at_2');
  });

  it('抖店自用型：无需浏览器跳转，带 HMAC-SHA256 签名与 shop_id 调 /token/create 与 /token/refresh', async () => {
    const cfg = {
      platform: 'doudian' as const,
      appKey: 'dy_key',
      appSecret: 'dy_sec',
      redirectUri: '',
      grantMode: 'authorization_self' as const,
    };
    const auth = buildDomesticAuthorizeUrl(cfg, 'st_dy');
    expect(auth.requiresBrowserRedirect).toBe(false);
    expect(auth.authorizeUrl).toBeNull();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}'));
      expect(url).toContain('sign_method=hmac-sha256');
      expect(url).toContain('sign=');
      if (url.includes('/token/create')) {
        expect(body).toEqual({ grant_type: 'authorization_self', shop_id: '888999' });
        return new Response(
          JSON.stringify({
            code: 10000,
            data: {
              access_token: 'dy_at_1',
              refresh_token: 'dy_rt_1',
              expires_in: 604800,
              shop_id: '888999',
              shop_name: '抖店自营店',
              scope: 'order,afterSale',
            },
          }),
        );
      }
      expect(body.grant_type).toBe('refresh_token');
      return new Response(
        JSON.stringify({
          code: 10000,
          data: { access_token: 'dy_at_2', refresh_token: 'dy_rt_2', expires_in: 604800, shop_id: '888999' },
        }),
      );
    };

    const tok = await exchangeDomesticOAuthToken({ config: cfg, shopId: '888999', fetchImpl: mockFetch, nowMs: fixedNow });
    expect(tok.accessToken).toBe('dy_at_1');
    expect(tok.scopes).toEqual(['order', 'afterSale']);

    const ref = await refreshDomesticOAuthToken({ config: cfg, refreshToken: tok.refreshToken, fetchImpl: mockFetch, nowMs: fixedNow });
    expect(ref.accessToken).toBe('dy_at_2');
  });

  it('京东 POP：构造 open-oauth.jd.com 授权页，完成换票与刷新', async () => {
    const cfg = {
      platform: 'jd' as const,
      appKey: 'jd_key',
      appSecret: 'jd_sec',
      redirectUri: 'http://127.0.0.1:3080/api/domestic/oauth/jd/callback',
      grantMode: 'authorization_code' as const,
    };
    const auth = buildDomesticAuthorizeUrl(cfg, 'st_jd');
    expect(auth.authorizeUrl).toContain('https://open-oauth.jd.com/oauth2/to_login?');
    expect(auth.authorizeUrl).toContain('scope=snsapi_base');

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/oauth2/access_token')) {
        return new Response(JSON.stringify({ code: 0, access_token: 'jd_at', refresh_token: 'jd_rt', expires_in: 86400, xid: 'xid_01', scope: 'snsapi_base' }));
      }
      return new Response(JSON.stringify({ code: 0, access_token: 'jd_at_2', refresh_token: 'jd_rt_2', expires_in: 86400, xid: 'xid_01' }));
    };

    const tok = await exchangeDomesticOAuthToken({ config: cfg, code: 'jd_c1', fetchImpl: mockFetch, nowMs: fixedNow });
    expect(tok.externalSubjectId).toBe('xid_01');
    const ref = await refreshDomesticOAuthToken({ config: cfg, refreshToken: tok.refreshToken, fetchImpl: mockFetch, nowMs: fixedNow });
    expect(ref.accessToken).toBe('jd_at_2');
  });

  it('拼多多：走 fuwu.pinduoduo.com 授权页，签名调用 pdd.pop.auth.token.create 并取较早过期时间', async () => {
    const cfg = {
      platform: 'pinduoduo' as const,
      appKey: 'pdd_cid',
      appSecret: 'pdd_sec',
      redirectUri: 'http://127.0.0.1:3080/api/domestic/oauth/pinduoduo/callback',
      grantMode: 'authorization_code' as const,
    };
    const auth = buildDomesticAuthorizeUrl(cfg, 'st_pdd');
    expect(auth.authorizeUrl).toContain('https://fuwu.pinduoduo.com/service-market/auth?');

    const mockFetch: typeof fetch = async (_input, init) => {
      const form = new URLSearchParams(String(init?.body ?? ''));
      expect(form.get('type')).toBe('pdd.pop.auth.token.create');
      expect(form.get('sign')).toMatch(/^[A-F0-9]{32}$/);
      // expires_in 给 100000 秒，但 expires_at 只有 3600 秒后，应严格取较早者！
      const earlierSec = Math.floor(fixedNow / 1000) + 3600;
      return new Response(
        JSON.stringify({
          pop_auth_token_create_response: {
            access_token: 'pdd_at',
            refresh_token: 'pdd_rt',
            expires_in: 100000,
            expires_at: earlierSec,
            owner_id: 'mall_99',
            owner_name: '拼多多旗舰店',
            scope: ['pdd.order.list.get'],
          },
        }),
      );
    };

    const tok = await exchangeDomesticOAuthToken({ config: cfg, code: 'pdd_c1', fetchImpl: mockFetch, nowMs: fixedNow });
    expect(tok.externalSubjectId).toBe('mall_99');
    expect(tok.expiresAtUtc).toBe('2026-12-18T13:00:00.000Z');
    expect(tok.scopes).toEqual(['pdd.order.list.get']);
  });

  it('小红书：走 ark.xiaohongshu.com 授权页，小写 MD5 签名调 oauth.getAccessToken 并解析毫秒到期时间', async () => {
    const cfg = {
      platform: 'xiaohongshu' as const,
      appKey: 'xhs_app',
      appSecret: 'xhs_sec',
      redirectUri: 'http://127.0.0.1:3080/api/domestic/oauth/xiaohongshu/callback',
      grantMode: 'authorization_code' as const,
    };
    const auth = buildDomesticAuthorizeUrl(cfg, 'st_xhs');
    expect(auth.authorizeUrl).toContain('https://ark.xiaohongshu.com/ark/authorization?');

    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      expect(body.method).toBe('oauth.getAccessToken');
      expect(body.sign).toMatch(/^[a-f0-9]{32}$/);
      return new Response(
        JSON.stringify({
          success: true,
          error_code: 0,
          data: {
            accessToken: 'xhs_at',
            refreshToken: 'xhs_rt',
            accessTokenExpiresAt: fixedNow + 7 * 86400 * 1000,
            refreshTokenExpiresAt: fixedNow + 14 * 86400 * 1000,
            sellerId: '5f9911aabbccdd0011223344',
            sellerName: '小红书自营旗舰店',
          },
        }),
      );
    };

    const tok = await exchangeDomesticOAuthToken({ config: cfg, code: 'xhs_code', fetchImpl: mockFetch, nowMs: fixedNow });
    expect(tok.externalSubjectId).toBe('5f9911aabbccdd0011223344');
    expect(tok.expiresAtUtc).toBe('2026-12-25T12:00:00.000Z');
  });

  it('微信小店：走官方 /cgi-bin/stable_token 换票与 force_refresh 刷新', async () => {
    const cfg = {
      platform: 'weixin_store' as const,
      appKey: 'wx_appid',
      appSecret: 'wx_secret',
      redirectUri: '',
      grantMode: 'client_credential' as const,
    };
    const auth = buildDomesticAuthorizeUrl(cfg, 'st_wx');
    expect(auth.requiresBrowserRedirect).toBe(false);

    const mockFetch: typeof fetch = async (input, init) => {
      expect(String(input)).toBe('https://api.weixin.qq.com/cgi-bin/stable_token');
      const body = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          access_token: body.force_refresh ? 'wx_at_forced' : 'wx_at_1',
          expires_in: 7200,
        }),
      );
    };

    const tok = await exchangeDomesticOAuthToken({ config: cfg, fetchImpl: mockFetch, nowMs: fixedNow });
    expect(tok.accessToken).toBe('wx_at_1');
    const ref = await refreshDomesticOAuthToken({ config: cfg, refreshToken: '', fetchImpl: mockFetch, nowMs: fixedNow });
    expect(ref.accessToken).toBe('wx_at_forced');
  });
});
