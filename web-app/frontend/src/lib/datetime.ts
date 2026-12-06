const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_OR_SQL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2}))?/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Formats a server/DB timestamp string or Date into 'dd-MM-yyyy HH:mm:ss'
 * without applying extra timezone shifts to pre-localized WIB DB strings.
 */
export function formatDateTime(
  value: string | Date | null | undefined,
  fallback = '-'
): string {
  if (!value) return fallback;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return fallback;
    const wib = new Date(value.getTime() + WIB_OFFSET_MS);
    return `${pad2(wib.getUTCDate())}-${pad2(wib.getUTCMonth() + 1)}-${wib.getUTCFullYear()} ${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())}:${pad2(wib.getUTCSeconds())}`;
  }

  const str = String(value).trim();
  const m = ISO_OR_SQL_RE.exec(str);
  if (m) {
    const [, yyyy, mm, dd, hh = '00', ii = '00', ss = '00'] = m;
    return `${dd}-${mm}-${yyyy} ${hh}:${ii}:${ss}`;
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return str;
  const wib = new Date(parsed.getTime() + WIB_OFFSET_MS);
  return `${pad2(wib.getUTCDate())}-${pad2(wib.getUTCMonth() + 1)}-${wib.getUTCFullYear()} ${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())}:${pad2(wib.getUTCSeconds())}`;
}

/**
 * Formats a date-only or timestamp value into 'dd-MM-yyyy'.
 */
export function formatDate(
  value: string | Date | null | undefined,
  fallback = '-'
): string {
  if (!value) return fallback;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return fallback;
    const wib = new Date(value.getTime() + WIB_OFFSET_MS);
    return `${pad2(wib.getUTCDate())}-${pad2(wib.getUTCMonth() + 1)}-${wib.getUTCFullYear()}`;
  }

  const str = String(value).trim();
  const m = ISO_OR_SQL_RE.exec(str);
  if (m) {
    const [, yyyy, mm, dd] = m;
    return `${dd}-${mm}-${yyyy}`;
  }
  return str;
}

/**
 * Formats the live browser Date in Asia/Jakarta (+07:00 WIB) as 'dd-MM-yyyy HH:mm:ss'.
 */
export function formatNowWibDateTime(date: Date = new Date()): string {
  return formatDateTime(date);
}
