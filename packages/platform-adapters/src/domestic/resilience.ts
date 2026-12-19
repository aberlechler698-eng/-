import { DomesticPlatformId, FetchLike } from './common.js';

/**
 * 统一的开放平台网络韧性层（参考电商开放平台高可用网关标准实践）：
 * 1. 单次请求超时（AbortController），避免网关挂起拖死调度器或 API 线程。
 * 2. 平台级 QPS 节流（令牌最小间隔控制），防止并发突发触发 429 限流封禁。
 * 3. 指数退避 + 随机抖动重试：覆盖网络异常、HTTP 429/500/502/503/504 以及常见平台业务限流码。
 */

export interface ResilientFetchOptions {
  platform: DomesticPlatformId;
  fetchImpl?: FetchLike;
  /** 单次请求超时（毫秒），默认 15000ms */
  timeoutMs?: number;
  /** 最大重试次数（不含首次请求），默认 3 次 */
  maxRetries?: number;
  /** 退避基础间隔（毫秒），默认 400ms */
  baseDelayMs?: number;
  /** 退避最大间隔（毫秒），默认 8000ms */
  maxDelayMs?: number;
  /** 平台级最小请求间隔（毫秒）= 1000 / QPS，默认按平台官方限流设置 */
  minIntervalMs?: number;
  /** 可注入 sleep 函数（便于单元测试零等待验证重试与退避曲线） */
  sleepFn?: (ms: number) => Promise<void>;
  /** 可注入随机源（0..1），用于确定性测试 */
  randomFn?: () => number;
  /** 每次重试时回调（用于日志/指标记录） */
  onRetry?: (info: { platform: DomesticPlatformId; attempt: number; delayMs: number; reason: string }) => void;
}

/** 6 个国内平台保守的默认 QPS 最小间隔（毫秒），确保不触碰官方频控红线 */
export const DEFAULT_PLATFORM_MIN_INTERVAL_MS: Record<DomesticPlatformId, number> = {
  taobao: 200,       // ~5 req/s
  doudian: 200,      // ~5 req/s
  jd: 250,           // ~4 req/s
  pinduoduo: 250,    // ~4 req/s
  xiaohongshu: 350,  // ~3 req/s
  weixin_store: 200, // ~5 req/s
};

/** 常见可重试的国内平台业务限流 / 临时抖动错误码 */
const RETRYABLE_PLATFORM_CODES: Record<DomesticPlatformId, Set<string>> = {
  taobao: new Set(['7', 'isp.top-remote-connection-timeout', 'isp.top-api-service-unavailable', 'accesscontrol.limited-by-api-access-count']),
  doudian: new Set(['50002', '60000', '10001']),
  jd: new Set(['63', '67', '19', 'isp.service-unavailable']),
  pinduoduo: new Set(['50001', '50002', '70031', '70032']),
  xiaohongshu: new Set(['429', '50000', '30001']),
  weixin_store: new Set(['-1', '45009', '45011']),
};

const lastRequestAtByPlatform = new Map<DomesticPlatformId, number>();

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function resetPlatformRateLimiter(platform?: DomesticPlatformId): void {
  if (platform) lastRequestAtByPlatform.delete(platform);
  else lastRequestAtByPlatform.clear();
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 504);
}

/**
 * 检查业务 JSON 信封是否命中平台限流或服务暂时不可用错误码。
 */
export function detectRetryableBizError(
  platform: DomesticPlatformId,
  payload: unknown,
): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const codes = RETRYABLE_PLATFORM_CODES[platform];

  // 淘宝 / 京东 / 拼多多通用 error_response
  if (obj.error_response && typeof obj.error_response === 'object') {
    const err = obj.error_response as Record<string, unknown>;
    const code = String(err.code ?? err.error_code ?? '');
    const subCode = String(err.sub_code ?? '');
    if (codes.has(code) || (subCode && codes.has(subCode))) {
      return `biz_error code=${code || subCode}`;
    }
  }

  // 抖店 / 京东顶层 code
  if (obj.code !== undefined) {
    const code = String(obj.code);
    if (codes.has(code)) {
      return `biz_error code=${code}`;
    }
  }

  // 小红书 error_code
  if (obj.error_code !== undefined) {
    const code = String(obj.error_code);
    if (codes.has(code)) {
      return `biz_error error_code=${code}`;
    }
  }

  // 微信小店 errcode
  if (obj.errcode !== undefined) {
    const code = String(obj.errcode);
    if (codes.has(code)) {
      return `biz_error errcode=${code}`;
    }
  }

  return null;
}

