// A routine's own finished workouts (workout_sessions.routine_id, 335) — the
// ONE reader behind the routine preview and "Start with: Last". Owner only:
// the caller has already checked that the routine is the viewer's.

import type { SupabaseClient } from '@supabase/supabase-js';
import { serverToEntries, type ServerWorkoutSession } from './serialize';
import { PREVIEW_SESSIONS, type RoutineSession } from './routine-preview';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is untyped across the app
type Admin = SupabaseClient<any, 'public', any>;

/** The set columns the preview reads. No media, no rest: neither is shown there. (A new per-set column the preview needs is added HERE.) */
const ROUTINE_SESSION_SELECT =
  'id, started_at, exercises:workout_exercises ( name, exercise_key, category, position, notes, client_id, group_id, group_kind, group_rounds, primary_muscles, secondary_muscles, sets:workout_sets ( set_number, reps, weight, weight_unit, duration_seconds, distance, distance_unit, completed_at, set_type, set_type_manual, is_pb, rir, missed_reps, suggested_weight, suggestion_reason, target_reps ) )';

/** The routine's finished workouts, newest first, and how many there are in all. A read error is an empty history, said in the log. */
export async function readRoutineSessions(admin: Admin, profileId: string, routineId: string, limit: number = PREVIEW_SESSIONS): Promise<{ sessions: RoutineSession[]; total: number }> {
  const { data, error, count } = await admin
    .from('workout_sessions')
    .select(ROUTINE_SESSION_SELECT, { count: 'exact' })
    .eq('profile_id', profileId)
    .eq('routine_id', routineId)
    .eq('status', 'completed')
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) {
    console.error('[routines] sessions read failed:', error.message);
    return { sessions: [], total: 0 };
  }
  const rows = (data ?? []) as unknown as Array<ServerWorkoutSession & { started_at: string }>;
  return {
    sessions: rows.map(row => ({ id: row.id, startedAt: row.started_at, exercises: serverToEntries(row) })),
    total: count ?? rows.length,
  };
}
