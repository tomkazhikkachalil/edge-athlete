import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { aspectHidden } from '@/lib/training-privacy';
import { projectWorkoutForVisitor } from '@/lib/workouts/visitor-projection';
import { fetchTrainingPrivacy } from '@/lib/training-privacy-server';
import { healStoredMediaUrl, toProxyUrl } from '@/lib/media/proxy-url';
import { reportRouteError } from '@/lib/observability/report';
import { clampAt, finishDuration, planPause, planResume, planTimeEdit } from '@/lib/workouts/timing';
import { refreshWorkoutPostStats } from '@/lib/workouts/post-stats-server';
import { isValidTimeZone } from '@/lib/calendar/time-zones';
import { resolveActivityAccess } from '@/lib/activities/read-server';

// Viewer-dependent (the owner's draft, a follower's view, a block): never a shared cache's.
const NO_STORE = { 'Cache-Control': 'private, no-store' };

const SESSION_SELECT = `
  *,
  exercises:workout_exercises (
    *,
    sets:workout_sets (*)
  )
`;

interface NestedSession {
  exercises?: Array<{ position: number; sets?: Array<{ set_number: number }> }>;
}

function sortNested(session: NestedSession): void {
  session.exercises?.sort((a, b) => a.position - b.position);
  for (const exercise of session.exercises ?? []) {
    exercise.sets?.sort((a, b) => a.set_number - b.set_number);
  }
}

