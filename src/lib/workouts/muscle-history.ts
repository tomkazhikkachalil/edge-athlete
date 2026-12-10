// ── The Muscles view's rules (the change note of Dec 9 2026, Part 3) ─────────
// Training → Muscles: hard sets per muscle over a week, a month or three
// months, for the athlete alone. Pure. The SERVER reduces each finished
// workout to its lifts (`muscleSessionOf`: a name, its main and assist
// muscles, how many sets count); the BROWSER does the rest here, because
// "today", "the last 7 days" and "this calendar week" are the athlete's
// clock's, not the server's.
//
// The counting is the card's (muscles.ts): 1 per set for a main muscle, 0.5
// for an assist. This is a quick view: no goal, no target, no advice.

import type { EntryExercise } from './entries';
import { MUSCLE_GROUPS, MUSCLE_REGIONS, type MuscleGroup } from './set-fields';
import { hardSetCount, muscleLevel, musclesOf, type MuscleCount, type MuscleLevel } from './muscles';
import { startOfWeek } from './week';

/** One exercise of a finished workout, as far as muscles go. */
export interface MuscleLift {
  name: string;
  main: MuscleGroup[];
  assist: MuscleGroup[];
  /** The sets that count (not a warm up, with something in them). */
  sets: number;
}

export interface MuscleSession {
  startedAt: string;
  lifts: MuscleLift[];
}

/** A finished workout reduced to its lifts. An exercise with no counted set or no muscle tags is left out (as on the card). */
export function muscleSessionOf(startedAt: string, exercises: EntryExercise[]): MuscleSession {
  const lifts: MuscleLift[] = [];
  for (const e of exercises) {
    const sets = hardSetCount(e);
    if (sets === 0) continue;
    const tags = musclesOf(e);
    if (tags.primary.length === 0 && tags.secondary.length === 0) continue;
    lifts.push({ name: e.name, main: [...tags.primary], assist: [...tags.secondary], sets });
  }
  return { startedAt, lifts };
}

// ── Periods ─────────────────────────────────────────────────────────────────

export type MusclePeriod = 'week' | 'month' | 'quarter';

export const MUSCLE_PERIODS: ReadonlyArray<{ id: MusclePeriod; label: string; days: number }> = [
  { id: 'week', label: 'Week', days: 7 },
  { id: 'month', label: 'Month', days: 30 },
  { id: 'quarter', label: '3 months', days: 90 },
];

export const MUSCLE_PERIOD_DEFAULT: MusclePeriod = 'month';

/** How far back the server reads: the longest period and the one before it. */
export const MUSCLE_HISTORY_DAYS = 180;

/** How many calendar weeks "By week" draws. */
export const MUSCLE_WEEKS = 6;

const DAY_MS = 86_400_000;
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysBefore = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - n);

export interface PeriodWindow {
  /** The first instant of the period: the start of the day `days - 1` days ago. */
  from: number;
  /** The first instant AFTER the period: the start of tomorrow. */
  to: number;
  /** The first instant of the period before it, of the same length; it ends at `from`. */
  prevFrom: number;
}

/** The last 7 / 30 / 90 days ending today, and the same number of days before them. */
export function periodWindow(period: MusclePeriod, now: Date): PeriodWindow {
  const days = MUSCLE_PERIODS.find(p => p.id === period)!.days;
  const today = dayStart(now);
  return { from: daysBefore(today, days - 1).getTime(), to: daysBefore(today, -1).getTime(), prevFrom: daysBefore(today, 2 * days - 1).getTime() };
}

const within = (s: MuscleSession, from: number, to: number) => {
  const t = Date.parse(s.startedAt);
  return t >= from && t < to;
};

// ── Per muscle ──────────────────────────────────────────────────────────────

export interface MuscleStat {
  group: MuscleGroup;
  /** Hard sets: main + half the assist. */
  sets: number;
  /** Sets in which it was a main muscle. */
  main: number;
  /** Sets in which it helped. */
  assist: number;
}

/** Every one of the 20 muscles for the sessions that started in [from, to), in the body's order. */
export function muscleStats(sessions: ReadonlyArray<MuscleSession>, from: number, to: number): MuscleStat[] {
  const main = new Map<MuscleGroup, number>();
  const assist = new Map<MuscleGroup, number>();
  for (const s of sessions) {
    if (!within(s, from, to)) continue;
    for (const lift of s.lifts) {
      for (const m of lift.main) main.set(m, (main.get(m) ?? 0) + lift.sets);
      for (const m of lift.assist) if (!lift.main.includes(m)) assist.set(m, (assist.get(m) ?? 0) + lift.sets);
    }
  }
  return MUSCLE_GROUPS.map(group => {
    const a = main.get(group) ?? 0;
    const b = assist.get(group) ?? 0;
    return { group, sets: a + b * 0.5, main: a, assist: b };
  });
}

/** The figure's input: the trained muscles, highest first, each with its main sets (so a plate that only helped is an outline). */
export function statCounts(stats: ReadonlyArray<MuscleStat>): MuscleCount[] {
  return stats.filter(s => s.sets > 0).map(s => ({ group: s.group, sets: s.sets, main: s.main })).sort((a, b) => b.sets - a.sets);
}

/** "Most worked": the top three by hard sets (fewer when fewer were trained). */
export function mostWorked(stats: ReadonlyArray<MuscleStat>, n = 3): MuscleStat[] {
  return stats.filter(s => s.sets > 0).sort((a, b) => b.sets - a.sets).slice(0, n);
}

