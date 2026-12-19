// ── A grid tile's "time ago" (profile grid tile, Dec 18 2026) ──
// Pure and zero-import. A tile is small: "about 2 hours ago" does not fit
// beside the counts at 124 px, so the tile says it short — "now", "5m", "3h",
// "2d", "3w", then the date ("Mar 4"; with the year once it is another year).
// `tileTimeLabel` is the full sentence for a screen reader.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The short form. Null for a date that cannot be read (the tile draws no time). */
export function tileTimeAgo(iso: string | null | undefined, now: number = Date.now()): string | null {
  const at = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(at)) return null;
  const diff = Math.max(0, now - at);
  if (diff < MINUTE) return 'now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d`;
  if (diff < 5 * 7 * DAY) return `${Math.floor(diff / (7 * DAY))}w`;
  const then = new Date(at);
  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return sameYear ? `${MONTHS[then.getMonth()]} ${then.getDate()}` : `${MONTHS[then.getMonth()]} ${then.getFullYear()}`;
}

/** The long form of the same moment, for assistive tech. */
export function tileTimeLabel(iso: string | null | undefined, now: number = Date.now()): string | null {
  const short = tileTimeAgo(iso, now);
  if (!short) return null;
  if (short === 'now') return 'just now';
  const unit = short.slice(-1);
  const n = Number(short.slice(0, -1));
  const word = unit === 'm' ? 'minute' : unit === 'h' ? 'hour' : unit === 'd' ? 'day' : unit === 'w' ? 'week' : null;
  if (!word || !Number.isFinite(n)) return short;
  return `${n} ${word}${n === 1 ? '' : 's'} ago`;
}
