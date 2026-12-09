/**
 * The personal best lamp (the gym redesign, Task C3 — Dec 9 2026). A ticked
 * set is a personal best when it beats the athlete's history for that
 * exercise in one of three ways:
 *
 *   - the heaviest weight for at least the same reps,
 *   - the most reps at that weight (or heavier),
 *   - the longest hold.
 *
 * The first two are ONE test: no earlier set had both at least the weight and
 * at least the reps. "Earlier" is the athlete's finished workouts AND the sets
 * ticked before this one in the same workout.
 *
 * NO HISTORY IS A BASELINE, NOT A BEST (as `newPRs` in prs.ts): the first time
 * an exercise is done, nothing lights. A warm up is never a best.
 *
 * Pure. Identity is the exercise's ref (prs.ts `exerciseIdOf`).
 */

import { exerciseIdOf, isHoldExercise } from './prs';
import { toLbs } from './summary';
import type { EntryExercise, EntrySet } from './entries';

/** What history holds for one exercise, small enough to send with the bests. */
export interface PbMarks {
  /** The weighted sets nothing else beats: [lbs, reps] pairs, none of which has both less weight and fewer reps than another. */
  w: Array<[number, number]>;
  /** The most reps in one set with no weight. */
  reps: number | null;
  /** The longest hold, seconds. */
  hold: number | null;
}

export const emptyMarks = (): PbMarks => ({ w: [], reps: null, hold: null });

type Point = { kind: 'w'; lbs: number; reps: number } | { kind: 'reps'; reps: number } | { kind: 'hold'; seconds: number } | null;

/** What a set counts as, for a best. Null: a warm up, or nothing measurable. */
function pointOf(set: EntrySet, hold: boolean): Point {
  if (set.setType === 'warmup') return null;
  if (hold) return set.durationSeconds !== null && set.durationSeconds > 0 ? { kind: 'hold', seconds: set.durationSeconds } : null;
  const reps = set.reps !== null && set.reps > 0 ? set.reps : null;
  if (reps === null) return null;
  if (set.weight !== null && set.weight > 0) return { kind: 'w', lbs: toLbs(set.weight, set.weightUnit), reps };
  return { kind: 'reps', reps };
}

const covers = (marks: PbMarks, p: NonNullable<Point>): boolean =>
  p.kind === 'w' ? marks.w.some(([lbs, reps]) => lbs >= p.lbs && reps >= p.reps) : p.kind === 'reps' ? marks.reps !== null && marks.reps >= p.reps : marks.hold !== null && marks.hold >= p.seconds;

const hasKind = (marks: PbMarks, p: NonNullable<Point>): boolean => (p.kind === 'w' ? marks.w.length > 0 : p.kind === 'reps' ? marks.reps !== null : marks.hold !== null);

function add(marks: PbMarks, p: NonNullable<Point>): void {
  if (p.kind === 'reps') marks.reps = Math.max(marks.reps ?? 0, p.reps);
  else if (p.kind === 'hold') marks.hold = Math.max(marks.hold ?? 0, p.seconds);
  else if (!covers(marks, p)) {
    marks.w = marks.w.filter(([lbs, reps]) => !(p.lbs >= lbs && p.reps >= reps));
    marks.w.push([Math.round(p.lbs * 100) / 100, p.reps]);
  }
}

/** The marks of an athlete's finished workouts, per exercise. Sets that carry data count, ticked or not (a manual log has no ticks). */
export function pbMarksOf(sessions: Iterable<{ exercises: readonly EntryExercise[] }>): Record<string, PbMarks> {
  const out: Record<string, PbMarks> = {};
  for (const session of sessions) {
    for (const ex of session.exercises) {
      const hold = isHoldExercise(ex);
      for (const set of ex.sets) {
        const p = pointOf(set, hold);
        if (!p) continue;
        add((out[exerciseIdOf(ex)] ??= emptyMarks()), p);
      }
    }
  }
  return out;
}

/**
 * Which ticked sets of THIS workout are personal bests: `out[clientId]` is one
 * boolean per set. Sets are judged in the order they were ticked, each against
 * history and the ones ticked before it.
 */
export function pbFlags(exercises: readonly EntryExercise[], history: Readonly<Record<string, PbMarks>>): Record<string, boolean[]> {
  const flags: Record<string, boolean[]> = {};
  const ticked: Array<{ ex: EntryExercise; index: number; at: number; order: number }> = [];
  let order = 0;
  for (const ex of exercises) {
    flags[ex.clientId] = ex.sets.map(() => false);
    ex.sets.forEach((set, index) => {
      if (set.completedAt) ticked.push({ ex, index, at: Date.parse(set.completedAt) || 0, order: order++ });
    });
  }
  ticked.sort((a, b) => a.at - b.at || a.order - b.order);
  const session: Record<string, PbMarks> = {};
  for (const { ex, index } of ticked) {
    const p = pointOf(ex.sets[index], isHoldExercise(ex));
    if (!p) continue;
    const id = exerciseIdOf(ex);
    const past = history[id];
    const now = (session[id] ??= emptyMarks());
    // History of this kind must exist (a baseline is not a best), and neither it nor an earlier set today covers this one.
    if (past && hasKind(past, p) && !covers(past, p) && !covers(now, p)) flags[ex.clientId][index] = true;
    add(now, p);
  }
  return flags;
}

/** The workout with every set's `isPb` set from `pbFlags`. The SAME array when nothing changed. */
export function markPbs(exercises: readonly EntryExercise[], history: Readonly<Record<string, PbMarks>>): readonly EntryExercise[] {
  const flags = pbFlags(exercises, history);
  let changed = false;
  const out = exercises.map(ex => {
    let exChanged = false;
    const sets = ex.sets.map((set, i) => {
      const want = flags[ex.clientId][i];
      if ((set.isPb === true) === want) return set;
      exChanged = true;
      const copy = { ...set };
      if (want) copy.isPb = true;
      else delete copy.isPb;
      return copy;
    });
    if (!exChanged) return ex;
    changed = true;
    return { ...ex, sets };
  });
  return changed ? out : exercises;
}
