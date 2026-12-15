// ── Training's Exercises view: one row per exercise, one page per exercise ───
// Training redesign PR 5 (Nov 11 2026). Pure. The best apps keep an exercise's
// records, chart and history on the exercise's own page (Strong, Hevy,
// Boostcamp); here they were a five-column table, a chart behind a chip
// picker and a trophy wall, each naming the lift its own way. This file is
// what a list row and a detail page are made of — every number still derived
// from the sets (prs.ts), nothing stored.

import { BODY_AREAS, EXERCISE_MAP, type BodyArea } from '@/lib/workout-config';
import { formatSetLine } from './summary';
import { beats, bestsOf, exerciseIdOf, foldBests, PR_KIND_RANK, type ExerciseBests, type PrKind } from './prs';
import type { EntryExercise } from './entries';

/** One completed session, as the readers hand it over (oldest or newest first — the functions sort). */
export interface ExerciseSession {
  id: string;
  startedAt: string;
  title: string;
  exercises: EntryExercise[];
  /** PR 6: a tested max (tested-max.ts) — a best the athlete typed in. It counts in the bests and raises the bar; it is not a workout and is never a record. */
  tested?: boolean;
}

export interface ExerciseSummary {
  ref: string;
  name: string;
  area: BodyArea;
  bests: ExerciseBests;
  /** The ONE number the list shows: the strongest kind this exercise has (heaviest → reps → hold → …). */
  headline: { kind: PrKind; value: number } | null;
  /** When it was last trained, and in how many sessions. */
  lastAt: string;
  sessions: number;
  /** Task B (Records): when the headline best was SET — the first session to reach it — and that session (null for a tested max, which is no workout). */
  bestAt: string | null;
  bestSession: string | null;
}

/**
 * ONE session's bests, as every fold takes them. A tested max (PR 6) is a
 * number typed in, not work done: it sets the weight, the estimate and the
 * reps to beat, and has NO volume — otherwise its single rep would be a
 * "session volume" of 225 lbs and the first real workout after it a record.
 */
export function sessionBests(s: Pick<ExerciseSession, 'exercises' | 'tested'>): Map<string, ExerciseBests> {
  const bests = bestsOf(s.exercises);
  if (s.tested) for (const [ref, b] of bests) bests.set(ref, { ...b, volume: null });
  return bests;
}

/** The catalog's label and area for an identity; a name the catalog does not know keeps its own and is "Other". */
export function describeExercise(ref: string, fallbackName: string): { name: string; area: BodyArea } {
  const def = EXERCISE_MAP[ref];
  return def ? { name: def.label, area: def.bodyArea } : { name: fallbackName, area: 'other' };
}

/** What a row leads with: a weight if it has one, else reps, else a hold; the estimate and the volume are the page's. */
const HEADLINE_RANK: readonly PrKind[] = ['heaviest', 'reps', 'duration', 'e1rm', 'volume'];
export function headlineOf(b: ExerciseBests): { kind: PrKind; value: number } | null {
  for (const kind of HEADLINE_RANK) {
    const v = b[kind];
    if (v !== null && v !== undefined) return { kind, value: v };
  }
  return null;
}

/** Every exercise the sessions hold, with its all-time bests — most recently trained first. An exercise with no number at all (an empty card) is not listed. */
export function summarizeExercises(sessions: readonly ExerciseSession[]): ExerciseSummary[] {
  const perSession = sessions.map(s => ({ s, bests: sessionBests(s) }));
  const all = foldBests(perSession.map(p => p.bests));
  const seen = new Map<string, { lastAt: string; sessions: number; name: string }>();
  for (const { s, bests } of perSession) {
    for (const [ref, b] of bests) {
      const prev = seen.get(ref);
      const later = !prev || Date.parse(s.startedAt) > Date.parse(prev.lastAt);
      // "N sessions" counts workouts; a tested max is a number typed in, not a session.
      seen.set(ref, { lastAt: later ? s.startedAt : prev!.lastAt, sessions: (prev?.sessions ?? 0) + (s.tested ? 0 : 1), name: later ? b.name : prev!.name });
    }
  }
  // The first session (oldest first) whose own value is the headline best: the one that set it.
  const oldestFirst = [...perSession].sort((a, b) => Date.parse(a.s.startedAt) - Date.parse(b.s.startedAt));
  const out: ExerciseSummary[] = [];
  for (const [ref, bests] of all) {
    const headline = headlineOf(bests);
    const meta = seen.get(ref);
    if (!headline || !meta) continue;
    const setIn = oldestFirst.find(p => p.bests.get(ref)?.[headline.kind] === headline.value) ?? null;
    out.push({
      ref,
      ...describeExercise(ref, meta.name),
      bests,
      headline,
      lastAt: meta.lastAt,
      sessions: meta.sessions,
      bestAt: setIn ? setIn.s.startedAt : null,
      bestSession: setIn && !setIn.s.tested ? setIn.s.id : null,
    });
  }
  return out.sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}

export interface StrongLift {
  ref: string;
  name: string;
  /** The heaviest set, all-time, in lbs (prs.ts keeps every weight in lbs). */
  heaviest: number;
  /** How much the heaviest rose over the last `gainDays` days, in lbs; null when it did not rise or the lift is newer than that. */
  gain: number | null;
}

/** How far back "rose lately" looks: three months. */
export const STRONG_LIFT_GAIN_DAYS = 90;

