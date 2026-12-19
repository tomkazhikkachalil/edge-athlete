// ── Filling in an older workout post's muscles (Tom, Dec 18 2026) ──
// A workout post has carried `stats_data.muscles` only since Dec 9 2026 (336).
// An older post reads "No muscle data" beside the new ones, though its saved
// workout still says which exercises were done. This is the ONE rule the
// fill-in runs: the muscles are counted from the SESSION's rows exactly as a
// post made today counts them (`muscleSets`), and ONLY the `muscles` key is
// added — the post's other numbers, its records and its progress line are
// left byte for byte as they were.
//
// Pure. `scripts/backfill-workout-muscles.mjs` reads the rows, calls this, and
// writes the answer.

import { muscleSets } from './muscles';
import { serverToEntries, type ServerWorkoutSession } from './serialize';

export type MuscleBackfillSkip =
  | 'not_completed' // the workout is still open: it has no summary yet
  | 'not_a_workout_post' // the post's stats are missing or are not a workout's
  | 'other_session' // the post's stats name another workout
  | 'has_muscles' // nothing to do: the post already carries its muscles
  | 'no_muscles'; // cardio, mobility, or exercises with no muscles: it stays "No muscle data"

export type MuscleBackfill =
  | { fill: true; stats: Record<string, unknown>; muscles: Array<{ group: string; sets: number; main?: number }> }
  | { fill: false; reason: MuscleBackfillSkip };

/** The post's stats with its muscles added, or why it is left alone. */
export function muscleBackfillFor(session: ServerWorkoutSession, stats: unknown): MuscleBackfill {
  if (session.status !== 'completed') return { fill: false, reason: 'not_completed' };
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return { fill: false, reason: 'not_a_workout_post' };
  const existing = stats as Record<string, unknown>;
  if (existing.type !== 'workout_session') return { fill: false, reason: 'not_a_workout_post' };
  if (existing.workout_session_id !== session.id) return { fill: false, reason: 'other_session' };
  // Any stored value is the post's own, even an empty list: a fill-in never replaces one.
  if (existing.muscles !== undefined && existing.muscles !== null) return { fill: false, reason: 'has_muscles' };
  const counted = muscleSets(serverToEntries(session));
  if (counted.length === 0) return { fill: false, reason: 'no_muscles' };
  // The stored shape is `buildWorkoutStatsData`'s: group, sets, and `main` only when it is known.
  const muscles = counted.map(m => ({ group: m.group as string, sets: m.sets, ...(m.main === undefined ? {} : { main: m.main }) }));
  return { fill: true, stats: { ...existing, muscles }, muscles };
}

// The same list, item by item. Never a comparison of the JSON text: the database stores an object's keys in its
// own order (jsonb), so what is read back is spelled differently from what was written.
function sameMuscles(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  type Item = { group?: unknown; sets?: unknown; main?: unknown } | null;
  return a.every((x: Item, i) => {
    const y = b[i] as Item;
    return !!x && !!y && x.group === y.group && x.sets === y.sets && x.main === y.main;
  });
}

/** Undoing a fill-in: the stats without the `muscles` key, ONLY while they still hold exactly what the fill-in wrote. Null = leave the post alone. */
export function muscleBackfillUndo(current: unknown, written: unknown): Record<string, unknown> | null {
  if (!current || typeof current !== 'object' || Array.isArray(current)) return null;
  const now = current as Record<string, unknown>;
  if (!sameMuscles(now.muscles, written)) return null;
  const rest = { ...now };
  delete rest.muscles;
  return rest;
}
