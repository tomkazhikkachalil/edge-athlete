import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { isSupervisedProfile } from '@/lib/activities/connections-server';
import { fetchWithHeaderTimeout, isAbortError, STORAGE_ANSWER_TIMEOUT_MS } from '@/lib/net/fetch-timeout';
import { reportRouteError } from '@/lib/observability/report';
import { enforceRateLimit } from '@/lib/rate-limit';
import { PROGRESS_BUCKET } from '@/lib/training/photos';
import { progressPhotoPath } from '@/lib/training/photos-server';
import { isUuid } from '@/lib/uuid';

/**
 * GET /api/training/photos/[id]/file — the picture behind one progress photo
 * (Training tab redesign, Task F). The ONE door to it, and it opens for the
 * athlete alone: the photo must belong to the session's own profile. There is
 * no guardian path, no moderator override and no signed link to pass on (this
 * is why it is not served by /api/media/<token>). Anyone else, and a photo
 * that does not exist, get the same 404. It streams only that row's file, only
 * from uploads/progress/<the caller's id>/. `private, no-store`.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error: authError } = await getServerAuth(request);
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    const limited = await enforceRateLimit(request, 'media', { userId: user.id });
    if (limited) return limited;
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });

    const admin = getSupabaseAdmin();
    if (await isSupervisedProfile(admin, user.id)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
    const path = await progressPhotoPath(admin, user.id, id);
    if (!path) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
    const { data: signed, error: signError } = await admin.storage.from(PROGRESS_BUCKET).createSignedUrl(path, 60);
    if (signError || !signed?.signedUrl) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
    const upstream = await fetchWithHeaderTimeout(signed.signedUrl, { cache: 'no-store' }, STORAGE_ANSWER_TIMEOUT_MS);
    if (!upstream.ok) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });

    const headers = new Headers();
    for (const h of ['content-type', 'content-length']) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (!headers.has('content-type')) headers.set('content-type', 'application/octet-stream');
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Disposition', 'inline');
    return new NextResponse(upstream.body, { status: 200, headers });
  } catch (error) {
    if (error instanceof Response) return error;
    if (isAbortError(error)) return NextResponse.json({ error: 'Storage timed out' }, { status: 504, headers: NO_STORE });
    reportRouteError('[training/photos/[id]/file] GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
