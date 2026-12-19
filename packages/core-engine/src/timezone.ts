import { DateTime, FixedOffsetZone, IANAZone } from 'luxon';

export interface ParsedTimestampResult {
  ok: true;
  utcIso: string;
  utcMillis: number;
  resolvedZone: string;
}

export interface ParsedTimestampError {
  ok: false;
  code: 'UNKNOWN_TIMEZONE' | 'INVALID_TIMESTAMP';
  message: string;
}

export type TimestampParseOutcome = ParsedTimestampResult | ParsedTimestampError;

const EXPLICIT_OFFSET_RE = /(Z|[+-]\d{2}:?\d{2})$/i;
const UTC_OFFSET_ZONE_RE = /^UTC([+-])(\d{1,2})(?::?(\d{2}))?$/i;
const SIMPLE_OFFSET_ZONE_RE = /^([+-])(\d{2}):?(\d{2})$/;

/**
 * 严格校验并解析时区字符串：
 * 支持标准 IANA 时区（如 America/Los_Angeles、Europe/Berlin、UTC）以及显式偏移（如 UTC+8、+08:00）。
 * 遇到无法识别的缩写或非法名称时拒绝猜测，避免把错误时间静默换算成 UTC。
 */
export function validateTimezone(tz: string | null | undefined): { valid: boolean; normalized: string } {
  if (!tz || !tz.trim()) {
    return { valid: false, normalized: '' };
  }
  const raw = tz.trim();
  if (raw.toUpperCase() === 'UTC' || raw.toUpperCase() === 'GMT') {
    return { valid: true, normalized: 'UTC' };
  }

  const utcMatch = raw.match(UTC_OFFSET_ZONE_RE);
  if (utcMatch) {
    const sign = utcMatch[1] === '+' ? 1 : -1;
    const hours = Number(utcMatch[2]);
    const mins = Number(utcMatch[3] ?? '0');
    if (hours <= 14 && mins < 60) {
      const zone = FixedOffsetZone.instance(sign * (hours * 60 + mins));
      if (zone.isValid) {
        return { valid: true, normalized: zone.name };
      }
    }
    return { valid: false, normalized: raw };
  }

  const simpleMatch = raw.match(SIMPLE_OFFSET_ZONE_RE);
  if (simpleMatch) {
    const sign = simpleMatch[1] === '+' ? 1 : -1;
    const hours = Number(simpleMatch[2]);
    const mins = Number(simpleMatch[3]);
    if (hours <= 14 && mins < 60) {
      const zone = FixedOffsetZone.instance(sign * (hours * 60 + mins));
      if (zone.isValid) {
        return { valid: true, normalized: zone.name };
      }
    }
    return { valid: false, normalized: raw };
  }

  if (IANAZone.isValidZone(raw)) {
    return { valid: true, normalized: raw };
  }

  return { valid: false, normalized: raw };
}

/**
 * 按原始时区与偏移解析时间并统一转为 UTC。
 * 若行级时区非法或无法解析，明确返回 UNKNOWN_TIMEZONE，由上层归入待核对清单。
 */
