/**
 * "Last time" (the gym redesign, Task C1 — Dec 9 2026): what the athlete did on
 * the same set of the same exercise the last time they did it. Pure.
 *
 * A set lines up with the last session by its SLOT (set-types.ts `setSlots`):
 * the first working set with the first working set, the second warm up with
 * the second warm up — so a session with warm ups and one without still match.
 */

import { exerciseIdOf } from './prs';
import { formatElapsed, setHasData } from './summary';
import { setSlots } from './set-types';
import type { EntryExercise, EntrySet } from './entries';
import { shownUnit, shownWeight, type LiftUnit } from './weight-unit';

export interface LastSet {
  slot: string;
  reps: number | null;
  weight: number | null;
  weightUnit: 'lbs' | 'kg' | null;
  durationSeconds: number | null;
  /** Task D: the rating and the missed reps, for the preview and "Suggested". */
  rir?: number;
  missedReps?: number;
}

export interface LastTime {
  /** When that session started. */
  at: string;
  sets: LastSet[];
}

/** Per exercise: the sets (with data) of the newest session that had it. */
export function lastTimeByExercise(sessions: Iterable<{ startedAt: string; exercises: readonly EntryExercise[] }>): Record<string, LastTime> {
  const out: Record<string, LastTime> = {};
  for (const session of sessions) {
    for (const ex of session.exercises) {
      const id = exerciseIdOf(ex);
      const slots = setSlots(ex.sets);
      const sets: LastSet[] = [];
      ex.sets.forEach((s, i) => {
        if (!setHasData(s)) return;
        sets.push({
          slot: slots[i],
          reps: s.reps,
          weight: s.weight,
          weightUnit: s.weightUnit,
          durationSeconds: s.durationSeconds,
          ...(typeof s.rir === 'number' ? { rir: s.rir } : {}),
          ...((s.missedReps ?? 0) > 0 ? { missedReps: s.missedReps } : {}),
        });
      });
      if (sets.length === 0) continue;
      const have = out[id];
      // The newest session wins; an exercise logged twice in one session reads as one run of sets.
      if (!have || Date.parse(session.startedAt) > Date.parse(have.at)) out[id] = { at: session.startedAt, sets };
      else if (session.startedAt === have.at && have.sets !== sets) have.sets.push(...sets.filter(s => !have.sets.some(h => h.slot === s.slot)));
    }
  }
  return out;
}

/** The last session's set for each of these sets (null where there is none). */
export function lastForSets(last: LastTime | undefined, sets: ReadonlyArray<Pick<EntrySet, 'setType'>>): Array<LastSet | null> {
  if (!last) return sets.map(() => null);
  const bySlot = new Map(last.sets.map(s => [s.slot, s]));
  return setSlots(sets).map(slot => bySlot.get(slot) ?? null);
}

/** "Last 5 × 100", "Last 5 × 60 kg", "Last 12" (no weight), "Last 0:45" (a hold). Null when there is nothing to say. */
export function lastLabel(last: LastSet | null | undefined, unit?: LiftUnit | null): string | null {
  if (!last) return null;
  if (last.reps !== null && last.reps > 0) {
    // In the unit the well beside it is in when one is given, else as it was logged.
    if (last.weight !== null && last.weight > 0) return `Last ${last.reps} × ${shownWeight(last.weight, last.weightUnit, unit)}${shownUnit(last.weightUnit, unit) === 'kg' ? ' kg' : ''}`;
    return `Last ${last.reps}`;
  }
  if (last.durationSeconds !== null && last.durationSeconds > 0) return `Last ${formatElapsed(last.durationSeconds)}`;
  return null;
}
