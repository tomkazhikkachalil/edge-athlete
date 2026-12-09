import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { requireAuth, getProfileRole, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';

// POST /api/guardian/control-agreements/[id] — Family console, Phase 5.
// The OTHER guardian answers a request to loosen Controls: agree applies
// the stored change, not_yet drops it. Guardians only; the asker cannot
// answer their own request. Not gated on the redesign flag: a request that
// is waiting must always be answerable.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'family-settings', { userId: user.id });
    if (limited) return limited;
    const { id } = await params;
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || !isUuid(id)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const body = (await request.json().catch(() => ({}))) as { decision?: unknown };
    if (body.decision !== 'agree' && body.decision !== 'not_yet') {
      return NextResponse.json({ error: 'decision must be agree or not_yet' }, { status: 400 });
    }
    const admin = getSupabaseAdmin();
    const { readAgreement, decideAgreement } = await import('@/lib/family/managers-server');
    const agreement = await readAgreement(admin, id);
    // Same answer for "no such request" and "not yours".
    const role = agreement ? await getProfileRole(user.id, agreement.profileId) : null;
    if (!agreement || role !== 'guardian') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (agreement.status !== 'pending') {
      return NextResponse.json({ error: 'This was already answered.' }, { status: 409 });
    }
    // A locked account: only the request to unlock can be agreed to.
    if (body.decision === 'agree' && !agreement.change.unlock && (await (await import('@/lib/family/safety-server')).isLocked(admin, agreement.profileId))) {
      return NextResponse.json({ error: 'This account is locked. Unlock it first.', code: 'account_locked' }, { status: 409 });
    }
    const result = await decideAgreement(admin, user.id, agreement, body.decision === 'agree');
    if (!result.ok) {
      if (result.reason === 'own') return NextResponse.json({ error: 'The other guardian answers this one.' }, { status: 403 });
      if (result.reason === 'gone') return NextResponse.json({ error: 'This was already answered.' }, { status: 409 });
      return NextResponse.json({ error: 'Could not record the decision. Please try again.' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] control agreement error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
