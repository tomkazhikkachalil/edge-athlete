// ── A grid tile's "time ago" (profile grid tile, Dec 18 2026) ──
// Pure and zero-import. A tile is small: "about 2 hours ago" does not fit
// beside the counts at 124 px, so the tile says it short, and always as a
// time AGO — "now", "5m ago", "3h ago", "2d ago", "3w ago", "4 mo ago",
// "2y ago". `tileTimeLabel` is the full sentence for a screen reader.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Unit = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';

/** The count and its unit; null for "now" or a date that cannot be read. */
function tileTimeParts(iso: string | null | undefined, now: number): { n: number; unit: Unit } | 'now' | null {
  const at = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(at)) return null;
  const diff = Math.max(0, now - at);
  if (diff < MINUTE) return 'now';
  if (diff < HOUR) return { n: Math.floor(diff / MINUTE), unit: 'minute' };
  if (diff < DAY) return { n: Math.floor(diff / HOUR), unit: 'hour' };
  if (diff < 7 * DAY) return { n: Math.floor(diff / DAY), unit: 'day' };
  if (diff < 30 * DAY) return { n: Math.floor(diff / (7 * DAY)), unit: 'week' };
  if (diff < 365 * DAY) return { n: Math.floor(diff / (30 * DAY)), unit: 'month' };
  return { n: Math.floor(diff / (365 * DAY)), unit: 'year' };
}

const SHORT: Record<Unit, string> = { minute: 'm', hour: 'h', day: 'd', week: 'w', month: ' mo', year: 'y' };

/** The short form. Null for a date that cannot be read (the tile draws no time). */
export function tileTimeAgo(iso: string | null | undefined, now: number = Date.now()): string | null {
  const parts = tileTimeParts(iso, now);
  if (!parts) return null;
  if (parts === 'now') return 'now';
  return `${parts.n}${SHORT[parts.unit]} ago`;
}

/** The long form of the same moment, for assistive tech. */
export function tileTimeLabel(iso: string | null | undefined, now: number = Date.now()): string | null {
  const parts = tileTimeParts(iso, now);
  if (!parts) return null;
  if (parts === 'now') return 'just now';
  return `${parts.n} ${parts.unit}${parts.n === 1 ? '' : 's'} ago`;
}
