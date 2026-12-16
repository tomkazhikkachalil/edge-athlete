import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import {
  MAX_ROUTINES,
  ROUTINE_SELECT,
  routineExerciseRow,
  serverToRoutine,
  validateRoutinePayload,
  type ServerRoutineRow,
} from '@/lib/workouts/routines';
import { isRoutineSort, pageRoutines, searchRoutines, sortRoutines } from '@/lib/workouts/routine-list';
import { reportRouteError } from '@/lib/observability/report';

/** The athlete's own planning data: never stored by a browser or a shared cache. */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

/**
 * Saved workout routines (presets). Owner-only in both directions — routines
 * are private planning data with no visitor-facing surface, so there is no
 * profileId param and no public branch (contrast /api/workouts GET).
 *
 * GET  /api/workout-routines            → { routines } newest-updated first
 * GET  /api/workout-routines?limit=20&offset=0&q=&sort=all|favourites|recent|az
 *                                       → { routines, next, total, count }: one page of the searched,
 *                                         sorted list, favourites first (routine-list.ts)
 * POST /api/workout-routines            → { name, exercises } — create;
 *      409 on a duplicate name (case-insensitive), 400 at the routine cap
 */

export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);

    const { data: rows, error } = await supabase
      .from('workout_routines')
      .select(ROUTINE_SELECT)
      .eq('profile_id', user.id)
      .order('updated_at', { ascending: false });

    if (error) {
      reportRouteError('Error fetching routines:', error);
      return NextResponse.json({ error: 'Failed to fetch routines' }, { status: 500 });
    }

    // B2 (335): when each routine was last done, and how many finished workouts were started from it — one read
    // over the owner's linked sessions (the partial index), folded here. A failure only leaves the tiles without a date.
    const done = new Map<string, { lastDoneAt: string; sessionCount: number }>();
    const { data: linked, error: linkedError } = await supabase
      .from('workout_sessions')
      .select('routine_id, started_at')
      .eq('profile_id', user.id)
      .eq('status', 'completed')
      .not('routine_id', 'is', null)
      .order('started_at', { ascending: false })
      .limit(2000);
    if (linkedError) reportRouteError('Routine sessions read failed:', linkedError);
    for (const row of (linked ?? []) as Array<{ routine_id: string; started_at: string }>) {
      const seen = done.get(row.routine_id);
      if (seen) seen.sessionCount++;
      else done.set(row.routine_id, { lastDoneAt: row.started_at, sessionCount: 1 });
    }

    const routines = ((rows ?? []) as unknown as ServerRoutineRow[]).map(row => {
      const routine = serverToRoutine(row);
      return { ...routine, lastDoneAt: done.get(routine.id)?.lastDoneAt ?? null, sessionCount: done.get(routine.id)?.sessionCount ?? 0 };
    });

    // Training → Routines (Task E): `?limit=` asks for one page of the searched, sorted list (favourites first).
    // Without it the answer is every routine, newest-updated first, as the start screen and Settings read it.
    const query = new URL(request.url).searchParams;
    const limitParam = query.get('limit');
    if (limitParam !== null) {
      const limit = Number(limitParam);
      const offset = Number(query.get('offset') ?? '0');
      const sort = query.get('sort') ?? 'all';
      if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(offset) || offset < 0 || !isRoutineSort(sort)) {
        return NextResponse.json({ error: 'Invalid page' }, { status: 400, headers: NO_STORE });
      }
      const listed = sortRoutines(searchRoutines(routines, query.get('q')), sort);
      const page = pageRoutines(listed, offset, limit);
      // `count` is every routine the athlete has (the cap), `total` the ones this search and sort hold.
      return NextResponse.json({ routines: page.items, next: page.next, total: listed.length, count: routines.length }, { headers: NO_STORE });
    }

    return NextResponse.json({ routines });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('GET /api/workout-routines error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const body = await request.json();

    const validated = validateRoutinePayload(body);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const { count } = await supabase
      .from('workout_routines')
      .select('id', { count: 'exact', head: true })
      .eq('profile_id', user.id);
    if ((count ?? 0) >= MAX_ROUTINES) {
      return NextResponse.json(
        { error: `Routine limit reached (max ${MAX_ROUTINES})` },
        { status: 400 }
      );
    }

    const { data: routine, error: routineError } = await supabase
      .from('workout_routines')
      .insert({ profile_id: user.id, name: validated.name, weights_mode: validated.weightsMode })
      .select('id')
      .single();

    if (routineError || !routine) {
      if (routineError?.code === '23505') {
        return NextResponse.json(
          { error: 'You already have a routine with this name' },
          { status: 409 }
        );
      }
      reportRouteError('Error creating routine:', routineError);
      return NextResponse.json({ error: 'Failed to save routine' }, { status: 500 });
    }

    const { error: exercisesError } = await supabase.from('workout_routine_exercises').insert(
      validated.exercises.map((exercise, index) => routineExerciseRow(routine.id, user.id, exercise, index))
    );

    if (exercisesError) {
      // Compensating delete — nothing half-saved (cascade removes children)
      reportRouteError('Routine creation failed at exercises:', exercisesError);
      await supabase.from('workout_routines').delete().eq('id', routine.id);
      return NextResponse.json(
        { error: 'Nothing was saved — please try again.' },
        { status: 500 }
      );
    }

    const { data: full } = await supabase
      .from('workout_routines')
      .select(ROUTINE_SELECT)
      .eq('id', routine.id)
      .single();

    return NextResponse.json(
      { routine: serverToRoutine(full as unknown as ServerRoutineRow) },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('POST /api/workout-routines error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
