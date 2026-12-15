// ── The reader of an athlete's latest set clips (server) ─────────────────────
// Training tab redesign, Task A (Dec 14 2026). The Overview shows the newest
// three clips an athlete attached to a set. Nothing is stored for it: the
// newest completed workouts are read with only their sets' media, and the
// pure picker (clips.ts) takes the first three.
//
// Admin client; the ROUTE decides who may read. `visitor` narrows the rows to
// what a non-owner may ever receive — a completed session the owner has not
// hidden and has decided (Post or Done reached) — the same rows every other
// Training reader hands a visitor. The media goes out through the media
// proxy, keyed by the owner's profile (`workout`), exactly as a workout's own
// read does (read-server.ts proxyWorkoutMedia): the proxy re-checks the
// viewer and the Training `workouts` aspect on every request for the bytes.

import type { SupabaseClient } from '@supabase/supabase-js';
import { proxyWorkoutMedia } from '@/lib/workouts/read-server';
import { exerciseRefOf } from '@/lib/workout-config';
import { latestClips, LATEST_CLIPS, liftClips, type ClipMedia, type ClipSession, type LiftClip, type LiftClipRow, type TrainingClip } from './clips';

/** How many of the newest workouts are looked through. An athlete who films a set does so often; one who never does costs one narrow read. */
const CLIP_SESSIONS = 40;

const SELECT = 'id, started_at, exercises:workout_exercises ( name, position, sets:workout_sets ( set_number, media ) )';

interface Row {
  id: string;
  started_at: string;
  exercises: Array<{ name: string; position: number; sets: Array<{ set_number: number; media: ClipMedia[] | null }> }> | null;
}

export async function readLatestClips(admin: SupabaseClient, profileId: string, opts: { visitor: boolean }, n: number = LATEST_CLIPS): Promise<{ ok: true; clips: TrainingClip[] } | { ok: false }> {
  let q = admin.from('workout_sessions').select(SELECT).eq('profile_id', profileId).eq('status', 'completed').order('started_at', { ascending: false }).limit(CLIP_SESSIONS);
  if (opts.visitor) q = q.is('profile_hidden_at', null).not('share_decided_at', 'is', null);
  const { data, error } = await q;
  if (error) {
    console.error('[training/clips] read failed:', error.message);
    return { ok: false };
  }
  const rows = ((data ?? []) as unknown as Row[]).filter(r => (r.exercises ?? []).some(e => (e.sets ?? []).some(s => Array.isArray(s.media) && s.media.length > 0)));
  // The same proxy step a workout's own read takes: a stored address becomes a signed proxy path.
  proxyWorkoutMedia(rows as unknown as Parameters<typeof proxyWorkoutMedia>[0], profileId);
  const sessions: ClipSession[] = rows.map(r => ({
    id: r.id,
    startedAt: r.started_at,
    exercises: (r.exercises ?? []).map(e => ({ name: e.name, position: e.position, sets: (e.sets ?? []).map(s => ({ setNumber: s.set_number, media: s.media })) })),
  }));
  return { ok: true, clips: latestClips(sessions, n) };
}

const LIFT_PAGE = 1000;
const LIFT_MAX_ROWS = 10_000;
const LIFT_SELECT =
  'id, name, exercise_key, exercise_ref, session:workout_sessions!inner ( id, started_at, status, profile_hidden_at, share_decided_at ), sets:workout_sets ( set_number, media )';

interface LiftRow {
  id: string;
  name: string;
  exercise_key: string | null;
  session: { id: string; started_at: string };
  sets: Array<{ set_number: number; media: ClipMedia[] | null }> | null;
}

/**
 * Task B (Dec 15 2026): one clip per lift per workout — every lift's, or one
 * lift's (`ref`, through the (profile_id, exercise_ref) index of migration 306,
 * with identity recomputed here as bests-server.ts does). The same visitor
 * rows and the same proxy step as `readLatestClips`.
 */
export async function readLiftClips(admin: SupabaseClient, profileId: string, opts: { visitor: boolean; ref?: string }): Promise<{ ok: true; clips: LiftClip[] } | { ok: false }> {
  const kept: LiftRow[] = [];
  for (let from = 0; from < LIFT_MAX_ROWS; from += LIFT_PAGE) {
    let q = admin.from('workout_exercises').select(LIFT_SELECT).eq('profile_id', profileId).eq('session.status', 'completed').order('id', { ascending: true }).range(from, from + LIFT_PAGE - 1);
    if (opts.visitor) q = q.is('session.profile_hidden_at', null).not('session.share_decided_at', 'is', null);
    if (opts.ref) q = q.or(`exercise_ref.eq.${JSON.stringify(opts.ref)},exercise_ref.is.null`); // hardening-ok: the route admits a ref of letters, digits and underscores only
    const { data, error } = await q;
    if (error) {
      console.error('[training/clips] lift read failed:', error.message);
      return { ok: false };
    }
    const rows = (data ?? []) as unknown as LiftRow[];
    for (const r of rows) {
      if (opts.ref && exerciseRefOf(r.exercise_key, r.name) !== opts.ref) continue;
      if ((r.sets ?? []).some(s => Array.isArray(s.media) && s.media.length > 0)) kept.push(r);
    }
    if (rows.length < LIFT_PAGE) break;
  }
  proxyWorkoutMedia([{ exercises: kept }] as unknown as Parameters<typeof proxyWorkoutMedia>[0], profileId);
  const rows: LiftClipRow[] = kept.map(r => ({
    sessionId: r.session.id,
    startedAt: r.session.started_at,
    ref: exerciseRefOf(r.exercise_key, r.name),
    name: r.name,
    sets: (r.sets ?? []).map(s => ({ setNumber: s.set_number, media: s.media })),
  }));
  return { ok: true, clips: liftClips(rows) };
}
