import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';

// GET /api/profile/managed-state — what a managed athlete must be able to
// see about their OWN account right now (Tom, Dec 8 2026: tell them,
// plainly): is it locked and by whom, is it quiet hours and until when.
// NOT behind the redesign's switch: a lock and quiet hours hold in every
// build, so the athlete is told in every build. Anyone not managed gets
// `{ managed: false }` after one read.

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const admin = getSupabaseAdmin();
    const { data: me } = await admin.from('profiles').select('supervision_state').eq('id', user.id).maybeSingle();
    if (me?.supervision_state !== 'supervised') {
      return NextResponse.json({ managed: false }, { headers: NO_STORE });
    }
    const { readFamilySafety, readLock } = await import('@/lib/family/safety-server');
    const { quietEndsAt } = await import('@/lib/family/safety');
    const [lock, safety] = await Promise.all([readLock(admin, user.id), readFamilySafety(admin, user.id)]);
    let lockedBy: string | null = null;
    if (lock?.lockedBy) {
      const { data } = await admin.from('profiles').select('first_name, full_name').eq('id', lock.lockedBy).maybeSingle();
      lockedBy = (data?.first_name || data?.full_name || null) as string | null;
    }
    const quietEnds = quietEndsAt(safety.quiet, new Date());
    return NextResponse.json({
      managed: true,
      locked: lock ? { byFirstName: lockedBy } : null,
      quiet: quietEnds && safety.quiet ? { end: safety.quiet.end, tz: safety.quiet.tz, endsAt: quietEnds.toISOString() } : null,
      // Live limits (every sport): what applies to the athlete's live games, so their own screen can say it.
      live: safety.liveWatch === 'everyone' && safety.liveLocation === 'live' ? null : { watch: safety.liveWatch, location: safety.liveLocation },
    }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[PROFILE] managed state read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
