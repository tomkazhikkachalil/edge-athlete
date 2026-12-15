import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { deleteProgressPhoto } from '@/lib/training/photos-server';
import { isUuid } from '@/lib/uuid';

/**
 * DELETE /api/training/photos/[id] — delete one of the caller's OWN progress
 * photos (Training tab redesign, Task F): the row and its file. This one is a
 * real delete: the photo is the athlete's private picture and they asked for
 * it to be gone. Another athlete's photo answers 404.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error: authError, limited } = await getServerAuth(request, { limit: 'settings-write' });
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    if (limited) return limited;
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Photo not found' }, { status: 404, headers: NO_STORE });
    const deleted = await deleteProgressPhoto(getSupabaseAdmin(), user.id, id);
    if (deleted === null) return NextResponse.json({ error: 'The photo could not be deleted. Try again.' }, { status: 500, headers: NO_STORE });
    if (!deleted) return NextResponse.json({ error: 'Photo not found' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/photos/[id]] DELETE error:', error);
    return NextResponse.json({ error: 'The photo could not be deleted. Try again.' }, { status: 500, headers: NO_STORE });
  }
}
