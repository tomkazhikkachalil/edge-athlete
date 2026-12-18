import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { aspectHidden } from '@/lib/training-privacy';
import { fetchTrainingPrivacy } from '@/lib/training-privacy-server';
import { validateEntriesPayload, type EntryExercise } from '@/lib/workouts/entries';
import { exerciseExtraColumns, setExtraColumns } from '@/lib/workouts/set-fields';
import { healEntriesMedia } from '@/lib/workouts/entries-heal-server';
import { exerciseRefOf } from '@/lib/workout-config';
import { ROUTINE_FILLS, entriesToRoutineExercises, routineToEntries, serverToRoutine, type RoutineFill, type ServerRoutineRow } from '@/lib/workouts/routines';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import { lastFill, markSuggested, suggestedFill, type ExerciseSuggestion } from '@/lib/workouts/routine-preview';
import { readTrainingSettings } from '@/lib/workouts/training-settings-server';
import { readLiftUnit } from '@/lib/activities/unit-prefs-server';
import { defaultStepFor, setInUnit } from '@/lib/workouts/weight-unit';
import { autoTagSets } from '@/lib/workouts/set-types';
import { isLiftExercise } from '@/lib/workouts/live-rules';
import { readRoutineSessions } from '@/lib/workouts/routine-server';
import {
  resolveEventRoutine,
  type RoutinePlan,
} from '@/lib/calendar/event-routine';
import { reportRouteError } from '@/lib/observability/report';
import { proxyWorkoutMedia, sortNestedWorkouts, WORKOUT_SESSION_SELECT } from '@/lib/workouts/read-server';
import { projectWorkoutsFor } from '@/lib/workouts/visitor-projection';
import { MAX_WORKOUT_S } from '@/lib/workouts/timing';
import { isValidTimeZone } from '@/lib/calendar/time-zones';
import { resolveActivityAccess } from '@/lib/activities/read-server';

/**
 * Training workout sessions.
 *
 * GET  /api/workouts?profileId=xxx[&status=active][&limit=20]
 *   Sessions with nested exercises/sets, newest first. Access model mirrors
 *   /api/vitals: owner sees all; public profiles visible to everyone;
 *   accepted followers see private profiles. Non-owners only ever receive
 *   COMPLETED sessions. The owner's read lazily finalizes stale actives
 *   (>6h idle) — no cron.
 *
 * POST /api/workouts
 *   { mode: 'live', title?, routineId?, startWith? }
 *                                        → start a live session (409 if one
 *                                          is already in progress). With
 *                                          routineId, the routine's exercises
 *                                          are MATERIALIZED into the session
 *                                          (copy-on-start: target_sets set
 *                                          rows each, prefilled from the
 *                                          routine's planned sets per
 *                                          startWith 'saved' | 'empty'; the
 *                                          session keeps routine_id, 335, and
 *                                          shares no rows with the routine)
 *                                          before the response, so a refresh
 *                                          right after starting still sees
 *                                          them.
 *   { mode: 'manual', title?, startedAt, durationSeconds, notes?, exercises }
 *                                        → back-log a completed workout
 *                                          atomically (compensating delete)
 */

const SESSION_SELECT = WORKOUT_SESSION_SELECT;

interface SessionRow {
  id: string;
  status: string;
  started_at: string;
  last_activity_at: string;
  exercises?: Array<{ position: number; sets?: Array<{ set_number: number }> }>;
}

const sortNested = (sessions: SessionRow[]): void => sortNestedWorkouts(sessions);

/**
 * Bulk-insert a session's exercises+sets (two admin-client calls, not a true
 * transaction). Callers compensate by deleting the session on failure —
 * cascade removes any half-written children.
 */
