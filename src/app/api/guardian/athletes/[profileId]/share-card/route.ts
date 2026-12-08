import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin, requireProfileRole } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { isShareDays } from '@/lib/family/share-card';

// Family console, Phase 6c (330): the recruiting share card link.
// Guardians only (manage_privacy: a helper never makes or ends one).
//
// GET     the link that is on, if any (its end date; never the link itself).
// POST    { days: 7 | 30 | 90 }: a new link. The earlier one stops working.
//         The link is in this answer and nowhere else, ever.
// DELETE  turn it off.

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const available = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
const NOT_AVAILABLE = () => NextResponse.json({ error: 'Not available' }, { status: 404 });

async function managed(profileId: string): Promise<'ok' | 'not_managed' | 'locked'> {
  const admin = getSupabaseAdmin();
  const [{ data: p }, { data: lock }] = await Promise.all([
    admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle(),
    admin.from('athlete_locks').select('profile_id').eq('profile_id', profileId).maybeSingle(),
  ]);
  if (p?.supervision_state !== 'supervised') return 'not_managed';
  return lock ? 'locked' : 'ok';
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NOT_AVAILABLE();
    await requireProfileRole(request, profileId, 'manage_privacy');
    const { readShare } = await import('@/lib/family/extras-server');
    const row = await readShare(getSupabaseAdmin(), profileId);
    return NextResponse.json({ share: row ? { expiresAt: row.expires_at, createdAt: row.created_at } : null }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] share card read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NOT_AVAILABLE();
    const { user } = await requireProfileRole(request, profileId, 'manage_privacy');
    const limited = await enforceRateLimit(request, 'family-share-card', { userId: user.id });
    if (limited) return limited;
    const body = (await request.json().catch(() => null)) as { days?: unknown } | null;
    if (!isShareDays(body?.days)) return NextResponse.json({ error: 'Choose 7, 30 or 90 days' }, { status: 400 });
    const state = await managed(profileId);
    if (state === 'not_managed') return NextResponse.json({ error: 'This athlete manages their own account' }, { status: 409 });
    if (state === 'locked') return NextResponse.json({ error: 'The account is locked. Unlock it first.' }, { status: 409 });
    const { makeShare } = await import('@/lib/family/extras-server');
    const made = await makeShare(getSupabaseAdmin(), user.id, profileId, body.days);
    if (!made) return NextResponse.json({ error: 'Could not make the link' }, { status: 500 });
    return NextResponse.json({ share: { expiresAt: made.row.expires_at, createdAt: made.row.created_at }, path: `/athlete/card/${made.token}` }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] share card make error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NOT_AVAILABLE();
    const { user } = await requireProfileRole(request, profileId, 'manage_privacy');
    const limited = await enforceRateLimit(request, 'family-settings', { userId: user.id });
    if (limited) return limited;
    const { revokeShare } = await import('@/lib/family/extras-server');
    if (!(await revokeShare(getSupabaseAdmin(), user.id, profileId))) return NextResponse.json({ error: 'Could not turn the link off' }, { status: 500 });
    return NextResponse.json({ share: null }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] share card end error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
