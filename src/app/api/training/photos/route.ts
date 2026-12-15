import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { isSupervisedProfile } from '@/lib/activities/connections-server';
import { reportRouteError } from '@/lib/observability/report';
import { SUPERVISED_PHOTOS_MESSAGE, validateTakenOn } from '@/lib/training/photos';
import { addProgressPhoto, readProgressPhotos } from '@/lib/training/photos-server';

/**
 * /api/training/photos — the caller's OWN progress photos (Training tab
 * redesign, Task F; `progress_photos`, migration 344). Body images: the
 * athlete's alone. The profile is never taken from the request: it is the
 * session's, so a guardian acting for a child, a view-only seat and a visitor
 * have no way in. Off for a supervised child profile (403).
 *
 * GET  → { photos: [{ id, takenOn, url }], supervised }
 * POST { path, takenOn } → { photo }   `path` is the direct upload's incoming
 *      path (stageUpload); the server checks it is the caller's, that it is a
 *      picture, strips its metadata and moves it to progress/<profile id>/.
 *
 * private, no-store.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const { user, error: authError } = await getServerAuth(request);
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    const admin = getSupabaseAdmin();
    if (await isSupervisedProfile(admin, user.id)) return NextResponse.json({ photos: [], supervised: true }, { headers: NO_STORE });
    const photos = await readProgressPhotos(admin, user.id);
    if (!photos) return NextResponse.json({ error: 'Could not load photos' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ photos, supervised: false }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/photos] GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user, error: authError, limited } = await getServerAuth(request, { limit: 'upload' });
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    if (limited) return limited;
    const admin = getSupabaseAdmin();
    if (await isSupervisedProfile(admin, user.id)) return NextResponse.json({ error: SUPERVISED_PHOTOS_MESSAGE }, { status: 403, headers: NO_STORE });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    // "Today" for the athlete may be a day ahead of the server's: allow one day.
    const takenOn = validateTakenOn(body?.takenOn, new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
    if (!takenOn) return NextResponse.json({ error: 'Choose the day the photo is from, today or earlier' }, { status: 400, headers: NO_STORE });
    const added = await addProgressPhoto(admin, user.id, body?.path, takenOn);
    if (!added.ok) return NextResponse.json({ error: added.error }, { status: added.status, headers: NO_STORE });
    return NextResponse.json({ photo: added.photo }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/photos] POST error:', error);
    return NextResponse.json({ error: 'The photo could not be saved. Try again.' }, { status: 500, headers: NO_STORE });
  }
}