export function parseTimestampToUtc(
  rawValue: string | number | Date | null | undefined,
  rowTimezone?: string | null,
  fallbackShopTimezone?: string | null,
): TimestampParseOutcome {
  if (rawValue === null || rawValue === undefined || String(rawValue).trim() === '') {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: '时间字段为空',
    };
  }

  // 如果行级显式传了时区，必须先严格校验（即使时间串本身带偏移，非法时区也要提示）
  if (rowTimezone && rowTimezone.trim() !== '') {
    const check = validateTimezone(rowTimezone);
    if (!check.valid) {
      return {
        ok: false,
        code: 'UNKNOWN_TIMEZONE',
        message: `无法解析的时区标识：${rowTimezone.trim()}`,
      };
    }
  }

  if (rawValue instanceof Date) {
    if (Number.isNaN(rawValue.getTime())) {
      return { ok: false, code: 'INVALID_TIMESTAMP', message: '无效的日期对象' };
    }
    const dt = DateTime.fromJSDate(rawValue, { zone: 'UTC' });
    return {
      ok: true,
      utcIso: dt.toISO()!,
      utcMillis: dt.toMillis(),
      resolvedZone: 'UTC',
    };
  }

  // 支持 Excel 序列号日期（基于 1899-12-30，配合站点时区解析）
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const tzCheck = validateTimezone(rowTimezone || fallbackShopTimezone);
    if (!tzCheck.valid) {
      return {
        ok: false,
        code: 'UNKNOWN_TIMEZONE',
        message: `Excel 数值时间缺少有效时区：${rowTimezone || fallbackShopTimezone || '(空)'}`,
      };
    }
    const excelEpochUtc = Date.UTC(1899, 11, 30);
    const pseudoUtc = DateTime.fromMillis(excelEpochUtc + Math.round(rawValue * 86400 * 1000), {
      zone: 'UTC',
    });
    const zoned = DateTime.fromObject(
      {
        year: pseudoUtc.year,
        month: pseudoUtc.month,
        day: pseudoUtc.day,
        hour: pseudoUtc.hour,
        minute: pseudoUtc.minute,
        second: pseudoUtc.second,
      },
      { zone: tzCheck.normalized },
    );
    if (!zoned.isValid) {
      return { ok: false, code: 'INVALID_TIMESTAMP', message: `无法解析 Excel 时间数值：${rawValue}` };
    }
    const utc = zoned.toUTC();
    return {
      ok: true,
      utcIso: utc.toISO()!,
      utcMillis: utc.toMillis(),
      resolvedZone: tzCheck.normalized,
    };
  }

  const text = String(rawValue).trim();

  // 情况 1：时间字符串自带显式时区偏移（例如 Z / +08:00 / -07:00）
  if (EXPLICIT_OFFSET_RE.test(text)) {
    const normalizedIso = text.includes('T') ? text : text.replace(' ', 'T');
    const dt = DateTime.fromISO(normalizedIso, { setZone: true });
    if (!dt.isValid) {
      return {
        ok: false,
        code: 'INVALID_TIMESTAMP',
        message: `带偏移的时间格式无法解析：${text}`,
      };
    }
    const utc = dt.toUTC();
    return {
      ok: true,
      utcIso: utc.toISO()!,
      utcMillis: utc.toMillis(),
      resolvedZone: dt.zoneName ?? 'UTC',
    };
  }

  // 情况 2：无偏移的本地时间字符串，必须依赖有效的行级时区或店铺报表时区
  const chosenTz = rowTimezone && rowTimezone.trim() !== '' ? rowTimezone : fallbackShopTimezone;
  const tzCheck = validateTimezone(chosenTz);
  if (!tzCheck.valid) {
    return {
      ok: false,
      code: 'UNKNOWN_TIMEZONE',
      message: `时间“${text}”无时区偏移且无法解析时区：${chosenTz || '(未配置)'}`,
    };
  }

  const candidates = [
    () => DateTime.fromISO(text.replace(' ', 'T'), { zone: tzCheck.normalized }),
    () => DateTime.fromFormat(text, 'yyyy-MM-dd HH:mm:ss', { zone: tzCheck.normalized }),
    () => DateTime.fromFormat(text, 'yyyy/MM/dd HH:mm:ss', { zone: tzCheck.normalized }),
    () => DateTime.fromFormat(text, 'yyyy-MM-dd HH:mm', { zone: tzCheck.normalized }),
    () => DateTime.fromFormat(text, 'yyyy/MM/dd HH:mm', { zone: tzCheck.normalized }),
    () => DateTime.fromFormat(text, 'MM/dd/yyyy HH:mm:ss', { zone: tzCheck.normalized }),
    () => DateTime.fromFormat(text, 'yyyy-MM-dd', { zone: tzCheck.normalized }),
  ];

  for (const parseFn of candidates) {
    const dt = parseFn();
    if (dt.isValid) {
      const utc = dt.toUTC();
      return {
        ok: true,
        utcIso: utc.toISO()!,
        utcMillis: utc.toMillis(),
        resolvedZone: tzCheck.normalized,
      };
    }
  }

  return {
    ok: false,
    code: 'INVALID_TIMESTAMP',
    message: `无法解析的时间格式：${text}`,
  };
}

/**
 * 将 UTC ISO 时间格式化为站点当地时间（用于界面展示）
 */
export function formatUtcInSiteTimezone(utcIso: string, siteTimezone: string): string {
  const tzCheck = validateTimezone(siteTimezone);
  const targetZone = tzCheck.valid ? tzCheck.normalized : 'UTC';
  const dt = DateTime.fromISO(utcIso, { zone: 'UTC' }).setZone(targetZone);
  if (!dt.isValid) return utcIso;
  return `${dt.toFormat('yyyy-MM-dd HH:mm:ss')} (${dt.offsetNameShort || targetZone})`;
}

/**
 * 将半开区间 [startUtc, endUtc) 格式化为人类可读的站点日期标签
 */
export function formatRangeLabel(startUtc: string, endUtc: string, siteTimezone: string): string {
  const tzCheck = validateTimezone(siteTimezone);
  const targetZone = tzCheck.valid ? tzCheck.normalized : 'UTC';
  const s = DateTime.fromISO(startUtc, { zone: 'UTC' }).setZone(targetZone);
  // 终点不计入，展示上减 1 秒以便运营一眼看清对应自然日
  const eInclusive = DateTime.fromISO(endUtc, { zone: 'UTC' }).minus({ seconds: 1 }).setZone(targetZone);
  if (!s.isValid || !eInclusive.isValid) {
    return `${startUtc} ~ ${endUtc}`;
  }
  return `${s.toFormat('MM-dd HH:mm')} 至 ${eInclusive.toFormat('MM-dd HH:mm')} (${targetZone})`;
}
