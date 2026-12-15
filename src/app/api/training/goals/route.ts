import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { resolveActivityAccess } from '@/lib/activities/read-server';
import { reportRouteError } from '@/lib/observability/report';
import { validateGoalInput } from '@/lib/training/goals';
import { createGoal, readGoals } from '@/lib/training/goals-server';
import { isUuid } from '@/lib/uuid';

/**
 * /api/training/goals — an athlete's training goals (Training tab redesign,
 * Task F; `training_goals`, migration 343). Goals are the athlete's alone.
 *
 * GET  [?profileId=&weekStart=<ISO>] → { goals, options, activeCount }
 *      The caller's own goals, or (with profileId) those of an athlete the
 *      caller reads as the owner does: a full guardian. Anyone else gets 404,
 *      the same answer as a profile that does not exist. `options` (what a new
 *      goal can be for) is sent to the athlete only. `weekStart` is the
 *      reader's Monday, for "workouts a week".
 * POST { kind, itemRef?, targetValue, targetDate?, weekStart? } → { goals, … }
 *      Always the session's own profile. The start value, the unit and the
 *      direction are read on the server. 409: three active goals already, or
 *      an active goal for that item.
 *
 * Viewer-dependent → private, no-store.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

const weekStartOf = (raw: unknown): string | null => (typeof raw === 'string' && raw.length <= 40 && !Number.isNaN(Date.parse(raw)) ? raw : null);

export async function GET(request: NextRequest) {
  try {
    const { user, error: authError } = await getServerAuth(request);
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    const query = new URL(request.url).searchParams;
    const profileId = query.get('profileId') ?? user.id;
    if (!isUuid(profileId)) return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });
    const admin = getSupabaseAdmin();
    if (profileId !== user.id) {
      const access = await resolveActivityAccess(admin, user.id, profileId);
      if (!access.ok || access.audience !== 'owner') return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });
    }
    const answer = await readGoals(admin, profileId, weekStartOf(query.get('weekStart')));
    if (!answer) return NextResponse.json({ error: 'Could not load goals' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ ...answer, options: profileId === user.id ? answer.options : [] }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/goals] GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user, error: authError, limited } = await getServerAuth(request, { limit: 'settings-write' });
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    if (limited) return limited;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const validated = validateGoalInput(body, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400, headers: NO_STORE });
    const admin = getSupabaseAdmin();
    const weekStart = weekStartOf(body?.weekStart);
    const made = await createGoal(admin, user.id, validated.input, weekStart);
    if (!made.ok) return NextResponse.json({ error: made.error }, { status: made.status, headers: NO_STORE });
    const answer = await readGoals(admin, user.id, weekStart);
    if (!answer) return NextResponse.json({ error: 'Could not load goals' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ ...answer, id: made.id }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/goals] POST error:', error);
    return NextResponse.json({ error: 'The goal could not be saved. Try again.' }, { status: 500, headers: NO_STORE });
  }
}
