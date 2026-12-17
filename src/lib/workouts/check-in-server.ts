// ── The check-in bell — the I/O half (Dec 17 2026; rules in check-in.ts) ────
// Run by /api/cron/reminders every 10 minutes. Reuses the `session_reminder`
// bell (migration 259), so no DDL. The bells are the memory: one per quiet
// stretch, keyed on the workout and the last_activity_at it was sent for.
// Never throws — the calendar reminders share the run.

import type { SupabaseClient } from '@supabase/supabase-js';
import { insertBells } from '@/lib/sport-events/notify';
import { CHECK_IN_AFTER_MS, checkInCopy, checkInDue, checkInKey, checkInMetadata, checkInWanted, type CheckInFacts, type CheckInWorkout } from './check-in';
import { MAX_WORKOUT_S } from './timing';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, 'public', any>;

export const CHECK_IN_LIMIT = 200;

export interface CheckInRun {
  due: number;
  sent: number;
  failed: number;
  /** Wanted, but it is night where the workout is (22:00–08:00): asked again by a later run. */
  held: number;
}

export async function runWorkoutCheckIns(admin: Admin, now: number = Date.now()): Promise<CheckInRun> {
  const out: CheckInRun = { due: 0, sent: 0, failed: 0, held: 0 };
  try {
    // Newest quiet first: a full page can then never starve the ones that just went quiet.
    const { data, error } = await admin
      .from('workout_sessions')
      .select('id, profile_id, title, status, timed, paused_at, last_activity_at, time_zone')
      .eq('status', 'active')
      .eq('timed', true)
      .is('paused_at', null)
      .lte('last_activity_at', new Date(now - CHECK_IN_AFTER_MS).toISOString())
      .gte('last_activity_at', new Date(now - MAX_WORKOUT_S * 1000).toISOString())
      .order('last_activity_at', { ascending: false })
      .limit(CHECK_IN_LIMIT);
    if (error) throw error;
    const wanted = ((data ?? []) as Array<CheckInWorkout & CheckInFacts>).filter(w => checkInWanted(w, now));
    const due = wanted.filter(w => checkInDue(w, now));
    out.due = due.length;
    out.held = wanted.length - due.length;
    if (due.length === 0) return out;

    const { data: sent, error: sentError } = await admin
      .from('notifications')
      .select('metadata')
      .eq('type', 'session_reminder')
      .in('metadata->>check_in_workout_id', due.map(w => w.id))
      .order('created_at', { ascending: false })
      .limit(1000);
    // Unknown is not "none sent": without the memory, a run would bell everyone again.
    if (sentError) throw sentError;
    const already = new Set(
      ((sent ?? []) as Array<{ metadata: Record<string, unknown> | null }>).map(n => checkInKey(String(n.metadata?.check_in_workout_id), String(n.metadata?.check_in_from))),
    );
    for (const w of due) {
      if (already.has(checkInKey(w.id, w.last_activity_at))) continue;
      const result = await insertBells(admin, [w.profile_id], null, checkInCopy(w), checkInMetadata(w));
      if (result.error) out.failed += 1;
      else out.sent += 1;
    }
  } catch (e) {
    out.failed += 1;
    console.error('[WORKOUT CHECK-IN] failed:', e);
  }
  return out;
}
