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
import { latestClips, LATEST_CLIPS, type ClipMedia, type ClipSession, type TrainingClip } from './clips';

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
