// ── Training's Calendar (Training tab redesign, Task D, Dec 15 2026) — pure ──
// One month on a Monday-first grid; under a date up to three dots (a workout,
// an activity, a fitness test, a weigh-in); the selected day's entries under
// the grid; the month's other entries as "Earlier this month". Nothing is
// stored: the server sends the month's entries (calendar-server.ts) and this
// file places them in the READER's own calendar, the rule the week maths
// always had (a workout at 11 pm on the 31st is that month's).
//
// The address: `&view=calendar&month=YYYY-MM&day=YYYY-MM-DD`. The current
// month and its default day are not written.

export type CalendarKind = 'workout' | 'activity' | 'test' | 'weighin';

export interface CalendarClip {
  url: string;
  type: 'image' | 'video';
  thumbnailUrl: string | null;
}

interface EntryBase {
  id: string;
  /** A workout or an activity: the ISO instant it started. A test or a weigh-in: its calendar day, YYYY-MM-DD. */
  at: string;
}
export interface CalendarWorkout extends EntryBase {
  kind: 'workout';
  title: string;
  seconds: number;
  /** Sets with anything in them. */
  sets: number;
  volumeLbs: number;
  /** A personal best was set in it. */
  best: boolean;
  /** Its first set clip, in the order the workout was done. */
  clip: CalendarClip | null;
  /** The athlete's side only: finished, and the athlete has not yet decided to post it or keep it off the feed. */
  unposted?: boolean;
}
export interface CalendarActivity extends EntryBase {
  kind: 'activity';
  title: string;
  type: string;
  seconds: number;
  distanceM: number | null;
  /** The provider's name where its terms require a credit beside its data ("Polar"); else null. */
  credit: string | null;
}
export interface CalendarTest extends EntryBase {
  kind: 'test';
  key: string;
  label: string;
  display: string;
}
export interface CalendarWeighIn extends EntryBase {
  kind: 'weighin';
  display: string;
}
export type CalendarEntry = CalendarWorkout | CalendarActivity | CalendarTest | CalendarWeighIn;

export interface CalendarMonth { year: number; /** 1–12 */ month: number }

const pad = (n: number) => String(n).padStart(2, '0');
const DAY = /^((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^((?:19|20)\d{2})-(0[1-9]|1[0-2])$/;
const YEAR = /^(19|20)\d{2}$/;

/** A local calendar day as YYYY-MM-DD. */
export const calendarDayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthKey = (m: CalendarMonth) => `${m.year}-${pad(m.month)}`;
/** A day key as a local date at noon (no DST edge can move the day). */
const dateOf = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)), 12);
/** A real calendar day ("2026-02-30" is not one). */
const realDay = (key: string | null | undefined): key is string => !!key && DAY.test(key) && calendarDayKey(dateOf(key)) === key;

/** The reader's day an entry falls on. */
export function entryDay(entry: Pick<CalendarEntry, 'at'>): string | null {
  if (DAY.test(entry.at)) return entry.at;
  const d = new Date(entry.at);
  return Number.isNaN(d.getTime()) ? null : calendarDayKey(d);
}

/**
 * The month and the day an address names. `month` wins; else a `day`'s month;
 * else an old History address: a `week` is the month its named day
 * is in, a `year` is that year's December (this month when it is this
 * year); else the current month. `day` is kept only when it is in the month.
 */