/** "Least worked": up to four muscles with the lowest totals, zeros included (ties in the body's order), never one of the most worked. */
export function leastWorked(stats: ReadonlyArray<MuscleStat>, n = 4): MuscleGroup[] {
  const top = new Set(mostWorked(stats).map(s => s.group));
  return stats.filter(s => !top.has(s.group)).sort((a, b) => a.sets - b.sets).slice(0, n).map(s => s.group);
}

// ── Per region ──────────────────────────────────────────────────────────────

export type RegionChange = { kind: 'up' | 'down'; pct: number } | { kind: 'same' } | { kind: 'new' } | null;

/** This period against the one before: under 3 % either way is "Same"; from nothing is "New"; nothing both times says nothing. */
export function regionChange(sets: number, previous: number): RegionChange {
  if (!(sets > 0) && !(previous > 0)) return null;
  if (!(previous > 0)) return { kind: 'new' };
  const pct = ((sets - previous) / previous) * 100;
  if (Math.abs(pct) < 3) return { kind: 'same' };
  return { kind: pct > 0 ? 'up' : 'down', pct: Math.round(Math.abs(pct)) };
}

/** "▲ 12%" / "▼ 25%" / "Same" / "New" / "". The arrow and the word say the direction; the colour only repeats it. */
export function regionChangeText(change: RegionChange): string {
  if (!change) return '';
  if (change.kind === 'same') return 'Same';
  if (change.kind === 'new') return 'New';
  return `${change.kind === 'up' ? '▲' : '▼'} ${change.pct}%`;
}

export interface RegionStat {
  region: string;
  sets: number;
  change: RegionChange;
  level: MuscleLevel;
  /** 0–1 of the highest region. */
  frac: number;
  /** Every muscle of the region, in the body's order — trained or not. */
  muscles: MuscleStat[];
}

/** All six regions, highest first (ties in the body's order), each against the previous period. */
export function regionStats(stats: ReadonlyArray<MuscleStat>, previous: ReadonlyArray<MuscleStat>): RegionStat[] {
  const total = (list: ReadonlyArray<MuscleStat>, muscles: readonly MuscleGroup[]) => list.filter(s => muscles.includes(s.group)).reduce((n, s) => n + s.sets, 0);
  const rows = MUSCLE_REGIONS.map(r => ({ region: r.label, sets: total(stats, r.muscles), prev: total(previous, r.muscles), muscles: stats.filter(s => r.muscles.includes(s.group)) }));
  const highest = Math.max(0, ...rows.map(r => r.sets));
  return rows
    .map(r => ({ region: r.region, sets: r.sets, change: regionChange(r.sets, r.prev), level: muscleLevel(r.sets, highest), frac: highest > 0 ? r.sets / highest : 0, muscles: r.muscles }))
    .sort((a, b) => b.sets - a.sets);
}

const regionMuscles = (region: string): readonly MuscleGroup[] => MUSCLE_REGIONS.find(r => r.label === region)?.muscles ?? [];

/** The hard sets one lift gives a region: its sets for each main muscle in it, half for each assist. */
function liftSetsFor(lift: MuscleLift, muscles: readonly MuscleGroup[]): number {
  let n = 0;
  for (const m of lift.main) if (muscles.includes(m)) n += lift.sets;
  for (const m of lift.assist) if (muscles.includes(m) && !lift.main.includes(m)) n += lift.sets * 0.5;
  return n;
}

export interface RegionWeek {
  /** The Monday the week starts on (local), as a timestamp. */
  weekStart: number;
  /** "Dec 8". */
  label: string;
  sets: number;
  isCurrent: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "By week": the region's hard sets in each of the last six CALENDAR weeks (Monday start), oldest first, whatever period is selected. */
export function regionWeeks(sessions: ReadonlyArray<MuscleSession>, region: string, now: Date, weeks: number = MUSCLE_WEEKS): RegionWeek[] {
  const muscles = regionMuscles(region);
  const current = startOfWeek(now);
  const out: RegionWeek[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = daysBefore(current, 7 * i);
    const end = daysBefore(current, 7 * i - 7);
    let sets = 0;
    for (const s of sessions) if (within(s, start.getTime(), end.getTime())) for (const lift of s.lifts) sets += liftSetsFor(lift, muscles);
    out.push({ weekStart: start.getTime(), label: `${MONTHS[start.getMonth()]} ${start.getDate()}`, sets, isCurrent: i === 0 });
  }
  return out;
}

/** "Top lifts": up to three exercises that gave the region the most hard sets in [from, to), by name (case and spaces folded). */
export function topLifts(sessions: ReadonlyArray<MuscleSession>, region: string, from: number, to: number, n = 3): string[] {
  const muscles = regionMuscles(region);
  const totals = new Map<string, { name: string; sets: number }>();
  for (const s of sessions) {
    if (!within(s, from, to)) continue;
    for (const lift of s.lifts) {
      const sets = liftSetsFor(lift, muscles);
      if (sets === 0) continue;
      const key = lift.name.trim().toLowerCase().replace(/\s+/g, ' ');
      const row = totals.get(key) ?? { name: lift.name.trim(), sets: 0 };
      row.sets += sets;
      totals.set(key, row);
    }
  }
  return [...totals.values()].sort((a, b) => b.sets - a.sets).slice(0, n).map(r => r.name);
}

/** A number of sets as the screen writes it: whole, or with one half ("19.5"). */
export function setsText(sets: number): string {
  return String(Math.round(sets * 2) / 2);
}

/** Where the server's read starts: `MUSCLE_HISTORY_DAYS` back, and a day more so no time zone loses the first day. */
export function muscleHistorySince(now: Date): string {
  return new Date(now.getTime() - (MUSCLE_HISTORY_DAYS + 1) * DAY_MS).toISOString();
}
