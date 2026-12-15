// ── The Muscles view's reader (the change note of Dec 9 2026, Part 3) ────────
// The athlete's own finished workouts of the last two years, each reduced to its
// lifts (a name, its main and assist muscles, the sets that count). Owner only:
// the route passes the signed-in user's id and nothing else. Never a clip, a
// rest or a rating: the view counts sets per muscle and reads no more.

import type { SupabaseClient } from '@supabase/supabase-js';
import { serverToEntries, type ServerWorkoutSession } from './serialize';
import { muscleHistorySince, muscleSessionOf, type MuscleSession } from './muscle-history';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is untyped across the app
type Admin = SupabaseClient<any, 'public', any>;

/** What a muscle count needs: the exercise's identity and own muscle choice, and each set's data and type. */
const MUSCLE_SESSION_SELECT =
  'id, started_at, exercises:workout_exercises ( name, exercise_key, category, position, notes, client_id, primary_muscles, secondary_muscles, sets:workout_sets ( set_number, reps, weight, weight_unit, duration_seconds, distance, distance_unit, completed_at, set_type ) )';

const PAGE = 500;
/** A ceiling, not a target: 2,000 workouts in two years is nearly three a day. */
const MAX_SESSIONS = 2000;

export async function readMuscleSessions(admin: Admin, profileId: string, now: Date = new Date()): Promise<{ ok: true; sessions: MuscleSession[] } | { ok: false }> {
  const since = muscleHistorySince(now);
  const sessions: MuscleSession[] = [];
  for (let from = 0; from < MAX_SESSIONS; from += PAGE) {
    const { data, error } = await admin
      .from('workout_sessions')
      .select(MUSCLE_SESSION_SELECT)
      .eq('profile_id', profileId)
      .eq('status', 'completed')
      .gte('started_at', since)
      .order('started_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error('[workouts/muscles] sessions read failed:', error.message);
      return { ok: false };
    }
    const rows = (data ?? []) as unknown as Array<ServerWorkoutSession & { started_at: string }>;
    for (const row of rows) {
      const session = muscleSessionOf(row.started_at, serverToEntries(row));
      if (session.lifts.length > 0) sessions.push(session);
    }
    if (rows.length < PAGE) break;
  }
  return { ok: true, sessions };
}
