import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, requireAuth } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { readMuscleSessions } from '@/lib/workouts/muscle-history-server';

/**
 * GET /api/workouts/muscles — the signed-in athlete's finished workouts of the
 * last two years, each reduced to its lifts (name, main and assist muscles, the
 * sets that count): what Training → Muscles draws (the change note of Dec 9
 * 2026, Part 3). OWNER ONLY by construction: it takes no profile id, so it can
 * only ever read the caller's own rows. Viewer-dependent → private, no-store.
 * 200 { sessions: [{ startedAt, lifts: [{ name, main, assist, sets }] }] }
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const read = await readMuscleSessions(getSupabaseAdmin(), user.id);
    if (!read.ok) {
      reportRouteError('[workouts/muscles] read failed:', new Error('muscle sessions read failed'));
      return NextResponse.json({ error: 'Could not read your workouts.' }, { status: 500, headers: NO_STORE });
    }
    return NextResponse.json({ sessions: read.sessions }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[workouts/muscles] GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