async function insertSessionEntries(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  sessionId: string,
  profileId: string,
  exercises: EntryExercise[]
): Promise<{ ok: true } | { ok: false; step: string; error: unknown }> {
  if (exercises.length === 0) return { ok: true };

  const { data: exerciseRows, error: exercisesError } = await supabase
    .from('workout_exercises')
    .insert(
      exercises.map((exercise, index) => ({
        session_id: sessionId,
        profile_id: profileId,
        name: exercise.name,
        exercise_key: exercise.exerciseKey,
        // 306: the identity, computed HERE (never taken from the client) — an index filter for one exercise's history.
        exercise_ref: exerciseRefOf(exercise.exerciseKey, exercise.name) || null,
        category: exercise.category,
        position: index,
        notes: exercise.notes,
        client_id: exercise.clientId,
        group_id: exercise.groupId ?? null,
        group_kind: exercise.groupKind ?? null,
        group_rounds: exercise.groupRounds ?? null,
        ...exerciseExtraColumns(exercise),
      }))
    )
    .select('id, position');

  if (exercisesError || !exerciseRows) {
    return { ok: false, step: 'exercises', error: exercisesError };
  }

  const byPosition = new Map(exerciseRows.map(row => [row.position, row.id]));
  const setRows = exercises.flatMap((exercise, index) =>
    exercise.sets.map(set => ({
      exercise_id: byPosition.get(index),
      profile_id: profileId,
      set_number: set.setNumber,
      reps: set.reps,
      weight: set.weight,
      weight_unit: set.weightUnit,
      duration_seconds: set.durationSeconds,
      distance: set.distance,
      distance_unit: set.distanceUnit,
      completed_at: set.completedAt,
      media: set.media,
      rest_seconds: set.restSeconds ?? null,
      ...setExtraColumns(set),
    }))
  );

  if (setRows.length > 0) {
    const { error: setsError } = await supabase.from('workout_sets').insert(setRows);
    if (setsError) {
      return { ok: false, step: 'sets', error: setsError };
    }
  }
  return { ok: true };
}