/**
 * The Overview's "Strongest lifts" (Training tab redesign, Task A, Dec 14 2026):
 * the weighted lifts with the greatest heaviest set, all-time — the same bests
 * the Exercises list shows, sorted by weight. `gain` is the heaviest now minus
 * the heaviest as it stood `gainDays` ago, by prs.ts's record margin: a lift
 * first done inside the window has no earlier number and so no gain.
 */
export function strongestLifts(sessions: readonly ExerciseSession[], now: number, n = 4, gainDays = STRONG_LIFT_GAIN_DAYS): StrongLift[] {
  const cutoff = now - gainDays * 86_400_000;
  const all = foldBests(sessions.map(sessionBests));
  const before = foldBests(sessions.filter(s => Date.parse(s.startedAt) < cutoff).map(sessionBests));
  const out: StrongLift[] = [];
  for (const [ref, bests] of all) {
    const heaviest = bests.heaviest;
    if (heaviest === null || heaviest === undefined || !(heaviest > 0)) continue;
    const was = before.get(ref)?.heaviest ?? null;
    const gain = was !== null && beats('heaviest', heaviest, was) ? Math.round((heaviest - was) * 100) / 100 : null;
    out.push({ ref, name: describeExercise(ref, bests.name).name, heaviest, gain });
  }
  return out.sort((a, b) => b.heaviest - a.heaviest || a.name.localeCompare(b.name)).slice(0, Math.max(0, n));
}

/** The list, cut into body areas in the catalog's order; an area with nothing is not shown. Inside an area: most recently trained first. */
export function groupByArea(list: readonly ExerciseSummary[]): Array<{ area: BodyArea; label: string; items: ExerciseSummary[] }> {
  return BODY_AREAS.map(a => ({ area: a.id, label: a.label, items: list.filter(e => e.area === a.id) })).filter(g => g.items.length > 0);
}

export interface ExerciseTimelinePoint {
  sessionId: string;
  startedAt: string;
  title: string;
  /** This session's own bests for the exercise. */
  bests: ExerciseBests;
  /** "5 reps × 185 lbs" — every set with a number, in order. */
  sets: string[];
  /** The kinds this session set a record in — against every EARLIER session; the first session is the baseline and has none. */
  records: PrKind[];
  /** A tested max: no sets were logged, nothing opens, never a record. */
  tested?: boolean;
}

/**
 * One exercise, session by session, NEWEST first. A record is a kind whose
 * value beat the best of every earlier session by prs.ts's margin; a kind
 * seen for the first time is a baseline. The same rule the finish summary
 * uses, replayed over the whole history — so the page and the summary can
 * never disagree about what was a record.
 */
export function exerciseTimeline(sessions: readonly ExerciseSession[], ref: string): ExerciseTimelinePoint[] {
  const ordered = [...sessions].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const running: Record<PrKind, number | null> = { heaviest: null, e1rm: null, reps: null, volume: null, duration: null };
  const out: ExerciseTimelinePoint[] = [];
  for (const s of ordered) {
    const mine = s.exercises.filter(e => exerciseIdOf(e) === ref);
    if (mine.length === 0) continue;
    const bests = sessionBests({ exercises: mine, tested: s.tested }).get(ref);
    if (!bests || headlineOf(bests) === null) continue;
    const first = out.length === 0;
    const records: PrKind[] = [];
    for (const kind of PR_KIND_RANK) {
      const v = bests[kind];
      if (v === null || v === undefined) continue;
      const p = running[kind];
      if (!first && !s.tested && p !== null && beats(kind, v, p)) records.push(kind);
      running[kind] = p === null ? v : Math.max(p, v);
    }
    out.push({ sessionId: s.id, startedAt: s.startedAt, title: s.title, bests, sets: mine.flatMap(e => e.sets.map(set => formatSetLine(set))).filter(line => line.length > 0), records, ...(s.tested ? { tested: true } : {}) });
  }
  return out.reverse();
}

/** What the page charts: the weight if any session lifted one, else reps, else the hold. */
export function chartKindOf(timeline: readonly ExerciseTimelinePoint[]): PrKind | null {
  for (const kind of ['heaviest', 'reps', 'duration'] as const) {
    if (timeline.some(p => (p.bests[kind] ?? null) !== null)) return kind;
  }
  return null;
}

/**
 * The "by session" chart: LOGGED sessions only, oldest first, charted by the kind
 * those sessions hold. A tested max is a number the athlete typed in, not a session:
 * it stays in the bests and in the list under the chart, and is never a point on this
 * line (it was drawn as one, often the highest, Dec 10 2026).
 */
export function sessionChartPoints(timeline: readonly ExerciseTimelinePoint[]): { kind: PrKind | null; points: ExerciseTimelinePoint[] } {
  const logged = timeline.filter(p => !p.tested);
  const kind = chartKindOf(logged);
  if (!kind) return { kind: null, points: [] };
  return { kind, points: logged.filter(p => (p.bests[kind] ?? null) !== null).reverse() };
}

/**
 * The session a best was SET in: the newest logged session whose own value for
 * the kind is the best's (a later session that only equalled it did not set
 * it — the first to reach the number did). Null when the best is a tested max
 * or its session is not in the timeline.
 */
export function bestSessionOf(timeline: readonly ExerciseTimelinePoint[], kind: PrKind, best: number | null | undefined): string | null {
  if (best === null || best === undefined) return null;
  let found: ExerciseTimelinePoint | null = null;
  // Newest first: keep walking back so the EARLIEST session holding the value wins.
  for (const p of timeline) if (p.bests[kind] === best) found = p;
  return found && !found.tested ? found.sessionId : null;
}
