/**
 * Set types (the gym redesign, Task C2 — Dec 9 2026): warm up, drop set, to
 * failure. The tap cycle, the label on the set's key, and AUTO TAGGING, so the
 * athlete rarely has to tap. Pure.
 *
 * A MANUAL CHOICE ALWAYS STICKS: a set with `setTypeManual` is never touched
 * here — including "the athlete said this one is normal" (manual, no type).
 *
 * PRODUCT DECISION (Tom's spec): the thresholds below are a starting point,
 * not research.
 */

import { toLbs } from './summary';
import type { SetType } from './set-fields';

/** A warm up weighs under this share of the exercise's working weight (a workout started from a routine). */
export const WARMUP_FRACTION = 0.7;
/** In an empty workout: a later, ticked set at least this many times heavier makes the earlier one a warm up. */
export const WARMUP_LATER_FACTOR = 1.3;
/** A drop set is ticked within this long of the set before it. */
export const DROP_WINDOW_MS = 20_000;

export const SET_TYPE_LETTER: Record<SetType, string> = { warmup: 'W', drop: 'D', failure: 'F' };
export const SET_TYPE_NAME: Record<SetType, string> = { warmup: 'Warm up', drop: 'Drop set', failure: 'To failure' };

const CYCLE: ReadonlyArray<SetType | null> = [null, 'warmup', 'drop', 'failure'];

/** The tap cycle: normal, W, D, F, normal. */
export function nextSetType(current: SetType | null | undefined): SetType | null {
  return CYCLE[(CYCLE.indexOf(current ?? null) + 1) % CYCLE.length];
}

interface TypedSet {
  setNumber: number;
  reps: number | null;
  weight: number | null;
  weightUnit: 'lbs' | 'kg' | null;
  completedAt: string | null;
  restSeconds?: number | null;
  setType?: SetType | null;
  setTypeManual?: boolean;
  rir?: number | null;
  missedReps?: number;
}

/**
 * What each set's key shows. Warm ups are not numbered — the first working set
 * is 1. A drop set and a set to failure show their letter but keep their place
 * in the count. In a superset or circuit a row is a ROUND and keeps its round
 * number ("R2"); a typed round shows its letter.
 */
export function setKeyLabels(sets: ReadonlyArray<Pick<TypedSet, 'setType' | 'setNumber'>>, round = false): string[] {
  let n = 0;
  return sets.map(s => {
    if (s.setType !== 'warmup') n += 1;
    if (s.setType) return SET_TYPE_LETTER[s.setType];
    return round ? `R${s.setNumber}` : String(n);
  });
}

/**
 * The place of each set among its own kind — "w1", "w2" for warm ups, "1",
 * "2" for the rest — so "Last time" lines a set up with the same working set
 * of the last session whether or not either session had warm ups.
 */
export function setSlots(sets: ReadonlyArray<Pick<TypedSet, 'setType'>>): string[] {
  let work = 0;
  let warm = 0;
  return sets.map(s => (s.setType === 'warmup' ? `w${++warm}` : String(++work)));
}

const lbsOf = (s: TypedSet): number | null => (s.weight !== null && s.weight > 0 ? toLbs(s.weight, s.weightUnit) : null);

/**
 * The type the app would give every set of ONE exercise (null = normal).
 *
 * - Warm up: only the sets at the START of the exercise. From a routine
 *   (`planned`): lighter than 70 % of the heaviest weight in the exercise's
 *   wells (the routine's working weight, prefilled). In an empty workout:
 *   ticked, with a later ticked set at least 30 % heavier.
 * - Drop set: lighter than the set before, both ticked, this one within 20 s
 *   of that one, with no rest recorded before it.
 * - To failure (arrives with Task D): rated 0 reps left, or reps were missed.
 */
export function autoTypes(sets: readonly TypedSet[], opts: { planned: boolean }): Array<SetType | null> {
  const out: Array<SetType | null> = sets.map(() => null);
  const weights = sets.map(lbsOf);
  const heaviest = Math.max(0, ...weights.map(w => w ?? 0));

  // The leading warm ups. A set the athlete typed keeps its type and decides whether the run goes on.
  for (let i = 0; i < sets.length; i++) {
    const s = sets[i];
    if (s.setTypeManual) {
      if (s.setType === 'warmup') continue;
      break;
    }
    const w = weights[i];
    if (w === null) break;
    const warm = opts.planned
      ? w < WARMUP_FRACTION * heaviest
      : s.completedAt !== null && sets.some((later, j) => j > i && later.completedAt !== null && (weights[j] ?? 0) >= WARMUP_LATER_FACTOR * w);
    if (!warm) break;
    out[i] = 'warmup';
  }

  for (let i = 0; i < sets.length; i++) {
    if (out[i]) continue;
    const s = sets[i];
    const prev = sets[i - 1];
    const w = weights[i];
    const prevWarm = prev ? (prev.setTypeManual ? prev.setType === 'warmup' : out[i - 1] === 'warmup') : true;
    if (prev && !prevWarm && s.completedAt && prev.completedAt && w !== null && weights[i - 1] !== null && w < (weights[i - 1] as number) && !(typeof s.restSeconds === 'number' && s.restSeconds > 0)) {
      const gap = Date.parse(s.completedAt) - Date.parse(prev.completedAt);
      if (gap >= 0 && gap <= DROP_WINDOW_MS) {
        out[i] = 'drop';
        continue;
      }
    }
    if (s.completedAt && (s.rir === 0 || (s.missedReps ?? 0) > 0)) out[i] = 'failure';
  }
  return out;
}

/** The sets with auto tagging applied; a manual choice is never touched. The SAME array when nothing changed. */
export function autoTagSets<S extends TypedSet>(sets: readonly S[], opts: { planned: boolean }): readonly S[] {
  const types = autoTypes(sets, opts);
  let changed = false;
  const out = sets.map((s, i) => {
    if (s.setTypeManual) return s;
    const next = types[i];
    if ((s.setType ?? null) === next) return s;
    changed = true;
    const copy = { ...s };
    if (next) copy.setType = next;
    else delete copy.setType;
    return copy;
  });
  return changed ? out : sets;
}

/** The athlete's tap on the key: the next type, marked as their choice. */
export function cycleSetType<S extends TypedSet>(set: S): S {
  const next = nextSetType(set.setType);
  const copy = { ...set, setTypeManual: true };
  if (next) copy.setType = next;
  else delete copy.setType;
  return copy;
}
