import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { requireAuth, getProfileRole, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { UUID_RE } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';

// POST /api/guardian/athletes/[profileId]/cochats/[conversationId]
// Family console, Phase 4: a guardian joins (or declines) a chat their
// athlete may only have with a guardian in it. Guardians only, like the
// contact decision it stands beside. Not gated on the redesign flag: a chat
// that is waiting must always be answerable.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ profileId: string; conversationId: string }> }
) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'family-settings', { userId: user.id });
    if (limited) return limited;
    const { profileId, conversationId } = await params;
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    if (!UUID_RE.test(profileId) || !UUID_RE.test(conversationId)) {
      return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
    }
    const role = await getProfileRole(user.id, profileId);
    // Co-managers (327): a helper with Chats takes the seat too.
    if (role !== 'guardian' &&
        !(role === 'viewer' && await (await import('@/lib/family/managers-server')).canManage(getSupabaseAdmin(), user.id, profileId, 'chats'))) {
      return NextResponse.json({ error: 'Guardian access required' }, { status: 403 });
    }
    const body = await request.json().catch(() => ({}));
    const decision = body.decision === 'join' || body.decision === 'decline' ? body.decision : null;
    if (!decision) {
      return NextResponse.json({ error: "decision ('join'|'decline') is required" }, { status: 400 });
    }

    const { joinCoChat, declineCoChat } = await import('@/lib/family/cochat-server');
    const input = { conversationId, athleteId: profileId, guardianId: user.id };
    const out = decision === 'join' ? await joinCoChat(getSupabaseAdmin(), input) : await declineCoChat(getSupabaseAdmin(), input);
    if (!out.ok) {
      return NextResponse.json({ error: out.error }, { status: out.status }); // hardening-ok: crafted strings, see family/cochat-server.ts
    }
    await (await import('@/lib/family/managers-server')).recordFamilyActivity(getSupabaseAdmin(), profileId, user.id, decision === 'join' ? 'chat_joined' : 'chat_declined', { conversation_id: conversationId });
    return NextResponse.json({ ok: true, decision, conversationId });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] co-chat decision error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
