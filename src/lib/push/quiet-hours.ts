/**
 * Quiet hours for phone notifications (mig 348, Dec 18 2026). Pure, no imports.
 *
 * Tom's rules: the SOCIAL notifications wait during a person's quiet hours
 * and are sent when the hours end; anything time-sensitive (a reminder, an
 * event change, a live round, a carpool, a safety alert, a guardian's ask)
 * buzzes at any hour. On for everyone by default, 22:00 to 08:00 on the
 * person's own clock; they can turn it off and set their own hours.
 *
 * Only the BUZZ waits. The bell and the icon's number show everything at once.
 */

/** Held during quiet hours. A type is NOT held unless it is named here. */
export const QUIET_TYPES: ReadonlySet<string> = new Set([
  'like',
  'comment',
  'comment_reply',
  'mention',
  'tag',
  'achievement',
  'follow_request',
  'follow_accepted',
  'new_follower',
  'new_message',
]);

export const MINUTES_IN_DAY = 1440;
export const QUIET_DEFAULT_START_MIN = 22 * 60;
export const QUIET_DEFAULT_END_MIN = 8 * 60;
/** The pickers move in half hours. */
export const QUIET_STEP_MIN = 30;

export interface QuietPrefs {
  enabled: boolean;
  startMin: number;
  endMin: number;
}

export const QUIET_DEFAULTS: QuietPrefs = { enabled: true, startMin: QUIET_DEFAULT_START_MIN, endMin: QUIET_DEFAULT_END_MIN };

const isMinute = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < MINUTES_IN_DAY;

/** A time the pickers can produce. */
export function isQuietMinute(v: unknown): v is number {
  return isMinute(v) && v % QUIET_STEP_MIN === 0;
}

/** A stored row (or none) → the person's quiet hours. Anything unreadable falls back to the default, never to "off". */
export function quietPrefsFrom(row: { quiet_hours_enabled?: boolean | null; quiet_start_min?: number | null; quiet_end_min?: number | null } | null | undefined): QuietPrefs {
  const startMin = isMinute(row?.quiet_start_min) ? row.quiet_start_min : QUIET_DEFAULT_START_MIN;
  const endMin = isMinute(row?.quiet_end_min) ? row.quiet_end_min : QUIET_DEFAULT_END_MIN;
  if (startMin === endMin) return { ...QUIET_DEFAULTS, enabled: row?.quiet_hours_enabled !== false };
  return { enabled: row?.quiet_hours_enabled !== false, startMin, endMin };
}

/** The minute of the day (0–1439) on the wall clock of `timeZone`, or null when the zone cannot be read. */
export function localMinuteOfDay(timeZone: string | null | undefined, now: number): number | null {
  if (!timeZone) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(now));
    const hour = Number(parts.find(p => p.type === 'hour')?.value);
    const minute = Number(parts.find(p => p.type === 'minute')?.value);
    const total = hour * 60 + minute;
    return isMinute(total) ? total : null;
  } catch {
    return null;
  }
}

/** Inside [start, end) on a clock that wraps at midnight. */
export function inQuietWindow(startMin: number, endMin: number, minute: number): boolean {
  if (startMin === endMin) return false;
  return startMin < endMin ? minute >= startMin && minute < endMin : minute >= startMin || minute < endMin;
}

/** Is it this person's quiet time now? An unknown zone is never quiet: a buzz is not lost to a guess. */
export function isQuietNow(prefs: QuietPrefs, timeZone: string | null | undefined, now: number): boolean {
  if (!prefs.enabled) return false;
  const minute = localMinuteOfDay(timeZone, now);
  return minute !== null && inQuietWindow(prefs.startMin, prefs.endMin, minute);
}

/** Does this row wait? */
export function shouldHold(type: string, prefs: QuietPrefs, timeZone: string | null | undefined, now: number): boolean {
  return QUIET_TYPES.has(type) && isQuietNow(prefs, timeZone, now);
}

/**
 * When the quiet hours that hold `now` end. Counted in wall-clock minutes, so
 * on the two nights a year the clocks change it can be an hour out; the
 * release looks at the clock again and holds once more if it is still quiet.
 */
export function quietEndsAt(prefs: QuietPrefs, timeZone: string | null | undefined, now: number): number | null {
  const minute = localMinuteOfDay(timeZone, now);
  if (minute === null || !isQuietNow(prefs, timeZone, now)) return null;
  const wait = (prefs.endMin - minute + MINUTES_IN_DAY) % MINUTES_IN_DAY || MINUTES_IN_DAY;
  return Math.floor(now / 60_000) * 60_000 + wait * 60_000;
}

/** The person's clock is their most recently used device's. */
export function zoneOf(devices: ReadonlyArray<{ time_zone?: string | null; updated_at?: string | null }>): string | null {
  let best: { zone: string; at: string } | null = null;
  for (const d of devices) {
    if (!d.time_zone) continue;
    const at = d.updated_at ?? '';
    if (!best || at > best.at) best = { zone: d.time_zone, at };
  }
  return best?.zone ?? null;
}

/** "22:00" for a minute of the day (the pickers' value; the label is the browser's locale). */
export function minuteToClock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
