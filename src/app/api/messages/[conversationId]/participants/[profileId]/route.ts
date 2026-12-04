import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';

// ── DELETE /api/messages/[conversationId]/participants/[profileId] ────────────
// Leave conversation (profileId === self) or remove member (admin only).
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ conversationId: string; profileId: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { conversationId, profileId } = await params;
    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }
    if (!isUuid(profileId)) {
      return NextResponse.json({ error: 'Invalid profile ID' }, { status: 400 });
    }

    const isSelf = profileId === user.id;

    // Verify the requester is an active participant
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

    if (!isSelf && myParticipant.role !== 'admin') {
      return NextResponse.json({ error: 'Only admins can remove participants' }, { status: 403 });
    }

    // Co-chat (326): a guardian's seat is theirs to leave, never an admin's
    // to remove (the adult who started a co-chat is its admin).
    if (!isSelf) {
      const { data: target } = await supabase
        .from('conversation_participants')
        .select('seat_for')
        .eq('conversation_id', conversationId)
        .eq('profile_id', profileId)
        .is('left_at', null)
        .maybeSingle();
      if (target?.seat_for) {
        return NextResponse.json({ error: 'A parent in the chat cannot be removed.' }, { status: 403 });
      }
    }

    // Set left_at on the target participant
    const { error } = await supabase
      .from('conversation_participants')
      .update({ left_at: new Date().toISOString() })
      .eq('conversation_id', conversationId)
      .eq('profile_id', profileId)
      .is('left_at', null);

    if (error) {
      reportRouteError('DELETE /api/messages/[id]/participants/[pid] error:', error);
      return NextResponse.json({ error: 'Failed to remove participant' }, { status: 500 });
    }

    // Co-chat (326): the last guardian leaving pauses a co-chat (or hides a
    // group from their athlete again) until one joins. Best-effort.
    const { afterLeave } = await import('@/lib/family/cochat-server');
    await afterLeave(supabase, conversationId, profileId);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('DELETE /api/messages/[id]/participants/[pid] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
