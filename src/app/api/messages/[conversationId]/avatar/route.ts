import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { getSupabaseAdmin, requireActiveWriter } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { removeGroupPictureFile, storeGroupPictureFile } from '@/lib/messages/group-picture-server';
import { hasNotices, recordConversationEvents } from '@/lib/messages/events-server';

/**
 * POST /api/messages/[conversationId]/avatar — set a group chat's picture
 * (Tom, Dec 18 2026). Field `avatar`: the small derived render the browser
 * made (the profile avatar's recipe, 5 MB at most). The group's ADMINS only —
 * the name's rule, so there is one rule and members cannot change the picture
 * back and forth. Not a one-to-one chat (it shows the other person), not a
 * co-chat (326 keeps its own look). Removing the picture is
 * PATCH /api/messages/[conversationId] with `avatar_url: null`.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ conversationId: string }> }) {
  try {
    const user = await requireActiveWriter(request, { limit: 'upload' });
    const { conversationId } = await params;
    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }
    const admin = getSupabaseAdmin();
    const [{ data: me }, { data: conversation }] = await Promise.all([
      admin.from('conversation_participants').select('role').eq('conversation_id', conversationId).eq('profile_id', user.id).is('left_at', null).is('held_at', null).maybeSingle(),
      admin.from('conversations').select('type, avatar_url, cochat_for').eq('id', conversationId).maybeSingle(),
    ]);
    if (!me || !conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    if (me.role !== 'admin') {
      return NextResponse.json({ error: 'Only admins can update group settings' }, { status: 403 });
    }
    if (!hasNotices(conversation)) {
      return NextResponse.json({ error: 'This chat has no picture of its own.' }, { status: 403 });
    }

    const formData = await request.formData();
    const file = formData.get('avatar');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    const stored = await storeGroupPictureFile(admin, conversationId, file, Date.now());
    if (!stored.ok) {
      if (stored.status === 500) reportRouteError('POST /api/messages/[id]/avatar upload failed');
      return NextResponse.json({ error: stored.error }, { status: stored.status });
    }
    const { error } = await admin.from('conversations').update({ avatar_url: stored.url }).eq('id', conversationId);
    if (error) {
      await removeGroupPictureFile(admin, stored.url);
      reportRouteError('POST /api/messages/[id]/avatar row write failed:', error);
      return NextResponse.json({ error: 'Failed to save the picture' }, { status: 500 });
    }
    await removeGroupPictureFile(admin, conversation.avatar_url as string | null);
    await recordConversationEvents(admin, conversationId, user.id, [{ kind: 'picture_changed' }]);
    return NextResponse.json({ success: true, avatar_url: stored.url });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('POST /api/messages/[id]/avatar error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
