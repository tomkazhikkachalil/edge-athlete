import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { hiddenAuthorsFor } from '@/lib/mutes';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/**
 * ONE notification with its actor — what a LIVE row needs (Nov 30 2026). The
 * realtime INSERT carries `actor_id` only, and the browser's own read of
 * `profiles` answers nothing for a private account the viewer does not
 * follow; this is the list read's answer (notifications_bell_page, 284) for a
 * single row: the owner's row, the same actor keys, and the same hidden rule
 * (a muted or blocked actor → `{ hidden: true }`, the row is not shown).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid notification ID' }, { status: 400, headers: NO_STORE });
    }

    const { data: row, error } = await supabaseAdmin
      .from('notifications')
      .select('id, type, title, message, action_url, is_read, read_at, created_at, action_status, action_taken_at, grouped_notification_id, metadata, post_id, comment_id, follow_id, actor_id')
      .eq('id', id)
      .eq('user_id', user.id) // Ensure user owns this notification
      .maybeSingle();

    if (error) {
      reportRouteError('[NOTIFICATIONS API] Error reading notification:', error);
      return NextResponse.json({ error: 'Failed to fetch notification' }, { status: 500, headers: NO_STORE });
    }
    if (!row) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404, headers: NO_STORE });
    }

    const { actor_id: actorId, ...notification } = row as { actor_id: string | null } & Record<string, unknown>;
    if (!actorId) {
      return NextResponse.json({ notification: { ...notification, actor: null } }, { headers: NO_STORE });
    }

    const [hidden, actorRead] = await Promise.all([
      hiddenAuthorsFor(supabaseAdmin, user.id), // Spec 2 (mig 223): a muted or blocked person's activity leaves the bell
      supabaseAdmin
        .from('profiles')
        .select('id, first_name, middle_name, last_name, full_name, avatar_url, handle')
        .eq('id', actorId)
        .maybeSingle(),
    ]);
    if (hidden.has(actorId)) {
      return NextResponse.json({ hidden: true }, { headers: NO_STORE });
    }
    if (actorRead.error) {
      reportRouteError('[NOTIFICATIONS API] Error reading notification actor:', actorRead.error);
    }

    return NextResponse.json(
      { notification: { ...notification, actor: actorRead.data ?? null } },
      { headers: NO_STORE }
    );
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[NOTIFICATIONS API] Error:', error);
    return NextResponse.json({ error: 'Failed to fetch notification' }, { status: 500, headers: NO_STORE });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid notification ID' }, { status: 400 });
    }
    const body = await request.json();
    const { is_read } = body;

    if (typeof is_read !== 'boolean') {
      return NextResponse.json({ error: 'is_read must be a boolean' }, { status: 400 });
    }

    // Update notification — marking unread also clears read_at
    const updateData: { is_read: boolean; read_at: string | null } = {
      is_read,
      read_at: is_read ? new Date().toISOString() : null,
    };

    const { error } = await supabaseAdmin
      .from('notifications')
      .update(updateData)
      .eq('id', id)
      .eq('user_id', user.id); // Ensure user owns this notification

    if (error) {
      reportRouteError('[NOTIFICATIONS API] Error updating notification:', error);
      return NextResponse.json({ error: 'Failed to update notification' }, { status: 500 });
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[NOTIFICATIONS API] Error:', error);
    return NextResponse.json(
      { error: 'Failed to update notification' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid notification ID' }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from('notifications')
      .delete()
      .eq('id', id)
      .eq('user_id', user.id); // Ensure user owns this notification

    if (error) {
      reportRouteError('[NOTIFICATIONS API] Error deleting notification:', error);
      return NextResponse.json({ error: 'Failed to delete notification' }, { status: 500 });
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[NOTIFICATIONS API] Error:', error);
    return NextResponse.json(
      { error: 'Failed to delete notification' },
      { status: 500 }
    );
  }
}