export function parseCalendarAddress(
  q: { month?: string | null; day?: string | null; week?: string | null; year?: string | null },
  today: Date
): { month: CalendarMonth; day: string | null } {
  const now: CalendarMonth = { year: today.getFullYear(), month: today.getMonth() + 1 };
  const day = realDay(q.day) ? q.day : null;
  let month: CalendarMonth | null = null;
  const m = q.month ? MONTH.exec(q.month) : null;
  if (m) month = { year: Number(m[1]), month: Number(m[2]) };
  else if (day) month = { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
  else if (realDay(q.week)) month = { year: Number(q.week.slice(0, 4)), month: Number(q.week.slice(5, 7)) };
  else if (q.year && YEAR.test(q.year)) month = Number(q.year) === now.year ? now : { year: Number(q.year), month: 12 };
  const at = month ?? now;
  return { month: at, day: day && day.slice(0, 7) === monthKey(at) ? day : null };
}

/** The Calendar's query string. The current month, and no day, write nothing. */
export function calendarSearch(month: CalendarMonth, day: string | null, today: Date): string {
  const base = '?tab=training&view=calendar';
  const current = month.year === today.getFullYear() && month.month === today.getMonth() + 1;
  return `${base}${current ? '' : `&month=${monthKey(month)}`}${day ? `&day=${day}` : ''}`;
}

export function shiftMonth(m: CalendarMonth, by: number): CalendarMonth {
  const d = new Date(m.year, m.month - 1 + by, 1, 12);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

/** The instants the server is asked for: the month in the reader's own time zone, first midnight to the next month's. */
export function monthWindow(m: CalendarMonth): { from: string; to: string; firstDay: string; lastDay: string } {
  const first = new Date(m.year, m.month - 1, 1);
  const next = new Date(m.year, m.month, 1);
  const last = new Date(m.year, m.month, 0, 12);
  return { from: first.toISOString(), to: next.toISOString(), firstDay: calendarDayKey(first), lastDay: calendarDayKey(last) };
}

export interface GridDay { key: string; day: number; inMonth: boolean }

/** The month as whole weeks, Monday first: the days before the 1st and after the last belong to the months beside it. */
export function monthGrid(m: CalendarMonth): GridDay[][] {
  const first = new Date(m.year, m.month - 1, 1, 12);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(m.year, m.month, 0, 12).getDate();
  const weeks: GridDay[][] = [];
  for (let i = -lead; i < days || weeks[weeks.length - 1].length < 7; i++) {
    const d = new Date(m.year, m.month - 1, 1 + i, 12);
    if (weeks.length === 0 || weeks[weeks.length - 1].length === 7) weeks.push([]);
    weeks[weeks.length - 1].push({ key: calendarDayKey(d), day: d.getDate(), inMonth: i >= 0 && i < days });
  }
  return weeks;
}

/** The dots' order, which is also which three stay when a day holds all four kinds. */
export const DOT_ORDER: readonly CalendarKind[] = ['workout', 'activity', 'test', 'weighin'];
export const MAX_DOTS = 3;

/** Each day's dots: one per KIND of entry that day, in the fixed order, three at most. */
export function dayDots(entries: readonly CalendarEntry[]): Map<string, CalendarKind[]> {
  const kinds = new Map<string, Set<CalendarKind>>();
  for (const e of entries) {
    const day = entryDay(e);
    if (!day) continue;
    const set = kinds.get(day);
    if (set) set.add(e.kind);
    else kinds.set(day, new Set([e.kind]));
  }
  const out = new Map<string, CalendarKind[]>();
  for (const [day, set] of kinds) out.set(day, DOT_ORDER.filter(k => set.has(k)).slice(0, MAX_DOTS));
  return out;
}

const instant = (e: CalendarEntry) => (DAY.test(e.at) ? dateOf(e.at).getTime() : Date.parse(e.at));
/** Newest first; on one day, a workout or an activity (which has a time) before a test or a weigh-in (which has only a day). */
const newestFirst = (a: CalendarEntry, b: CalendarEntry) => {
  const da = entryDay(a) ?? '';
  const db = entryDay(b) ?? '';
  if (da !== db) return da < db ? 1 : -1;
  const ta = DAY.test(a.at);
  const tb = DAY.test(b.at);
  if (ta !== tb) return ta ? 1 : -1;
  return instant(b) - instant(a) || DOT_ORDER.indexOf(a.kind) - DOT_ORDER.indexOf(b.kind);
};

/** The entries the reader's month holds (the server's window is in instants and days; this is the last word). */
export function entriesInMonth(entries: readonly CalendarEntry[], m: CalendarMonth): CalendarEntry[] {
  const key = monthKey(m);
  return entries.filter(e => entryDay(e)?.slice(0, 7) === key);
}

/**
 * The day shown when the address names none: today in the current month;
 * in any other month its latest day with an entry (none = no day).
 */
export function defaultDay(entries: readonly CalendarEntry[], m: CalendarMonth, today: Date): string | null {
  if (m.year === today.getFullYear() && m.month === today.getMonth() + 1) return calendarDayKey(today);
  let latest: string | null = null;
  for (const e of entriesInMonth(entries, m)) {
    const day = entryDay(e);
    if (day && (!latest || day > latest)) latest = day;
  }
  return latest;
}

/** One day's entries, newest first. */
export function dayEntries(entries: readonly CalendarEntry[], day: string | null): CalendarEntry[] {
  return day ? entries.filter(e => entryDay(e) === day).sort(newestFirst) : [];
}

/** "Earlier this month": the month's entries on any other day, newest first. */
export function otherEntries(entries: readonly CalendarEntry[], m: CalendarMonth, day: string | null): CalendarEntry[] {
  return entriesInMonth(entries, m).filter(e => entryDay(e) !== day).sort(newestFirst);
}

/** A day that has not come yet: nothing can be logged on it. */
export const isFutureDay = (day: string, today: Date) => day > calendarDayKey(today);

/** The date the "+" hands the back-dated editor (`?date=`): a real day, today or earlier; anything else is no date. */
export function logPastDay(raw: string | null | undefined, today: Date): string | null {
  return realDay(raw) && !isFutureDay(raw, today) ? raw : null;
}

/** "Monday, December 14" — and "Today" on the reader's own day. */
export function dayHeading(day: string, today: Date, locale: string = 'en-US'): string {
  if (day === calendarDayKey(today)) return 'Today';
  return dateOf(day).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
}

/** "Dec 14" — a row's date. */
export function shortDay(day: string, locale: string = 'en-US'): string {
  return dateOf(day).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

export function monthHeading(m: CalendarMonth, locale: string = 'en-US'): string {
  return new Date(m.year, m.month - 1, 1, 12).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

/** The two-letter column heads, Monday first. */
export const WEEKDAY_HEADS: readonly { short: string; long: string }[] = [
  { short: 'M', long: 'Monday' }, { short: 'T', long: 'Tuesday' }, { short: 'W', long: 'Wednesday' }, { short: 'T', long: 'Thursday' },
  { short: 'F', long: 'Friday' }, { short: 'S', long: 'Saturday' }, { short: 'S', long: 'Sunday' },
];
