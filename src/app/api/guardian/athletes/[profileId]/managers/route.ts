import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { requireAuth, getProfileRole, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { activityLine, isAlertChoice } from '@/lib/family/managers';

// /api/guardian/athletes/[profileId]/managers — Family console, Phase 5.
// GET   how this athlete's managers decide, what waits for agreement, the
//       shared record, and the caller's own alert choice. Any manager
//       (guardian or helper) reads it; only a guardian sees the request to
//       agree to.
// PATCH { alerts }             any manager, their OWN choice
//       { loosenNeedsBoth }    guardians only
// The people themselves (list, invite, abilities, remove) are the
// guardians route beside this one.

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const available = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ profileId: string }> }
) {
  try {
    const user = await requireAuth(request);
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const role = await getProfileRole(user.id, profileId);
    if (role !== 'guardian' && role !== 'viewer') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const admin = getSupabaseAdmin();
    const { readAccess, readLoosenNeedsBoth, readPendingAgreements, readRecent, guardianCount } = await import('@/lib/family/managers-server');
    // After the handover the record is the athlete's past, not a former
    // manager's to keep reading.
    if (!(await readAccess(admin, user.id, profileId))?.athleteSupervised) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const [access, loosenNeedsBoth, agreements, recent, guardians, { data: athlete }] = await Promise.all([
      readAccess(admin, user.id, profileId),
      readLoosenNeedsBoth(admin, profileId),
      role === 'guardian' ? readPendingAgreements(admin, [profileId]) : Promise.resolve([]),
      readRecent(admin, profileId),
      guardianCount(admin, profileId),
      admin.from('profiles').select('first_name').eq('id', profileId).maybeSingle(),
    ]);
    const athleteName = athlete?.first_name || 'your athlete';
    return NextResponse.json({
      isGuardian: role === 'guardian',
      alerts: isAlertChoice(access?.alerts) ? access.alerts : 'all',
      loosenNeedsBoth,
      guardianCount: guardians,
      agreement: agreements[0]
        ? { id: agreements[0].id, requestedByName: agreements[0].requestedByName, mine: agreements[0].requestedBy === user.id, aboutYou: agreements[0].change.removeGuardian === user.id, change: agreements[0].change, createdAt: agreements[0].createdAt }
        : null,
      recent: recent.map(r => ({ id: r.id, line: activityLine(r.kind, r.actorName, athleteName, r.detail), createdAt: r.createdAt })),
    }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] managers read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ profileId: string }> }
) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'family-settings', { userId: user.id });
    if (limited) return limited;
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const role = await getProfileRole(user.id, profileId);
    if (role !== 'guardian' && role !== 'viewer') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const body = (await request.json().catch(() => ({}))) as { alerts?: unknown; loosenNeedsBoth?: unknown };
    const admin = getSupabaseAdmin();
    const { setAlerts, setLoosenNeedsBoth } = await import('@/lib/family/managers-server');
    let changed = false;
    if (body.alerts !== undefined) {
      if (!isAlertChoice(body.alerts)) return NextResponse.json({ error: 'Invalid alert choice' }, { status: 400 });
      const out = await setAlerts(admin, user.id, profileId, body.alerts);
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status }); // hardening-ok: crafted strings
      changed = true;
    }
    if (body.loosenNeedsBoth !== undefined) {
      if (role !== 'guardian') return NextResponse.json({ error: 'Guardian access required' }, { status: 403 });
      if (typeof body.loosenNeedsBoth !== 'boolean') return NextResponse.json({ error: 'Invalid value' }, { status: 400 });
      // Turning the switch OFF is itself a loosening (Dec 8 2026): with a
      // second guardian it waits for them, or the switch protects nothing.
      if (body.loosenNeedsBoth === false) {
        const { waitsForOtherGuardian, requestAgreement } = await import('@/lib/family/managers-server');
        if (await waitsForOtherGuardian(admin, profileId)) {
          const agreement = await requestAgreement(admin, user.id, profileId, { switchOff: true }, []);
          if (!agreement) return NextResponse.json({ error: 'Could not send the request. Please try again.' }, { status: 500 });
          return NextResponse.json({ ok: true, waiting: true, agreementId: agreement.id });
        }
      }
      const out = await setLoosenNeedsBoth(admin, user.id, profileId, body.loosenNeedsBoth);
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status }); // hardening-ok: crafted strings
      changed = true;
    }
    if (!changed) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] managers patch error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
