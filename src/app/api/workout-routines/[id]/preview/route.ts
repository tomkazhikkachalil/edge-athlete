import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { ROUTINE_SELECT, serverToRoutine, type ServerRoutineRow } from '@/lib/workouts/routines';
import { readRoutineSessions } from '@/lib/workouts/routine-server';
import { readTrainingSettings } from '@/lib/workouts/training-settings-server';
import { reportRouteError } from '@/lib/observability/report';

/**
 * GET /api/workout-routines/[id]/preview — owner only. The routine preview's
 * ONE read (gym redesign Task B3, 335): the routine with its planned sets, its
 * last six finished workouts (newest first, with their sets) and how many
 * there are in all. Everything the screen shows is derived from this in
 * src/lib/workouts/routine-preview.ts.
 */

// The viewer's own planning data: never a shared cache's.
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid routine ID' }, { status: 400, headers: NO_STORE });
    }

    const { data: row, error } = await supabase
      .from('workout_routines')
      .select(`profile_id, ${ROUTINE_SELECT}`)
      .eq('id', id)
      .maybeSingle();
    if (error) {
      reportRouteError('Error fetching routine preview:', error);
      return NextResponse.json({ error: 'Failed to fetch routine' }, { status: 500, headers: NO_STORE });
    }
    // Another account's routine reads as missing: an id never confirms that a routine exists.
    if (!row || (row as unknown as { profile_id: string }).profile_id !== user.id) {
      return NextResponse.json({ error: 'Routine not found' }, { status: 404, headers: NO_STORE });
    }

    // Task D: whether "Suggested" is offered (suggestions on, never a supervised profile), and the athlete's weight step.
    const [{ sessions, total }, training] = await Promise.all([readRoutineSessions(supabase, user.id, id), readTrainingSettings(supabase, user.id)]);
    return NextResponse.json(
      { routine: serverToRoutine(row as unknown as ServerRoutineRow), sessions, sessionCount: total, suggestions: training.suggestionsEnabled, weightStep: training.weightStep },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('GET /api/workout-routines/[id]/preview error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
