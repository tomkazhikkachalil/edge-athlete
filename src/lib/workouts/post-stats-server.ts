// ── The writer: a posted workout's summary follows its sets (Training fixes PR 5) ──
// Called after an entries PUT or a title PATCH on a COMPLETED session that has
// a post; owner-checked by the routes before it runs. Best-effort: a failure
// is reported, never surfaced — the session itself was saved.

import type { SupabaseClient } from '@supabase/supabase-js';
import { reportRouteError } from '@/lib/observability/report';
import { workoutPostStatsFromSession } from './post-stats';
import { serverToEntries, type ServerWorkoutSession } from './serialize';
import { computeSummary } from './summary';

const SESSION_SELECT = `
  *,
  exercises:workout_exercises (
    *,
    sets:workout_sets (*)
  )
`;

/**
 * The routine's finished session BEFORE this one (Dec 9 2026), for the card's
 * progress line: the routine's name and that session's volume. Null when the
 * workout was not started from a routine, the routine is gone, or it has no
 * earlier session. The athlete's own rows only.
 */
async function readPreviousRoutineSession(
  admin: SupabaseClient,
  session: ServerWorkoutSession & { profile_id: string }
): Promise<{ routine: string; volumeLbs: number } | null> {
  if (!session.routine_id) return null;
  const [{ data: routine }, { data: rows }] = await Promise.all([
    admin.from('workout_routines').select('name').eq('id', session.routine_id).eq('profile_id', session.profile_id).maybeSingle(),
    admin
      .from('workout_sessions')
      .select(SESSION_SELECT)
      .eq('profile_id', session.profile_id)
      .eq('routine_id', session.routine_id)
      .eq('status', 'completed')
      .neq('id', session.id)
      .lt('started_at', session.started_at)
      .order('started_at', { ascending: false })
      .limit(1),
  ]);
  const name = (routine as { name?: string } | null)?.name;
  const previous = (rows as ServerWorkoutSession[] | null)?.[0];
  if (!name || !previous) return null;
  return { routine: name, volumeLbs: computeSummary(serverToEntries(previous)).totalVolumeLbs };
}

export async function refreshWorkoutPostStats(admin: SupabaseClient, sessionId: string): Promise<void> {
  try {
    const { data, error } = await admin.from('workout_sessions').select(SESSION_SELECT).eq('id', sessionId).single();
    if (error || !data) return;
    const session = data as ServerWorkoutSession & { post_id: string | null; profile_id: string };
    if (!session.post_id || session.status !== 'completed') return;
    const { data: post } = await admin.from('posts').select('id, profile_id, stats_data').eq('id', session.post_id).maybeSingle();
    if (!post || post.profile_id !== session.profile_id) return;
    const previous = await readPreviousRoutineSession(admin, session);
    const next = workoutPostStatsFromSession(session, (post.stats_data as Record<string, unknown> | null) ?? null, previous);
    if (!next) return;
    const { error: writeError } = await admin.from('posts').update({ stats_data: next }).eq('id', post.id).eq('profile_id', session.profile_id);
    if (writeError) reportRouteError('workout post stats refresh failed:', writeError);
  } catch (e) {
    reportRouteError('workout post stats refresh threw:', e);
  }
}
