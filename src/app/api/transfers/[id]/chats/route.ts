import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';

// GET /api/transfers/[id]/chats — for the ATHLETE of an open handover: the
// chats a guardian sits in for them, to choose which carry on afterwards
// (Tom, Dec 8 2026). Titles only (the other people's names); no messages.

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Invalid transfer ID' }, { status: 400 });
    const admin = getSupabaseAdmin();
    const { data: transfer } = await admin.from('profile_transfers').select('profile_id, state, keep_chats').eq('id', id).maybeSingle();
    // Only the athlete themselves, and only while the handover is open.
    if (!transfer || transfer.profile_id !== user.id) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (['completed', 'cancelled', 'expired', 'aborted', 'failed'].includes(transfer.state as string)) {
      return NextResponse.json({ chats: [], kept: [] }, { headers: NO_STORE });
    }
    const { listOpenCoChats } = await import('@/lib/family/cochat-server');
    const chats = await listOpenCoChats(admin, user.id);
    const kept = Array.isArray(transfer.keep_chats) ? (transfer.keep_chats as string[]) : [];
    return NextResponse.json({ chats, kept }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[TRANSFERS] chats read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
