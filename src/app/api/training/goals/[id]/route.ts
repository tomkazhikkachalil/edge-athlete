import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { removeGoal } from '@/lib/training/goals-server';
import { isUuid } from '@/lib/uuid';

/**
 * DELETE /api/training/goals/[id] — remove one of the caller's OWN goals
 * (Training tab redesign, Task F). The row stays with state = removed, so
 * nothing is lost; the item can then take a new goal. Another athlete's goal,
 * or one already removed, answers 404.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error: authError, limited } = await getServerAuth(request, { limit: 'settings-write' });
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    if (limited) return limited;
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Goal not found' }, { status: 404, headers: NO_STORE });
    const removed = await removeGoal(getSupabaseAdmin(), user.id, id);
    if (removed === null) return NextResponse.json({ error: 'The goal could not be removed. Try again.' }, { status: 500, headers: NO_STORE });
    if (!removed) return NextResponse.json({ error: 'Goal not found' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/goals/[id]] DELETE error:', error);
    return NextResponse.json({ error: 'The goal could not be removed. Try again.' }, { status: 500, headers: NO_STORE });
  }
}