// Viewer-dependent (the owner's rows, a follower's, a block): every answer is `private, no-store`.
export async function GET(request: NextRequest) {
  const response = await readWorkouts(request);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

async function readWorkouts(request: NextRequest): Promise<NextResponse | Response> {
  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(request.url);
    const profileId = searchParams.get('profileId');
    if (profileId && !isUuid(profileId)) {
      return NextResponse.json({ error: 'Invalid profile ID' }, { status: 400 });
    }
    const statusFilter = searchParams.get('status');
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '20', 10) || 20, 1), 50);

    if (!profileId) {
      return NextResponse.json({ error: 'profileId is required' }, { status: 400 });
    }

    // Optional auth — needed for private profile / owner access
    let currentUserId: string | null = null;
    try {
      const user = await requireAuth(request);
      currentUserId = user.id;
    } catch {
      currentUserId = null;
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, visibility')
      .eq('id', profileId)
      .single();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    // The ONE gate of Training's readers (resolveActivityAccess — "one wave" phase 2, Nov 2026): a block either
    // way, a departed athlete, a private profile's accepted followers, and a guardian as the owner. This route kept
    // its own visibility + follow check until now, which never asked about a block.
    const access = currentUserId === profileId ? ({ ok: true, audience: 'owner' } as const) : await resolveActivityAccess(supabase, currentUserId, profileId);
    if (!access.ok) {
      return NextResponse.json({ error: 'This profile is private' }, { status: 403 });
    }
    const isOwner = access.audience === 'owner';

    // Training privacy (migration 122): workouts hidden (or the whole section)
    // → 200 with an empty list, indistinguishable from no data on purpose.
    if (!isOwner && aspectHidden(await fetchTrainingPrivacy(supabase, profileId), 'workouts', isOwner)) {
      return NextResponse.json({ sessions: [], hidden: true });
    }

    let query = supabase
      .from('workout_sessions')
      .select(SESSION_SELECT)
      .eq('profile_id', profileId)
      .order('started_at', { ascending: false })
      .limit(limit);

    // Non-owners never see in-progress sessions, one the owner hid (269), nor
    // an UNPOSTED finished one (Training fixes PR 4: share_decided_at NULL =
    // the owner has not reached Post or Done — their draft).
    if (!isOwner) {
      query = query.eq('status', 'completed').is('profile_hidden_at', null).not('share_decided_at', 'is', null);
    } else if (statusFilter === 'active') {
      query = query.eq('status', 'active');
    }

    const { data: sessions, error } = await query;

    if (error) {
      reportRouteError('Error fetching workouts:', error);
      return NextResponse.json({ error: 'Failed to fetch workouts' }, { status: 500 });
    }

    sortNested((sessions ?? []) as unknown as SessionRow[]);
    // Proxy workout-set media bytes — the one reader's rule (workouts/read-server.ts), shared with Training's History.
    proxyWorkoutMedia((sessions ?? []) as unknown as Parameters<typeof proxyWorkoutMedia>[0], profileId);
    // A visitor never receives rest, effort, reps left, the planner's fields, the muscles or the notes (visitor-projection.ts).
    return NextResponse.json({ sessions: projectWorkoutsFor(sessions || [], isOwner) });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('GET /api/workouts error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const body = await request.json();

    const title =
      typeof body.title === 'string' && body.title.trim().length > 0
        ? body.title.trim().slice(0, 120)
        : null;

    if (body.mode === 'live') {
      // Malformed requests fail before any state checks
      // Program E2: the start screen decides the clock BEFORE the row exists (260's column).
      if (body.timed !== undefined && typeof body.timed !== 'boolean') {
        return NextResponse.json({ error: 'timed must be a boolean' }, { status: 400 });
      }
      if (body.routineId !== undefined && body.eventId !== undefined) {
        return NextResponse.json(
          { error: 'Provide routineId or eventId, not both' },
          { status: 400 }
        );
      }
      if (body.fromSessionId !== undefined && (body.routineId !== undefined || body.eventId !== undefined)) {
        return NextResponse.json({ error: 'Provide one of routineId, eventId or fromSessionId' }, { status: 400 });
      }
      // 335: "Start with" — what the wells are prefilled with for THIS workout. It never changes the routine.
      // 'saved' | 'empty' read the routine's own sets; 'last' takes the sets of the routine's previous workout (B3).
      // 336 (Task D): 'suggested' is 'last' with each lift moved by rules 1 to 6 from its last rated set — only when the
      // athlete's suggestions are on (never for a supervised profile); otherwise it starts as 'last'.
      if (body.startWith !== undefined && body.startWith !== 'last' && body.startWith !== 'suggested' && !ROUTINE_FILLS.includes(body.startWith)) {
        return NextResponse.json({ error: 'Invalid startWith' }, { status: 400 });
      }
      const fill: RoutineFill = body.startWith === 'empty' ? 'empty' : 'saved';
      // "Suggested": per plan exercise, the suggestion that moved its weight (the wells it filled read as suggested).
      let suggestionNotes: Array<ExerciseSuggestion | null> = [];

      // One live session at a time: 409 with the open one — however old it
      // is (Drafts round: nothing finishes at read time; the reopen prompt
      // and Drafts offer Resume / Finish / Discard, the sweep's 7-day rule
      // finishes an abandoned one).
      const { data: actives } = await supabase
        .from('workout_sessions')
        .select('id')
        .eq('profile_id', user.id)
        .eq('status', 'active')
        .limit(1);
      if (actives && actives.length > 0) {
        return NextResponse.json(
          { error: 'Workout already in progress', activeSessionId: actives[0].id },
          { status: 409 }
        );
      }

      // Starting from a saved routine OR a scheduled calendar event:
      // authorize + load the plan BEFORE creating the session, so a bad id
      // never leaves an empty session behind
      let plan: RoutinePlan | null = null;
      // 335: the routine this workout is started from (the owner's own routine only — never an event's), and what its wells start with.
      let routineId: string | null = null;
      if (body.routineId !== undefined) {
        if (typeof body.routineId !== 'string' || body.routineId.length === 0) {
          return NextResponse.json({ error: 'Invalid routine' }, { status: 400 });
        }
        const { data: routineRow, error: routineError } = await supabase
          .from('workout_routines')
          .select(
            `id, name, weights_mode, created_at, updated_at, profile_id,
             exercises:workout_routine_exercises (
               name, exercise_key, category, position, notes, target_sets, group_id, group_kind, group_rounds, sets
             )`
          )
          .eq('id', body.routineId)
          .single();
        if (routineError || !routineRow) {
          return NextResponse.json({ error: 'Routine not found' }, { status: 404 });
        }
        if (routineRow.profile_id !== user.id) {
          return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }
        // The owner's routine WITH its planned sets. (An event's plan below goes through buildRoutineSnapshot, which
        // carries no sets on purpose: a guest never starts on the organizer's weights.)
        const own = serverToRoutine(routineRow as unknown as ServerRoutineRow);
        plan = { name: own.name, exercises: own.exercises };
        routineId = own.id;
        // "Start with: Last": the same exercises, each with what was done in this routine's previous workout
        // (lastFill keeps the saved sets for an exercise that workout skipped, and all of them when there is none).
        if (body.startWith === 'last' || body.startWith === 'suggested') {
          const { sessions } = await readRoutineSessions(supabase, user.id, own.id, 1);
          const training = body.startWith === 'suggested' ? await readTrainingSettings(supabase, user.id) : null;
          if (training?.suggestionsEnabled) {
            // The weight step is a number of the athlete's lifting unit (weight-unit.ts stepForSet).
            const suggested = suggestedFill(own.exercises, sessions[0], training.weightStep, await readLiftUnit(supabase, user.id));
            plan = { name: own.name, exercises: suggested.exercises };
            suggestionNotes = suggested.notes;
          } else {
            plan = { name: own.name, exercises: lastFill(own.exercises, sessions[0]) };
          }
        }
      }

      // "Do it again" (Training tab redesign, Task D, Dec 15 2026): the athlete's own finished workout as the plan —
      // the same exercises in the same order, each set prefilled with what was done then ("Start with: Last").
      // Nothing is stored for it: the plan is read from that workout and copied on start, like a routine's.
      if (body.fromSessionId !== undefined) {
        if (typeof body.fromSessionId !== 'string' || !isUuid(body.fromSessionId)) {
          return NextResponse.json({ error: 'Invalid workout' }, { status: 400 });
        }
        const { data: past } = await supabase.from('workout_sessions').select(SESSION_SELECT).eq('id', body.fromSessionId).maybeSingle();
        const pastRow = past as unknown as (ServerWorkoutSession & { profile_id: string }) | null;
        // Someone else's workout answers as no workout at all.
        if (!pastRow || pastRow.profile_id !== user.id || pastRow.status !== 'completed') {
          return NextResponse.json({ error: 'Workout not found' }, { status: 404 });
        }
        sortNested([pastRow] as unknown as SessionRow[]);
        const exercises = entriesToRoutineExercises(serverToEntries(pastRow), 'weights');
        if (exercises.length === 0) return NextResponse.json({ error: 'That workout has no exercises' }, { status: 400 });
        plan = { name: pastRow.title || 'Workout', exercises };
      }

      // Scheduled workout: any non-declined guest (or the organizer) starts
      // their OWN session from the event's routine — live version when the
      // organizer still has it, frozen snapshot otherwise. workout_routines
      // RLS stays owner-only; access is authorized through the guest row.
      if (body.eventId !== undefined) {
        if (typeof body.eventId !== 'string' || body.eventId.length === 0) {
          return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
        }
        const { data: event } = await supabase
          .from('events')
          .select('id, organizer_id, status, title, routine_id, routine_snapshot')
          .eq('id', body.eventId)
          .maybeSingle();
        if (!event) {
          return NextResponse.json({ error: 'Event not found' }, { status: 404 });
        }
        if (event.organizer_id !== user.id) {
          const { data: guest } = await supabase
            .from('event_guests')
            .select('status')
            .eq('event_id', event.id)
            .eq('profile_id', user.id)
            .maybeSingle();
          if (!guest) {
            // Outsiders never learn the event exists (calendar convention)
            return NextResponse.json({ error: 'Event not found' }, { status: 404 });
          }
          if (guest.status === 'declined') {
            return NextResponse.json({ error: 'You declined this event' }, { status: 403 });
          }
        }
        if (event.status === 'cancelled') {
          return NextResponse.json({ error: 'This event was cancelled' }, { status: 400 });
        }
        plan = await resolveEventRoutine(supabase, event);
        if (!plan) {
          return NextResponse.json({ error: 'No workout attached to this event' }, { status: 400 });
        }
      }

      const now = new Date().toISOString();
      const { data: session, error } = await supabase
        .from('workout_sessions')
        .insert({
          profile_id: user.id,
          title: title ?? plan?.name ?? null,
          status: 'active',
          source: 'live',
          started_at: now,
          last_activity_at: now,
          ...(typeof body.timed === 'boolean' ? { timed: body.timed } : {}),
          // 347: where the workout is, for the check-in bell's quiet hours. Unreadable = unknown, never a refusal.
          ...(typeof body.timeZone === 'string' && isValidTimeZone(body.timeZone) ? { time_zone: body.timeZone } : {}),
          ...(routineId ? { routine_id: routineId } : {}),
        })
        .select()
        .single();

      if (error) {
        reportRouteError('Error starting workout:', error);
        return NextResponse.json({ error: 'Failed to start workout' }, { status: 500 });
      }

      if (plan) {
        // 340: the athlete's lifting unit. A planned weight saved in the other unit starts as the nearest weight they
        // can load in theirs (their weight step, else 5 lb / 2.5 kg). Not chosen = every set starts as it was saved.
        const liftUnit = await readLiftUnit(supabase, user.id);
        const loadStep = liftUnit ? (await readTrainingSettings(supabase, user.id)).weightStep ?? defaultStepFor(liftUnit) : 0;
        // Copy-on-start: materialize the plan's exercises — each set prefilled from the routine's planned set (335), never ticked
        // 336 (Task C2): the leading warm ups are tagged at the start, from the weights the wells were given.
        const seeded = routineToEntries(plan.exercises, undefined, fill)
          // The suggested mark: the sets at the suggested weight in its unit (routine-preview.ts markSuggested).
          .map((e, i) => (suggestionNotes[i] ? { ...e, sets: markSuggested(e.sets, suggestionNotes[i]) } : e))
          .map(e => (liftUnit ? { ...e, sets: e.sets.map(s => setInUnit(s, liftUnit, loadStep)) } : e))
          .map(e => (isLiftExercise(e) ? { ...e, sets: [...autoTagSets(e.sets, { planned: true })] } : e));
        const result = await insertSessionEntries(supabase, session.id, user.id, seeded);
        if (!result.ok) {
          reportRouteError(`Routine start failed at ${result.step}:`, result.error);
          await supabase.from('workout_sessions').delete().eq('id', session.id);
          return NextResponse.json(
            { error: 'Nothing was saved — please try again.' },
            { status: 500 }
          );
        }
        const { data: full } = await supabase
          .from('workout_sessions')
          .select(SESSION_SELECT)
          .eq('id', session.id)
          .single();
        sortNested([full] as unknown as SessionRow[]);
        return NextResponse.json({ session: full ?? session }, { status: 201 });
      }

      return NextResponse.json({ session }, { status: 201 });
    }

    if (body.mode === 'manual') {
      const startedAtMs = Date.parse(body.startedAt);
      if (Number.isNaN(startedAtMs) || startedAtMs > Date.now() + 24 * 60 * 60 * 1000) {
        return NextResponse.json({ error: 'A valid start date is required' }, { status: 400 });
      }
      const durationSeconds = Number(body.durationSeconds);
      if (!Number.isFinite(durationSeconds) || durationSeconds < 60 || durationSeconds > MAX_WORKOUT_S) {
        return NextResponse.json(
          { error: 'Duration must be between 1 minute and 32 hours' },
          { status: 400 }
        );
      }
      const notes =
        typeof body.notes === 'string' && body.notes.trim().length > 0
          ? body.notes.trim().slice(0, 1000)
          : null;
      const validated = validateEntriesPayload(healEntriesMedia(body.exercises ?? []));
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }

      const startedAtIso = new Date(startedAtMs).toISOString();
      const endedAtIso = new Date(startedAtMs + durationSeconds * 1000).toISOString();

      const { data: session, error: sessionError } = await supabase
        .from('workout_sessions')
        .insert({
          profile_id: user.id,
          title,
          notes,
          status: 'completed',
          source: 'manual',
          started_at: startedAtIso,
          ended_at: endedAtIso,
          duration_seconds: Math.floor(durationSeconds),
          last_activity_at: endedAtIso,
        })
        .select()
        .single();

      if (sessionError || !session) {
        reportRouteError('Error creating manual workout:', sessionError);
        return NextResponse.json({ error: 'Failed to save workout' }, { status: 500 });
      }

      // Children — compensating delete on failure (session cascade removes all)
      const result = await insertSessionEntries(supabase, session.id, user.id, validated.exercises);
      if (!result.ok) {
        reportRouteError(`Manual workout creation failed at ${result.step}:`, result.error);
        await supabase.from('workout_sessions').delete().eq('id', session.id);
        return NextResponse.json(
          { error: 'Nothing was saved — please try again.' },
          { status: 500 }
        );
      }

      const { data: full } = await supabase
        .from('workout_sessions')
        .select(SESSION_SELECT)
        .eq('id', session.id)
        .single();
      sortNested([full] as unknown as SessionRow[]);
      return NextResponse.json({ session: full ?? session }, { status: 201 });
    }

    return NextResponse.json({ error: 'Unknown mode' }, { status: 400 });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('POST /api/workouts error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