export function computeExponentialBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  randomFn: () => number,
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)));
  // Full Jitter ±25% 区间，防止多店铺并发雪崩重试
  const jitterFactor = 0.75 + randomFn() * 0.5;
  return Math.max(0, Math.round(exp * jitterFactor));
}

/**
 * 执行带超时、QPS 节流与指数退避重试的平台请求。
 * 保证克隆响应体探测业务限流码时，调用方仍可安全调用 resp.json()。
 */
export async function resilientFetch(
  url: string,
  init: RequestInit | undefined,
  options: ResilientFetchOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15000;
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 400;
  const maxDelayMs = options.maxDelayMs ?? 8000;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_PLATFORM_MIN_INTERVAL_MS[options.platform];
  const sleepFn = options.sleepFn ?? defaultSleep;
  const randomFn = options.randomFn ?? Math.random;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // 平台级 QPS 间隔节流
    if (minIntervalMs > 0) {
      const prevTs = lastRequestAtByPlatform.get(options.platform) ?? 0;
      const elapsed = Date.now() - prevTs;
      if (elapsed < minIntervalMs) {
        await sleepFn(minIntervalMs - elapsed);
      }
    }
    lastRequestAtByPlatform.set(options.platform, Date.now());

    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    if (init?.signal) {
      if (init.signal.aborted) controller.abort();
      else init.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    try {
      const resp = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });

      if (timer) clearTimeout(timer);

      // HTTP 429 / 5xx 自动退避重试
      if (isRetryableHttpStatus(resp.status) && attempt < maxRetries) {
        const retryAfterRaw = resp.headers.get('retry-after');
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(maxDelayMs, retryAfterSec * 1000)
            : computeExponentialBackoffMs(attempt + 1, baseDelayMs, maxDelayMs, randomFn);
        const reason = `HTTP ${resp.status}`;
        options.onRetry?.({ platform: options.platform, attempt: attempt + 1, delayMs, reason });
        await sleepFn(delayMs);
        continue;
      }

      // 探测 JSON 响应中的平台业务限流/临时抖动错误码
      if (resp.ok && attempt < maxRetries) {
        const contentType = resp.headers.get('content-type') ?? '';
        if (!contentType || contentType.includes('json')) {
          const cloned = await resp.clone().json().catch(() => null);
          const bizReason = detectRetryableBizError(options.platform, cloned);
          if (bizReason) {
            const delayMs = computeExponentialBackoffMs(attempt + 1, baseDelayMs, maxDelayMs, randomFn);
            options.onRetry?.({ platform: options.platform, attempt: attempt + 1, delayMs, reason: bizReason });
            await sleepFn(delayMs);
            continue;
          }
        }
      }

      return resp;
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastError = err;
      if (attempt >= maxRetries) {
        break;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const reason = isAbort ? `请求超时（>${timeoutMs}ms）` : err instanceof Error ? err.message : String(err);
      const delayMs = computeExponentialBackoffMs(attempt + 1, baseDelayMs, maxDelayMs, randomFn);
      options.onRetry?.({ platform: options.platform, attempt: attempt + 1, delayMs, reason });
      await sleepFn(delayMs);
    }
  }

  throw lastError instanceof Error
    ? new Error(`[${options.platform.toUpperCase()}] 请求重试 ${maxRetries} 次后仍失败：${lastError.message}`)
    : new Error(`[${options.platform.toUpperCase()}] 请求重试 ${maxRetries} 次后仍失败`);
}

/**
 * 将普通 fetchImpl 包装成具备超时、QPS 限流和退避重试能力的 FetchLike。
 */
export function createResilientFetch(options: ResilientFetchOptions): FetchLike {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return resilientFetch(url, init, options);
  };
}
