import { NextRequest, NextResponse } from 'next/server';
import { isUuid, UUID_RE } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';

// ── POST /api/messages/[conversationId]/participants ──────────────────────────
// Add participants to a group conversation. Admin only.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { conversationId } = await params;
    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }
    const body = await request.json();
    const { profileIds } = body;

    if (!profileIds || !Array.isArray(profileIds) || profileIds.length === 0) {
      return NextResponse.json({ error: 'profileIds array is required' }, { status: 400 });
    }

    // Verify the requester is an admin in this conversation
    const { data: myParticipant } = await supabase
      .from('conversation_participants')
      .select('id, role')
      .eq('conversation_id', conversationId)
      .eq('profile_id', user.id)
      .is('left_at', null)
      .is('held_at', null)
      .maybeSingle();

    if (!myParticipant) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    if (myParticipant.role !== 'admin') {
      return NextResponse.json({ error: 'Only admins can add participants' }, { status: 403 });
    }

    // Verify it's a group conversation
    const { data: conv } = await supabase
      .from('conversations')
      .select('type, cochat_for, closed_at')
      .eq('id', conversationId)
      .single();

    if (conv?.type !== 'group') {
      return NextResponse.json({ error: 'Cannot add participants to a direct message' }, { status: 400 });
    }
    // Co-chat (326): its members are the adult, the athlete and their
    // guardians. A guardian joins from the Family console, nobody is added.
    if (conv.cochat_for || conv.closed_at) {
      return NextResponse.json({ error: 'People cannot be added to this chat.' }, { status: 403 });
    }

    // Skip profiles who are already ACTIVE members — upserting them would
    // demote admins to 'member' and reset their joined_at.
    if (profileIds.length > 50 || profileIds.some((id: unknown) => typeof id !== 'string' || !UUID_RE.test(id))) {
      return NextResponse.json({ error: 'Invalid participant id' }, { status: 400 });
    }
    const candidateIds = [...new Set<string>(profileIds)].filter(id => id !== user.id);
    const { data: activeRows } = await supabase
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId)
      .in('profile_id', candidateIds)
      .is('left_at', null);
    const alreadyActive = new Set((activeRows || []).map(r => r.profile_id));

    // Upsert participants (re-add if they previously left)
    const newParticipants = candidateIds
      .filter((id: string) => !alreadyActive.has(id))
      .map((id: string) => ({
        conversation_id: conversationId,
        profile_id: id,
        role: 'member',
        left_at: null,
        joined_at: new Date().toISOString(),
      }));

    if (newParticipants.length === 0) {
      return NextResponse.json({ success: true, added: 0 });
    }

    // The same gates as creating a group (blocks, each person's messaging
    // setting, a supervised adder's setting, first contact with a supervised
    // child), plus blocks against a supervised child already in the group.
    // Before Dec 2026 this door checked nothing.
    const { data: memberRows } = await supabase
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId)
      .is('left_at', null);
    const { checkGroupMembers } = await import('@/lib/messages/group-gates-server');
    const refusal = await checkGroupMembers(
      supabase,
      user.id,
      newParticipants.map(p => p.profile_id),
      (memberRows || []).map(r => r.profile_id as string).filter(id => id !== user.id)
    );
    if (refusal) {
      return NextResponse.json({ error: refusal.error }, { status: refusal.status });
    }

    const { error } = await supabase
      .from('conversation_participants')
      .upsert(newParticipants, { onConflict: 'conversation_id,profile_id' });

    if (error) {
      reportRouteError('POST /api/messages/[id]/participants error:', error);
      return NextResponse.json({ error: 'Failed to add participants' }, { status: 500 });
    }

    // Co-chat (326): a managed athlete whose guardian must be in the room
    // first does not see the group until one joins. Best-effort.
    const { holdAthletesInGroup } = await import('@/lib/family/cochat-server');
    await holdAthletesInGroup(supabase, conversationId, user.id);

    // The notices (349): one "added" line per person, quiet — and the ONE
    // bell a notice rings: the person added is told (Tom, Dec 18 2026), after
    // the hold above so a chat held from them is not announced to them.
    const { recordConversationEvents, notifyAdded } = await import('@/lib/messages/events-server');
    const addedIds = newParticipants.map(p => p.profile_id);
    await recordConversationEvents(supabase, conversationId, user.id, addedIds.map(id => ({ kind: 'added' as const, targetId: id })));
    await notifyAdded(supabase, { conversationId, actorId: user.id, addedIds });

    return NextResponse.json({ success: true, added: newParticipants.length });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('POST /api/messages/[id]/participants error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
