import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin } from '@/lib/auth-server';
import { requireProfileRoleOrAbility } from '@/lib/family/manager-gate';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';

// Family console, Phase 6b (329): who is taking a managed athlete to an event.
//
// GET   ?eventIds=a,b  the rows for those events and the managers who can do
//       Schedule. A guardian, or a helper with Schedule.
// POST  { eventId, action: 'take' | 'ask' | 'clear', askedId? }. The same gate.
// Only in a build with the redesign on.

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const available = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;

async function supervised(profileId: string): Promise<boolean> {
  const { data } = await getSupabaseAdmin().from('profiles').select('supervision_state').eq('id', profileId).maybeSingle();
  return data?.supervision_state === 'supervised';
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NextResponse.json({ error: 'Not available' }, { status: 404 });
    const { user } = await requireProfileRoleOrAbility(request, profileId, 'manage_privacy', 'schedule');
    if (!(await supervised(profileId))) return NextResponse.json({ rides: {}, people: [], viewerId: user.id }, { headers: NO_STORE });
    const eventIds = (new URL(request.url).searchParams.get('eventIds') ?? '').split(',').filter(isUuid).slice(0, 60);
    const admin = getSupabaseAdmin();
    const { readRides, scheduleManagers } = await import('@/lib/family/rides-server');
    const [rides, people] = await Promise.all([readRides(admin, profileId, eventIds), scheduleManagers(admin, profileId)]);
    return NextResponse.json({
      rides: Object.fromEntries([...rides].map(([id, r]) => [id, { takerId: r.taker_id, askedId: r.asked_id }])),
      people,
      viewerId: user.id,
    }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] rides read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NextResponse.json({ error: 'Not available' }, { status: 404 });
    const { user } = await requireProfileRoleOrAbility(request, profileId, 'manage_privacy', 'schedule');
    const limited = await enforceRateLimit(request, 'family-rides', { userId: user.id });
    if (limited) return limited;
    const body = (await request.json().catch(() => null)) as { eventId?: unknown; action?: unknown; askedId?: unknown } | null;
    const action = body?.action;
    if (typeof body?.eventId !== 'string' || !isUuid(body.eventId) || (action !== 'take' && action !== 'ask' && action !== 'clear')) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }
    if (!(await supervised(profileId))) return NextResponse.json({ error: 'Only for a managed athlete.' }, { status: 409 });
    const { setRide } = await import('@/lib/family/rides-server');
    const result = await setRide(getSupabaseAdmin(), user.id, profileId, body.eventId, action, typeof body.askedId === 'string' ? body.askedId : null);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] rides write error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
