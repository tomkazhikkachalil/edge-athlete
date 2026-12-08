import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { requireAuth, getSupabaseAdmin, getProfileRole } from '@/lib/auth-server';
import { resolveProfileAction } from '@/lib/profile-roles';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';

// POST /api/guardian/control-asks/[id] { decision: 'allow' | 'not_yet' } —
// a guardian answers an athlete's Ask (Family console, SPEC 2.4). Allow
// moves that one row to the level asked for, through the Controls writer.
// A full guardian only ('manage_privacy'); the first answer wins.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'family-settings', { userId: user.id });
    if (limited) return limited;
    const { id } = await params;
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || !FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 || !isUuid(id)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const body = (await request.json().catch(() => ({}))) as { decision?: unknown };
    if (body.decision !== 'allow' && body.decision !== 'not_yet') {
      return NextResponse.json({ error: 'decision must be allow or not_yet' }, { status: 400 });
    }
    const admin = getSupabaseAdmin();
    const { readAsk, decideAsk } = await import('@/lib/family/controls-server');
    const ask = await readAsk(admin, id);
    // Same answer for "no such ask" and "not yours": nothing to learn from an id.
    const role = ask ? await getProfileRole(user.id, ask.profileId) : null;
    // Guardians only (327 keeps it so): allowing an Ask changes Controls,
    // and only a guardian changes Controls.
    if (!ask || !resolveProfileAction(role, 'manage_privacy')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (ask.status !== 'pending') {
      return NextResponse.json({ error: 'This was already answered.' }, { status: 409 });
    }
    // Co-managers (327): Allow loosens a row. With "both must agree" on and
    // a second guardian, it goes through Controls, where the other is asked.
    if (body.decision === 'allow') {
      // A locked account's Controls wait for the unlock. The ask stays open.
      if (await (await import('@/lib/family/safety-server')).isLocked(admin, ask.profileId)) {
        return NextResponse.json({ error: 'This account is locked. Unlock it first.', code: 'account_locked' }, { status: 409 });
      }
      const { readLoosenNeedsBoth, guardianCount } = await import('@/lib/family/managers-server');
      if ((await readLoosenNeedsBoth(admin, ask.profileId)) && (await guardianCount(admin, ask.profileId)) >= 2) {
        return NextResponse.json(
          { error: 'Both guardians agree before a control is loosened. Change it on Controls and the other guardian is asked.', code: 'needs_agreement' },
          { status: 409 }
        );
      }
    }
    const result = await decideAsk(admin, user.id, ask, body.decision === 'allow');
    if (!result.ok) {
      if (result.reason === 'gone') {
        return NextResponse.json({ error: 'This was already answered.' }, { status: 409 });
      }
      return NextResponse.json({ error: 'Could not record the decision. Please try again.' }, { status: 500 });
    }
    await (await import('@/lib/family/managers-server')).recordFamilyActivity(admin, ask.profileId, user.id, body.decision === 'allow' ? 'ask_allowed' : 'ask_declined', { row: ask.row });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] control ask decide error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
