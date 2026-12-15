// ── Training → Progress (Training tab redesign, Task B, Dec 15 2026) ─────────
// Pure, zero-import. The rules of the Progress tab: the range a lift's chart
// (and, from Task C, the muscle map) reads over, what a lift's card says for
// that range, the order of the picker row, the two clips of "Then and now",
// and the Records filters. Every number is folded from what the readers
// already hand over (exercise-list.ts, metric-stats.ts); nothing is stored.

export type ProgressRange = '1m' | '3m' | '1y' | 'all';

/** A range is a count of days back from now, the way the muscle map counts its periods (rolling, never a calendar month). */
export const PROGRESS_RANGES: ReadonlyArray<{ id: ProgressRange; label: string; days: number | null; words: string }> = [
  { id: '1m', label: '1M', days: 30, words: 'the last month' },
  { id: '3m', label: '3M', days: 90, words: 'the last 3 months' },
  { id: '1y', label: '1Y', days: 365, words: 'the last year' },
  { id: 'all', label: 'All', days: null, words: 'all time' },
];

export const DEFAULT_PROGRESS_RANGE: ProgressRange = '3m';

/** The range a URL names; anything else is the default (3M). */
export function parseProgressRange(value: string | null | undefined): ProgressRange {
  return PROGRESS_RANGES.some(r => r.id === value) ? (value as ProgressRange) : DEFAULT_PROGRESS_RANGE;
}

/** The instant a range starts at, in ms; null for "All". */
export function rangeStart(range: ProgressRange, now: number): number | null {
  const days = PROGRESS_RANGES.find(r => r.id === range)?.days ?? null;
  return days === null ? null : now - days * 86_400_000;
}

export interface RangeView<T> {
  /** The points inside the range, oldest first. */
  points: T[];
  /** The greatest value in range; null with no point. */
  top: number | null;
  /** Which point holds it: the FIRST to reach it (a best is set once; a later session that equals it did not set it). -1 with no point. */
  topIndex: number;
  /** The latest point minus the first, to two decimals; null with fewer than two points. */
  change: number | null;
}

/**
 * One lift over a range. `points` arrive oldest first (exercise-list.ts
 * `sessionChartPoints`), each one session's own best of the charted kind.
 */
export function liftInRange<T extends { startedAt: string }>(points: readonly T[], valueOf: (p: T) => number, range: ProgressRange, now: number): RangeView<T> {
  const start = rangeStart(range, now);
  const inside = start === null ? [...points] : points.filter(p => Date.parse(p.startedAt) >= start);
  if (inside.length === 0) return { points: [], top: null, topIndex: -1, change: null };
  let topIndex = 0;
  for (let i = 1; i < inside.length; i++) if (valueOf(inside[i]) > valueOf(inside[topIndex])) topIndex = i;
  const change = inside.length < 2 ? null : Math.round((valueOf(inside[inside.length - 1]) - valueOf(inside[0])) * 100) / 100;
  return { points: inside, top: valueOf(inside[topIndex]), topIndex, change };
}

/**
 * The picker row's lifts: the most trained first (sessions, then the most
 * recently trained, then the name). With the sessions private a visitor gets
 * no counts and no dates: the order is the name's.
 */
export function orderLifts<T extends { name: string; sessions: number | null; lastAt: string | null }>(list: readonly T[]): T[] {
  return [...list].sort(
    (a, b) => (b.sessions ?? 0) - (a.sessions ?? 0) || (b.lastAt ? Date.parse(b.lastAt) : 0) - (a.lastAt ? Date.parse(a.lastAt) : 0) || a.name.localeCompare(b.name)
  );
}

/**
 * "Then and now": the first and the latest session in range that have a clip
 * of this lift. Fewer than two sessions with a clip: nothing (the row hides).
 */
export function thenAndNow<T extends { sessionId: string; startedAt: string }>(clips: readonly T[], range: ProgressRange, now: number): [T, T] | null {
  const start = rangeStart(range, now);
  const seen = new Set<string>();
  const inside: T[] = [];
  for (const c of [...clips].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))) {
    if (start !== null && Date.parse(c.startedAt) < start) continue;
    if (seen.has(c.sessionId)) continue;
    seen.add(c.sessionId);
    inside.push(c);
  }
  return inside.length < 2 ? null : [inside[0], inside[inside.length - 1]];
}

export type RecordsFilter = 'all' | 'lifts' | 'tests' | 'month';

export const RECORDS_FILTERS: ReadonlyArray<{ id: RecordsFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'lifts', label: 'Lifts' },
  { id: 'tests', label: 'Tests' },
  { id: 'month', label: 'This month' },
];

export function parseRecordsFilter(value: string | null | undefined): RecordsFilter {
  return RECORDS_FILTERS.some(f => f.id === value) ? (value as RecordsFilter) : 'all';
}

/** One personal best on the Records grid: a lift's headline best or a test's best value. `at` is the day it was set (an ISO instant or a YYYY-MM-DD), null when that is private. */
export interface RecordEntry {
  kind: 'lift' | 'test';
  at: string | null;
}

/** A calendar day, in the reader's own time: a bare date is that day, an instant is the day it fell on for the reader. */
function yearMonth(at: string): string {
  const bare = /^(\d{4})-(\d{2})-\d{2}$/.exec(at);
  if (bare) return `${bare[1]}-${bare[2]}`;
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** The records a filter keeps. "This month" is the reader's calendar month; a best with no date is never this month's. */
export function filterRecords<T extends RecordEntry>(records: readonly T[], filter: RecordsFilter, now: Date): T[] {
  if (filter === 'lifts') return records.filter(r => r.kind === 'lift');
  if (filter === 'tests') return records.filter(r => r.kind === 'test');
  if (filter === 'month') {
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return records.filter(r => r.at !== null && yearMonth(r.at) === month);
  }
  return [...records];
}
