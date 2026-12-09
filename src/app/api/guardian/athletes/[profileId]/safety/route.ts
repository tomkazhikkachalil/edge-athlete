import { isPublicListing, loosensPublicListing } from '@/lib/family/public-listing';
import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin, requireProfileRole } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { cleanTime, isClubVerifiedSetting, isTimeZone } from '@/lib/family/safety';
import { isLiveLocation, isLiveWatch } from '@/lib/family/live';
import { isEmergencySetting } from '@/lib/family/rides';

// Family console, Phase 6a (328, docs/specs/family-console.md): Lock now,
// quiet hours, club-verified adults.
//
// GET    any seat on the athlete: the lock, the two settings, what the
//        profile is set to now.
// PATCH  a guardian ('manage_privacy'): { quiet: {start,end,tz} | null },
//        { clubVerified }, { coachNoted, clubVerified } (the Needs you card),
//        { liveWatch }, { liveLocation } or { emergencyInfo } (329).
// POST   a guardian: { action: 'lock' | 'unlock' }. Unlock follows the
//        "both must agree" switch (answers `waiting`).
// Only in a build with the redesign on. The gates that FOLLOW a lock or a
// saved window read the rows whatever the caller's screen looks like.

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const available = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;

/** These are a MANAGED athlete's settings. After the handover nobody reads
 *  or writes them here: not a former guardian (a viewer now), not the
 *  athlete (an owner, who passes the role matrix for their own profile). */
async function managed(profileId: string): Promise<boolean> {
  const { data } = await getSupabaseAdmin().from('profiles').select('supervision_state').eq('id', profileId).maybeSingle();
  return data?.supervision_state === 'supervised';
}
const NOT_MANAGED = () => NextResponse.json({ error: 'Only a managed athlete has these settings.' }, { status: 409, headers: NO_STORE });

/** With "both must agree" on and a second guardian: the request is sent and this is the answer. Otherwise null. */
async function askOtherGuardian(profileId: string, actorId: string, change: { clubVerified?: 'pre_approved'; quietOff?: boolean; publicListing?: 'masked' }): Promise<NextResponse | null> {
  const admin = getSupabaseAdmin();
  const { waitsForOtherGuardian, requestAgreement } = await import('@/lib/family/managers-server');
  if (!(await waitsForOtherGuardian(admin, profileId))) return null;
  const agreement = await requestAgreement(admin, actorId, profileId, change, []);
  if (!agreement) return NextResponse.json({ error: 'Could not send the request. Please try again.' }, { status: 500, headers: NO_STORE });
  return NextResponse.json({ ok: true, waiting: true, agreementId: agreement.id, ...(await payload(profileId, actorId)) }, { headers: NO_STORE });
}