/**
 * GET /api/workouts/[id] — one session with nested exercises/sets.
 * The owner (or their guardian) sees any status; anyone else the profile
 * admits (resolveActivityAccess) sees a completed, decided, not-hidden one.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid workout ID' }, { status: 400 });
    }

    let currentUserId: string | null = null;
    try {
      const user = await requireAuth(request);
      currentUserId = user.id;
    } catch {
      currentUserId = null;
    }

    const { data: session, error } = await supabase
      .from('workout_sessions')
      .select(SESSION_SELECT)
      .eq('id', id)
      .single();

    if (error || !session) {
      return NextResponse.json({ error: 'Workout not found' }, { status: 404 });
    }

    // The ONE gate of Training's readers (resolveActivityAccess: blocks either way, a departed athlete, supervision,
    // a guardian as the owner) — this route kept its own visibility + follow check until "one wave" phase 2 (Nov 2026),
    // which never asked about a block. The athlete's own session skips it (the editor reads through here).
    const isSelf = currentUserId === session.profile_id;
    const access = isSelf ? null : await resolveActivityAccess(supabase, currentUserId, session.profile_id);
    const isOwner = isSelf || (access?.ok === true && access.audience === 'owner');
    if (!isOwner) {
      // In progress, or hidden by its owner (269): nothing to see — the same 404 as "no such workout", asked FIRST
      // (whoever is refused below still cannot tell a draft from nothing).
      // An unposted finished workout (share_decided_at NULL) is the owner's draft — a visitor never sees it (Training fixes PR 4).
      if (session.status !== 'completed' || session.profile_hidden_at || !session.share_decided_at) {
        return NextResponse.json({ error: 'Workout not found' }, { status: 404, headers: NO_STORE });
      }
      if (!access?.ok) {
        return NextResponse.json({ error: 'This profile is private' }, { status: 403, headers: NO_STORE });
      }
      // Training privacy (migration 122): closes the lazy-details path used by
      // WorkoutPostCard — the card already degrades to "unavailable".
      if (aspectHidden(await fetchTrainingPrivacy(supabase, session.profile_id), 'workouts', false)) {
        return NextResponse.json({ error: 'This profile is private' }, { status: 403, headers: NO_STORE });
      }
    }

    sortNested(session as NestedSession);
    // Proxy workout-set media (governed by the owner profile + workouts aspect).
    const s = session as { profile_id: string; exercises?: Array<{ sets?: Array<{ media?: Array<{ url?: string; thumbnailUrl?: string }> }> }> };
    for (const exercise of s.exercises ?? []) {
      for (const set of exercise.sets ?? []) {
        if (Array.isArray(set.media)) {
          set.media = set.media.map((m: { url?: string; thumbnailUrl?: string }) => {
            const stored = m?.url ? (healStoredMediaUrl(m.url) ?? m.url) : m?.url;
            // A clip's poster (video posters PR 2b) rides the same proxy as the clip.
            const poster = m?.thumbnailUrl ? (healStoredMediaUrl(m.thumbnailUrl) ?? m.thumbnailUrl) : undefined;
            return {
              ...m,
              url: (stored ? toProxyUrl(stored, { type: 'workout', id: s.profile_id }) : stored) ?? stored,
              ...(poster ? { thumbnailUrl: toProxyUrl(poster, { type: 'workout', id: s.profile_id }) ?? poster } : {}),
            };
          });
        }
      }
    }
    // A visitor never receives rest, effort, reps left, the planner's fields, the muscles or the notes (visitor-projection.ts).
    return NextResponse.json({ session: isOwner ? session : projectWorkoutForVisitor(session) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('GET /api/workouts/[id] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PATCH /api/workouts/[id] — owner only.
 * Body: { title?, notes?, postId?, decided?: true, hidden?: boolean, finish?: { endedAt },
 *         pause?: { at }, resume?: { at }, timed?: boolean, effort?: 1–10 | null,
 *         stillGoing?: { at, timeZone? }, durationSeconds?: number }
 * stillGoing (Dec 17 2026): "Yes" to "Still working out?" — activity at `at`, so the
 * next check-in counts from there. durationSeconds: a FINISHED workout's time,
 * corrected by its owner (1 minute to 32 hours; the end follows).
 * effort (265, Oct 16 2026): how hard the session felt, asked on the summary.
 * postId (Post) and decided (Done) stamp share_decided_at (253; Training
 * fixes PR 4, Oct 21 2026): a completed session without it is UNPOSTED —
 * the owner has not reached the preview step's Post or Done yet; Finish
 * records, it never decides.
 * finish completes a live session (endedAt clamped to started_at..now+5min;
 * never before an open pause; the pauses excluded; NULL duration when
 * untimed — workouts/timing.ts).
 * pause / resume (workout screen PR 2, 260) are SERVER facts stamped with
 * the CLIENT's clock (`at`, clamped — the same clock domain the entries
 * PUT's stale guard reads), each a compare-and-set: pause requires
 * paused_at NULL, resume requires the paused_at value that was read (the
 * pause's accrual into paused_seconds is computed here — PostgREST cannot
 * write a column-relative value). timed toggles the clock while active; an
 * untimed finish saves no duration.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid workout ID' }, { status: 400 });
    }
    const body = await request.json();

    const { data: session, error: fetchError } = await supabase
      .from('workout_sessions')
      .select('profile_id, status, started_at, timed, paused_seconds, paused_at, share_decided_at')
      .eq('id', id)
      .single();

    if (fetchError || !session) {
      return NextResponse.json({ error: 'Workout not found' }, { status: 404 });
    }
    if (session.profile_id !== user.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    // ── The clock (260): pause / resume are their own compare-and-set writes ──
    if (body.pause !== undefined || body.resume !== undefined) {
      const nowMs = Date.now();
      if (body.pause !== undefined) {
        const plan = planPause(session, body.pause?.at, nowMs);
        if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: plan.status });
        const { data: rows, error } = await supabase.from('workout_sessions').update(plan.update).eq('id', id).eq('status', 'active').is('paused_at', null).select('*');
        if (error) {
          reportRouteError('Error pausing workout:', error);
          return NextResponse.json({ error: 'Failed to pause workout' }, { status: 500 });
        }
        if (!rows || rows.length === 0) return NextResponse.json({ error: 'Workout is already paused' }, { status: 409 });
        return NextResponse.json({ session: rows[0] });
      }
      const plan = planResume(session, body.resume?.at, nowMs);
      if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: plan.status });
      const { data: rows, error } = await supabase.from('workout_sessions').update(plan.update).eq('id', id).eq('paused_at', plan.expectPausedAt).select('*');
      if (error) {
        reportRouteError('Error resuming workout:', error);
        return NextResponse.json({ error: 'Failed to resume workout' }, { status: 500 });
      }
      if (!rows || rows.length === 0) return NextResponse.json({ error: 'Workout is not paused' }, { status: 409 });
      return NextResponse.json({ session: rows[0] });
    }

    // "Still working out?" → yes. Only ever forward: a set logged meanwhile stands.
    if (body.stillGoing !== undefined) {
      if (session.status !== 'active') return NextResponse.json({ error: 'Workout is already finished' }, { status: 409 });
      const at = new Date(clampAt(body.stillGoing?.at, Date.parse(session.started_at), Date.now())).toISOString();
      // 347: "yes" also says where they are now (a workout started before the column has none).
      const zone = typeof body.stillGoing?.timeZone === 'string' && isValidTimeZone(body.stillGoing.timeZone) ? { time_zone: body.stillGoing.timeZone as string } : {};
      const { error } = await supabase.from('workout_sessions').update({ last_activity_at: at, ...zone }).eq('id', id).eq('status', 'active').lt('last_activity_at', at);
      if (error) {
        reportRouteError('Error answering the workout check-in:', error);
        return NextResponse.json({ error: 'Failed to update workout' }, { status: 500 });
      }
      return NextResponse.json({ ok: true });
    }

    const updates: Record<string, unknown> = {};
    if (body.durationSeconds !== undefined) {
      const plan = planTimeEdit(session, body.durationSeconds);
      if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: plan.status });
      Object.assign(updates, plan.update);
    }
    if (body.timed !== undefined) {
      if (typeof body.timed !== 'boolean') return NextResponse.json({ error: 'timed must be a boolean' }, { status: 400 });
      if (session.status !== 'active') return NextResponse.json({ error: 'Workout is already finished' }, { status: 409 });
      updates.timed = body.timed;
      // Untimed: an open pause means nothing any more — close it.
      if (!body.timed && session.paused_at) updates.paused_at = null;
    }

    if (body.effort !== undefined) {
      const e = body.effort;
      if (e !== null && !(typeof e === 'number' && Number.isInteger(e) && e >= 1 && e <= 10)) {
        return NextResponse.json({ error: 'effort must be 1–10' }, { status: 400 });
      }
      updates.effort = e;
    }
    if (body.title !== undefined) {
      updates.title =
        typeof body.title === 'string' && body.title.trim().length > 0
          ? body.title.trim().slice(0, 120)
          : null;
    }
    if (body.notes !== undefined) {
      updates.notes =
        typeof body.notes === 'string' && body.notes.trim().length > 0
          ? body.notes.trim().slice(0, 1000)
          : null;
    }
    if (body.postId !== undefined && body.postId !== null) {
      // Link only a post the user actually owns
      const { data: post } = await supabase
        .from('posts')
        .select('id, profile_id')
        .eq('id', body.postId)
        .single();
      if (!post || post.profile_id !== user.id) {
        return NextResponse.json({ error: 'Invalid post' }, { status: 400 });
      }
      updates.post_id = body.postId;
      updates.share_decided_at = new Date().toISOString();
    }
    // Done (Training fixes PR 4): the feed switch OFF — the workout stays in
    // Training, nothing is posted, and the decision is stamped so nothing
    // offers "Finish posting" again. keepPrivate (253) is gone since 269;
    // hiding is `hidden` below.
    if (body.decided !== undefined) {
      if (body.decided !== true) return NextResponse.json({ error: 'decided must be true' }, { status: 400 });
      if (!session.share_decided_at) updates.share_decided_at = new Date().toISOString();
    }
    if (body.hidden !== undefined) {
      if (typeof body.hidden !== 'boolean') return NextResponse.json({ error: 'hidden must be a boolean' }, { status: 400 });
      updates.profile_hidden_at = body.hidden ? new Date().toISOString() : null;
    }
    if (body.finish) {
      // Re-finishing a completed session would recompute duration_seconds
      // from now − started_at and corrupt the stored duration (review-mode
      // edits PATCH title only; nothing legitimate re-sends finish).
      if (session.status === 'completed') {
        return NextResponse.json({ error: 'Workout is already finished' }, { status: 409 });
      }
      const startedMs = Date.parse(session.started_at);
      const nowMs = Date.now();
      const requestedMs = clampAt(body.finish.endedAt, startedMs, nowMs);
      // The one finish rule (timing.ts): never before an open pause, pauses
      // excluded, NULL when untimed; the finish closes any open pause.
      const plan = finishDuration({ ...session, timed: updates.timed === undefined ? session.timed : (updates.timed as boolean) }, requestedMs);
      updates.status = 'completed';
      // Training fixes PR 4 (Oct 21 2026): Finish is the RECORD, not the decision —
      // the workout stands in Training at once, and `share_decided_at` stays NULL
      // ("Finish posting": the pill, the prompt, Drafts and the start screen keep
      // offering the preview step) until Post (`postId`) or Done (`decided`).
      updates.ended_at = new Date(plan.endedMs).toISOString();
      updates.duration_seconds = plan.durationSeconds;
      updates.paused_at = null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
    }

    const { data: updated, error: updateError } = await supabase
      .from('workout_sessions')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (updateError) {
      reportRouteError('Error updating workout:', updateError);
      return NextResponse.json({ error: 'Failed to update workout' }, { status: 500 });
    }

    // Training fixes PR 5 (Oct 21 2026): a posted workout's summary follows its title — and its time (Dec 17 2026).
    if ((body.title !== undefined || body.durationSeconds !== undefined) && updated?.post_id && updated.status === 'completed') await refreshWorkoutPostStats(supabase, id);

    return NextResponse.json({ session: updated });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('PATCH /api/workouts/[id] error:', error);
    return NextResponse.json({ error: 'Failed to update workout' }, { status: 500 });
  }
}

/**
 * DELETE /api/workouts/[id] — owner only. Children cascade; a linked share
 * post survives (its chip data is denormalized in stats_data).
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid workout ID' }, { status: 400 });
    }

    const { data: session, error: fetchError } = await supabase
      .from('workout_sessions')
      .select('profile_id')
      .eq('id', id)
      .single();

    if (fetchError || !session) {
      return NextResponse.json({ error: 'Workout not found' }, { status: 404 });
    }
    if (session.profile_id !== user.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { error: deleteError } = await supabase
      .from('workout_sessions')
      .delete()
      .eq('id', id);

    if (deleteError) {
      reportRouteError('Error deleting workout:', deleteError);
      return NextResponse.json({ error: 'Failed to delete workout' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('DELETE /api/workouts/[id] error:', error);
    return NextResponse.json({ error: 'Failed to delete workout' }, { status: 500 });
  }
}
