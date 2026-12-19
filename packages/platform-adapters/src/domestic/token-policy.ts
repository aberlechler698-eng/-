import { DomesticPlatformId } from './common.js';

/**
 * 中国区 6 大电商平台 Token 生命周期与自动续期策略表（严格遵循各平台官方规则）。
 */
export interface PlatformTokenRefreshPolicy {
  platform: DomesticPlatformId;
  typicalAccessTtlHours: number;
  /** 距离过期多少毫秒以内触发自动续期 */
  refreshBeforeExpiryMs: number;
  /** 过期后是否仍允许使用 refresh_token 自动续期（如京东官方规定过期即不可刷新） */
  allowRefreshAfterExpiry: boolean;
  /** 若有最小提前限制（如小红书必须剩余 ≤30min 或已过期才允许刷新） */
  maxRemainingToRefreshMs?: number;
  /** 调度建议描述 */
  policySummary: string;
}

const HOUR = 3600 * 1000;
const MIN = 60 * 1000;

export const PLATFORM_TOKEN_REFRESH_POLICIES: Record<DomesticPlatformId, PlatformTokenRefreshPolicy> = {
  taobao: {
    platform: 'taobao',
    typicalAccessTtlHours: 24,
    refreshBeforeExpiryMs: 6 * HOUR,
    allowRefreshAfterExpiry: false,
    policySummary: '剩余不足 6 小时自动调用 refresh_token 续期；过期后需重新授权。',
  },
  doudian: {
    platform: 'doudian',
    typicalAccessTtlHours: 168,
    refreshBeforeExpiryMs: 24 * HOUR,
    allowRefreshAfterExpiry: false,
    policySummary: '默认 7 天有效期，到期前 24 小时自动调 /token/refresh 续期。',
  },
  jd: {
    platform: 'jd',
    typicalAccessTtlHours: 24,
    refreshBeforeExpiryMs: 24 * HOUR,
    allowRefreshAfterExpiry: false,
    maxRemainingToRefreshMs: 24 * HOUR,
    policySummary: '官方严格要求仅在到期前 24 小时内刷新，过期后无法刷新须重新授权。',
  },
  pinduoduo: {
    platform: 'pinduoduo',
    typicalAccessTtlHours: 24,
    refreshBeforeExpiryMs: 6 * HOUR,
    allowRefreshAfterExpiry: false,
    policySummary: '到期时间取 expires_at 与 expires_in 较早者，剩余 ≤6 小时自动续期。',
  },
  xiaohongshu: {
    platform: 'xiaohongshu',
    typicalAccessTtlHours: 168,
    refreshBeforeExpiryMs: 30 * MIN,
    allowRefreshAfterExpiry: true,
    maxRemainingToRefreshMs: 30 * MIN,
    policySummary: 'AT 默认 7 天、RT 默认 14 天；仅剩余 ≤30 分钟或已过期时触发续期。',
  },
  weixin_store: {
    platform: 'weixin_store',
    typicalAccessTtlHours: 2,
    refreshBeforeExpiryMs: 10 * MIN,
    allowRefreshAfterExpiry: true,
    policySummary: '稳定版 Token 约 7200 秒，剩余 ≤10 分钟自动调 stable_token(force_refresh=true)。',
  },
};

export interface TokenRefreshDecision {
  action: 'REFRESH_NOW' | 'KEEP' | 'REAUTH_REQUIRED' | 'SKIP_UNBOUND';
  remainingMs: number | null;
  reason: string;
}

/**
 * 依据平台官方策略决定当前店铺 Token 是否应立即自动续期。
 */
export function evaluateTokenRefreshDecision(params: {
  platform: DomesticPlatformId;
  authStatus: string;
  expiresAtUtc: string | null;
  refreshExpiresAtUtc: string | null;
  hasRefreshToken: boolean;
  nowMs?: number;
}): TokenRefreshDecision {
  const { platform, authStatus, expiresAtUtc, refreshExpiresAtUtc, hasRefreshToken } = params;
  const nowMs = params.nowMs ?? Date.now();
  const policy = PLATFORM_TOKEN_REFRESH_POLICIES[platform];

  if (authStatus === 'REVOKED' || authStatus === 'UNBOUND') {
    return { action: 'SKIP_UNBOUND', remainingMs: null, reason: `当前状态为 ${authStatus}，跳过续期。` };
  }

  // 微信小店使用 client_credential + stable_token，不需要 refresh_token
  const canRefresh = platform === 'weixin_store' || hasRefreshToken;

  if (refreshExpiresAtUtc && Date.parse(refreshExpiresAtUtc) <= nowMs && platform !== 'weixin_store') {
    return {
      action: 'REAUTH_REQUIRED',
      remainingMs: 0,
      reason: 'refresh_token 已过期，必须重新走 OAuth 授权。',
    };
  }

  if (!expiresAtUtc) {
    return {
      action: 'KEEP',
      remainingMs: null,
      reason: '未记录到期时间，暂不触发自动续期（可在实网测试时核验）。',
    };
  }

  const remainingMs = Date.parse(expiresAtUtc) - nowMs;

  if (remainingMs <= 0) {
    if (policy.allowRefreshAfterExpiry && canRefresh) {
      return {
        action: 'REFRESH_NOW',
        remainingMs,
        reason: `${platform} 允许过期后自动续期（已过期 ${Math.ceil(Math.abs(remainingMs) / MIN)} 分钟）。`,
      };
    }
    return {
      action: 'REAUTH_REQUIRED',
      remainingMs,
      reason: `${platform} 令牌已过期且不支持过期后刷新（或缺少 refresh_token），请重新授权。`,
    };
  }

  if (remainingMs <= policy.refreshBeforeExpiryMs) {
    if (!canRefresh) {
      return {
        action: 'REAUTH_REQUIRED',
        remainingMs,
        reason: '令牌临近过期但缺少 refresh_token，请重新授权。',
      };
    }
    if (policy.maxRemainingToRefreshMs !== undefined && remainingMs > policy.maxRemainingToRefreshMs) {
      return {
        action: 'KEEP',
        remainingMs,
        reason: `尚未进入 ${platform} 官方允许刷新窗口（剩余 ${Math.ceil(remainingMs / MIN)} 分钟）。`,
      };
    }
    return {
      action: 'REFRESH_NOW',
      remainingMs,
      reason: `进入自动续期窗口（剩余 ${Math.ceil(remainingMs / MIN)} 分钟 ≤ 阈值 ${Math.ceil(policy.refreshBeforeExpiryMs / MIN)} 分钟）。`,
    };
  }

  return {
    action: 'KEEP',
    remainingMs,
    reason: `令牌有效（剩余 ${Math.floor(remainingMs / HOUR)} 小时 ${Math.ceil((remainingMs % HOUR) / MIN)} 分钟）。`,
  };
}
