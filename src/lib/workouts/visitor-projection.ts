// ── What a visitor receives of a workout (Training tab redesign, Task D, Dec 15 2026) ──
// Pure, zero-import. Until now every reader got the stored rows whole
// (`SELECT *`) and the PAGE left the private parts undrawn. The spec's privacy
// table says a visitor NEVER has rest times, effort, load or reps left; the
// plan adds the planner's own fields (the target, the suggested weight and its
// reason, the missed reps), the muscles (the muscle map is the athlete's), the
// notes (private writing), the routine the workout came from and the timer's
// internals. This file removes them from the RESPONSE. The athlete and a full
// guardian (the "owner" audience) receive everything.
//
// What stays: the workout's name, when, how long; every exercise's name and
// order; every set's reps, weight, unit, time, distance, its type (warm-up,
// drop set, to failure), whether it was a best, and its clips.
//
// Removal is by NAME, so a column added later reaches visitors unless it is
// listed here: the payload spec (e2e, Task G) checks the names below never
// appear, and the unit test pins both lists.

/** A workout's own fields a visitor never receives. */
export const VISITOR_HIDDEN_SESSION_FIELDS = ['notes', 'routine_id', 'effort', 'paused_seconds', 'paused_at', 'profile_hidden_at', 'last_activity_at'] as const;
/** An exercise's. */
export const VISITOR_HIDDEN_EXERCISE_FIELDS = ['notes', 'primary_muscles', 'secondary_muscles'] as const;
/** A set's. */
export const VISITOR_HIDDEN_SET_FIELDS = ['rest_seconds', 'rir', 'missed_reps', 'target_reps', 'suggested_weight', 'suggestion_reason', 'set_type_manual'] as const;

type Row = Record<string, unknown>;

function without(row: Row, names: readonly string[]): Row {
  const out: Row = {};
  for (const key of Object.keys(row)) if (!names.includes(key)) out[key] = row[key];
  return out;
}

/** One stored workout (with its exercises and sets, when read) as a visitor receives it. A new object; the input is untouched. */
export function projectWorkoutForVisitor<T extends object>(session: T): T {
  const out = without(session as Row, VISITOR_HIDDEN_SESSION_FIELDS);
  const exercises = (session as Row).exercises;
  if (Array.isArray(exercises)) {
    out.exercises = exercises.map(exercise => {
      if (!exercise || typeof exercise !== 'object') return exercise;
      const ex = without(exercise as Row, VISITOR_HIDDEN_EXERCISE_FIELDS);
      const sets = (exercise as Row).sets;
      if (Array.isArray(sets)) ex.sets = sets.map(set => (set && typeof set === 'object' ? without(set as Row, VISITOR_HIDDEN_SET_FIELDS) : set));
      return ex;
    });
  }
  return out as T;
}

/** A list of them. The owner's side passes through untouched. */
export function projectWorkoutsFor<T extends object>(sessions: readonly T[], isOwner: boolean): T[] {
  return isOwner ? [...sessions] : sessions.map(projectWorkoutForVisitor);
}
