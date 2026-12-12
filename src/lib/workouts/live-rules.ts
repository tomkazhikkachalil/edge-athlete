/**
 * What the app does to an exercise's sets as the athlete logs a LIVE workout
 * (the gym redesign, Tasks C and D — Dec 9 2026). ONE pure function, run on
 * every change to one exercise, in this order:
 *
 *   1. an UNTICKED set loses what a tick gave it: its rating, its missed reps,
 *      its personal best ("unticking a set clears its rating");
 *   2. a TICKED set with a target gets its missed reps (rule 3 of rir.ts), and
 *      a set with missed reps carries no rating (it is scored as 0);
 *   3. typing over a suggested weight removes the suggestion (the typed value wins);
 *   4. auto tagging (set-types.ts) — never over a manual choice;
 *   5. a set that was JUST rated, or just ticked with missed reps, puts its
 *      suggestion in the next unticked set of the same exercise — when
 *      suggestions apply at all (rir.ts `noSuggestionReason`).
 *
 * Personal bests need the whole workout and history: pb.ts `markPbs`, run by
 * the screen after this.
 */

import type { EntryExercise, EntrySet } from './entries';
import { EXERCISE_MAP, exerciseRefOf } from '@/lib/workout-config';
import { autoTagSets } from './set-types';
import { liftClassOf, missedRepsOf, noSuggestionReason, suggest, TARGET_RANGES, type RirRange } from './rir';
import { stepForSet, type LiftUnit } from './weight-unit';

/** A LIFT: reps and a weight. Bodyweight work, holds, cardio and mobility are not; a custom exercise is, unless it is filed as cardio or mobility. */
export function isLiftExercise(exercise: Pick<EntryExercise, 'exerciseKey' | 'name' | 'category'>): boolean {
  const def = EXERCISE_MAP[exerciseRefOf(exercise.exerciseKey, exercise.name)];
  if (def) return def.inputMode === 'reps_weight' && def.category === 'strength';
  return exercise.category === 'strength' || exercise.category === 'other';
}

/** The exercise's target range of reps left (main 2 to 4, accessory 0 to 2). */
export function rangeOfExercise(exercise: Pick<EntryExercise, 'exerciseKey' | 'name'>): RirRange {
  return TARGET_RANGES[liftClassOf(exerciseRefOf(exercise.exerciseKey, exercise.name))];
}

export interface LiveRuleContext {
  /** The workout was started from a routine (auto warm up reads the prefilled weights). */
  planned: boolean;
  /** Reps and a weight: the only kind of exercise rated and suggested for. */
  isLift: boolean;
  range: RirRange;
  supervised: boolean;
  suggestionsEnabled: boolean;
  calibrated: boolean;
  /** The athlete's own step; null = 5 lb / 2.5 kg. A number of their lifting unit (weight-unit.ts stepForSet). */
  weightStep: number | null;
  /** The athlete's lifting unit, the unit the step is in; null or absent = not chosen. */
  liftUnit?: LiftUnit | null;
  /** Set indexes that are a calibration pair: rated, never suggested from or to. */
  calibrating?: readonly number[];
}

const without = <K extends keyof EntrySet>(set: EntrySet, keys: readonly K[]): EntrySet => {
  if (!keys.some(k => set[k] !== undefined)) return set;
  const copy = { ...set };
  for (const k of keys) delete copy[k];
  return copy;
};

/** `next` (what the athlete just did) with the live rules applied. The SAME object when nothing changed. */
export function applyLiveRules(prev: EntryExercise | undefined, next: EntryExercise, ctx: LiveRuleContext): EntryExercise {
  const calibrating = new Set(ctx.calibrating ?? []);
  let sets: EntrySet[] = next.sets.map((set, i) => {
    const before = prev?.sets[i];
    let s = set;
    if (!s.completedAt) {
      s = without(s, ['rir', 'missedReps', 'isPb']);
    } else if (ctx.isLift && s.setType !== 'warmup') {
      const missed = missedRepsOf(s.targetReps, s.reps);
      if (missed !== (s.missedReps ?? 0)) {
        s = { ...s };
        if (missed > 0) s.missedReps = missed;
        else delete s.missedReps;
      }
      if (missed > 0) s = without(s, ['rir']);
    } else {
      // A warm up, or not a lift: never rated.
      s = without(s, ['rir', 'missedReps']);
    }
    // The typed value wins: a suggested weight that was typed over is no longer a suggestion. Nor is one switched to the
    // other unit (Dec 11 2026): the suggestion has no unit of its own, it is in the unit the set was in, and 105 kg is
    // not the suggested 105 lb.
    if (typeof s.suggestedWeight === 'number' && before) {
      const typedOver = before.weight !== s.weight && s.weight !== s.suggestedWeight;
      const unitSwitched = (before.weightUnit ?? 'lbs') !== (s.weightUnit ?? 'lbs');
      if (typedOver || unitSwitched) s = without(s, ['suggestedWeight', 'suggestionReason']);
    }
    return s;
  });

  if (ctx.isLift) sets = autoTagSets(sets, { planned: ctx.planned }) as EntrySet[];

  // The set that was just rated, or just ticked short of its target.
  if (ctx.isLift) {
    for (let i = 0; i < sets.length; i++) {
      const s = sets[i];
      const before = prev?.sets[i];
      if (!s.completedAt || calibrating.has(i) || s.setType === 'warmup') continue;
      const missed = s.missedReps ?? 0;
      const rir = typeof s.rir === 'number' ? s.rir : null;
      const justRated = rir !== null && (before?.rir ?? null) !== rir;
      const justMissed = missed > 0 && (!before?.completedAt || (before.missedReps ?? 0) !== missed);
      if (!justRated && !justMissed) continue;
      if (s.weight === null || !(s.weight > 0)) continue;
      if (noSuggestionReason({ supervised: ctx.supervised, suggestionsEnabled: ctx.suggestionsEnabled, calibrated: ctx.calibrated, isLift: true, reps: s.reps, rir, missedReps: missed }) !== null) continue;
      const target = sets.findIndex((t, j) => j > i && !t.completedAt && !calibrating.has(j) && t.setType !== 'warmup');
      if (target === -1) continue;
      const out = suggest({ weight: s.weight, step: stepForSet(ctx.weightStep, ctx.liftUnit ?? null, s.weightUnit), range: ctx.range, rir, missedReps: missed });
      sets[target] = { ...sets[target], weight: out.weight, weightUnit: s.weightUnit ?? 'lbs', suggestedWeight: out.weight, suggestionReason: out.reason };
    }
  }

  const same = sets.length === next.sets.length && sets.every((s, i) => s === next.sets[i]);
  return same ? next : { ...next, sets };
}
