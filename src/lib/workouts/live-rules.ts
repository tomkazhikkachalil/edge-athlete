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
 *
 * A set scored before the screen has read the athlete's suggestion settings
 * gets its suggestion when they arrive: `earlyScores` + `applyEarlyScores`.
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
      if (!justScored(prev?.sets[i], sets[i], calibrating.has(i))) continue;
      const placed = suggestionFrom(sets, i, ctx, calibrating);
      if (placed) sets[placed.target] = placed.set;
    }
  }

  const same = sets.length === next.sets.length && sets.every((s, i) => s === next.sets[i]);
  return same ? next : { ...next, sets };
}

/** Rule 5's trigger: this set was JUST rated, or just ticked short of its target. */
function justScored(before: EntrySet | undefined, s: EntrySet, calibrating: boolean): boolean {
  if (!s.completedAt || calibrating || s.setType === 'warmup') return false;
  const missed = s.missedReps ?? 0;
  const rir = typeof s.rir === 'number' ? s.rir : null;
  const justRated = rir !== null && (before?.rir ?? null) !== rir;
  const justMissed = missed > 0 && (!before?.completedAt || (before.missedReps ?? 0) !== missed);
  return justRated || justMissed;
}

/** The next unticked working set after `i`: where its suggestion goes. -1 = none. */
const targetAfter = (sets: readonly EntrySet[], i: number, calibrating: ReadonlySet<number>): number =>
  sets.findIndex((t, j) => j > i && !t.completedAt && !calibrating.has(j) && t.setType !== 'warmup');

/** Rule 5's result: the next unticked set, holding the suggestion from set `i`. Null when suggestions do not apply. */
function suggestionFrom(sets: readonly EntrySet[], i: number, ctx: LiveRuleContext, calibrating: ReadonlySet<number>): { target: number; set: EntrySet } | null {
  const s = sets[i];
  const missed = s.missedReps ?? 0;
  const rir = typeof s.rir === 'number' ? s.rir : null;
  if (s.weight === null || !(s.weight > 0)) return null;
  if (noSuggestionReason({ supervised: ctx.supervised, suggestionsEnabled: ctx.suggestionsEnabled, calibrated: ctx.calibrated, isLift: true, reps: s.reps, rir, missedReps: missed }) !== null) return null;
  const target = targetAfter(sets, i, calibrating);
  if (target === -1) return null;
  const out = suggest({ weight: s.weight, step: stepForSet(ctx.weightStep, ctx.liftUnit ?? null, s.weightUnit), range: ctx.range, rir, missedReps: missed });
  return { target, set: { ...sets[target], weight: out.weight, weightUnit: s.weightUnit ?? 'lbs', suggestedWeight: out.weight, suggestionReason: out.reason } };
}

/**
 * A set scored BEFORE the screen knew the athlete's suggestion settings (they
 * arrive a moment after a live workout opens; until then the rules run with
 * suggestions off). `set` was scored; `next` is the set its suggestion would
 * go to, with the weight and unit it held then.
 */
export interface EarlyScore {
  set: number;
  next: number;
  nextWeight: number | null;
  nextUnit: EntrySet['weightUnit'];
}

/** The sets scored in this change, for the screen to keep while the settings are not read yet. `next` = the exercise AFTER applyLiveRules. */
export function earlyScores(prev: EntryExercise | undefined, next: EntryExercise, isLift: boolean, calibratingSets: readonly number[] = []): EarlyScore[] {
  if (!isLift) return [];
  const calibrating = new Set(calibratingSets);
  const found: EarlyScore[] = [];
  next.sets.forEach((s, i) => {
    if (!justScored(prev?.sets[i], s, calibrating.has(i))) return;
    const target = targetAfter(next.sets, i, calibrating);
    if (target !== -1) found.push({ set: i, next: target, nextWeight: next.sets[target].weight, nextUnit: next.sets[target].weightUnit });
  });
  return found;
}

/**
 * The settings arrived: the early scores get their suggestion now. Only when
 * nothing moved since: the scored set is still ticked and scored, the next
 * unticked set is the same one, and the athlete has not typed in it (the typed
 * value wins). The SAME object when nothing is placed.
 */
export function applyEarlyScores(exercise: EntryExercise, early: readonly EarlyScore[], ctx: LiveRuleContext): EntryExercise {
  if (!ctx.isLift || early.length === 0) return exercise;
  const calibrating = new Set(ctx.calibrating ?? []);
  let sets: EntrySet[] | null = null;
  for (const e of [...early].sort((a, b) => a.set - b.set)) {
    const now: readonly EntrySet[] = sets ?? exercise.sets;
    const s = now[e.set];
    if (!s || !s.completedAt || calibrating.has(e.set) || s.setType === 'warmup') continue;
    if (typeof s.rir !== 'number' && !((s.missedReps ?? 0) > 0)) continue;
    if (targetAfter(now, e.set, calibrating) !== e.next) continue;
    const held = now[e.next];
    if (held.weight !== e.nextWeight || (held.weightUnit ?? 'lbs') !== (e.nextUnit ?? 'lbs') || typeof held.suggestedWeight === 'number') continue;
    const placed = suggestionFrom(now, e.set, ctx, calibrating);
    if (!placed) continue;
    sets = sets ?? [...exercise.sets];
    sets[placed.target] = placed.set;
  }
  return sets ? { ...exercise, sets } : exercise;
}