async function payload(profileId: string, viewerId: string) {
  const admin = getSupabaseAdmin();
  const { readFamilySafety, readLock } = await import('@/lib/family/safety-server');
  const [lock, safety, { data: profile }, { data: waiting }] = await Promise.all([
    readLock(admin, profileId),
    readFamilySafety(admin, profileId),
    admin.from('profiles').select('visibility, messaging_permission, supervision_state').eq('id', profileId).maybeSingle(),
    admin.from('control_agreements').select('id, requested_by').eq('profile_id', profileId).eq('status', 'pending').contains('change', { unlock: true }).maybeSingle(),
  ]);
  let lockedByName: string | null = null;
  if (lock?.lockedBy) {
    const { data } = await admin.from('profiles').select('first_name, full_name').eq('id', lock.lockedBy).maybeSingle();
    lockedByName = lock.lockedBy === viewerId ? 'You' : ((data?.first_name || data?.full_name || 'A guardian') as string);
  }
  return {
    supervised: profile?.supervision_state === 'supervised',
    locked: lock ? { at: lock.lockedAt, byName: lockedByName } : null,
    unlockWaiting: waiting ? { mine: waiting.requested_by === viewerId } : null,
    clubVerified: safety.clubVerified,
    quiet: safety.quiet,
    liveWatch: safety.liveWatch,
    liveLocation: safety.liveLocation,
    emergencyInfo: safety.emergencyInfo,
    publicListing: safety.publicListing,
    visibility: (profile?.visibility as string | null) ?? null,
    messagingPermission: (profile?.messaging_permission as string | null) ?? null,
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NextResponse.json({ error: 'Not available' }, { status: 404 });
    const { user } = await requireProfileRole(request, profileId, 'read');
    if (!(await managed(profileId))) return NextResponse.json({ error: 'Not available' }, { status: 404, headers: NO_STORE });
    return NextResponse.json(await payload(profileId, user.id), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] safety read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NextResponse.json({ error: 'Not available' }, { status: 404 });
    const { user } = await requireProfileRole(request, profileId, 'manage_privacy');
    const limited = await enforceRateLimit(request, 'family-settings', { userId: user.id });
    if (limited) return limited;
    if (!(await managed(profileId))) return NOT_MANAGED();
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    const admin = getSupabaseAdmin();
    const server = await import('@/lib/family/safety-server');
    let result: Awaited<ReturnType<typeof server.setQuietHours>> | null = null;

    if ('coachNoted' in body) {
      if (typeof body.coachNoted !== 'string' || !isUuid(body.coachNoted) || !isClubVerifiedSetting(body.clubVerified)) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 });
      result = await server.noteCoach(admin, user.id, profileId, body.coachNoted, body.clubVerified);
    } else if ('clubVerified' in body) {
      if (!isClubVerifiedSetting(body.clubVerified)) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 });
      // Pre-approving is a loosening: it waits for the other guardian (Dec 8 2026).
      if (body.clubVerified === 'pre_approved') {
        const waiting = await askOtherGuardian(profileId, user.id, { clubVerified: 'pre_approved' });
        if (waiting) return waiting;
      }
      result = await server.setClubVerified(admin, user.id, profileId, body.clubVerified);
    } else if ('liveWatch' in body) {
      if (!isLiveWatch(body.liveWatch)) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 });
      result = await server.setLiveWatch(admin, user.id, profileId, body.liveWatch);
    } else if ('liveLocation' in body) {
      if (!isLiveLocation(body.liveLocation)) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 });
      result = await server.setLiveLocation(admin, user.id, profileId, body.liveLocation);
    } else if ('publicListing' in body) {
      if (!isPublicListing(body.publicListing)) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 });
      // Showing them again is a loosening: it waits for the other guardian.
      if (body.publicListing === 'masked' && loosensPublicListing((await server.readFamilySafety(admin, profileId)).publicListing, 'masked')) {
        const waiting = await askOtherGuardian(profileId, user.id, { publicListing: 'masked' });
        if (waiting) return waiting;
      }
      result = await server.setPublicListing(admin, user.id, profileId, body.publicListing);
    } else if ('emergencyInfo' in body) {
      if (!isEmergencySetting(body.emergencyInfo)) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 });
      result = await server.setEmergencyInfo(admin, user.id, profileId, body.emergencyInfo);
    } else if ('quiet' in body) {
      if (body.quiet === null) {
        // Turning quiet hours off is a loosening: it waits too.
        const waiting = await askOtherGuardian(profileId, user.id, { quietOff: true });
        if (waiting) return waiting;
        result = await server.setQuietHours(admin, user.id, profileId, null);
      } else {
        const q = (body.quiet ?? {}) as Record<string, unknown>;
        const start = cleanTime(q.start);
        const end = cleanTime(q.end);
        if (!start || !end || start === end) return NextResponse.json({ error: 'Choose a start and an end time that differ.' }, { status: 400 });
        if (!isTimeZone(q.tz)) return NextResponse.json({ error: 'Unknown time zone' }, { status: 400 });
        result = await server.setQuietHours(admin, user.id, profileId, { start, end, tz: q.tz });
      }
    }
    if (!result) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    return NextResponse.json({ ok: true, ...(await payload(profileId, user.id)) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] safety update error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) return NextResponse.json({ error: 'Not available' }, { status: 404 });
    const { user } = await requireProfileRole(request, profileId, 'manage_privacy');
    const limited = await enforceRateLimit(request, 'family-lock', { userId: user.id });
    if (limited) return limited;
    if (!(await managed(profileId))) return NOT_MANAGED();
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
    if (body?.action !== 'lock' && body?.action !== 'unlock') return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    const admin = getSupabaseAdmin();
    const { lockAthlete, unlockAthlete } = await import('@/lib/family/safety-server');
    const result = body.action === 'lock' ? await lockAthlete(admin, user.id, profileId) : await unlockAthlete(admin, user.id, profileId);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers: NO_STORE });
    return NextResponse.json({ ok: true, waiting: !!result.waiting, ...(await payload(profileId, user.id)) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] lock error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
