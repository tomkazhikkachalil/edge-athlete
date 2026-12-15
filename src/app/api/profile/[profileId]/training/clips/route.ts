import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { resolveActivityAccess } from '@/lib/activities/read-server';
import { aspectHidden } from '@/lib/training-privacy';
import { fetchTrainingPrivacy } from '@/lib/training-privacy-server';
import { readLatestClips } from '@/lib/training/clips-server';

/**
 * GET /api/profile/[profileId]/training/clips — the Overview's latest clips
 * (Training tab redesign, Task A, Dec 14 2026): the newest three photos or
 * videos the athlete attached to a set, each with the workout it belongs to.
 *   → { clips: [{ sessionId, startedAt, exercise, url, type, thumbnailUrl, blurHash }], isOwner }
 *
 * The gate is the Training readers' ONE gate (resolveActivityAccess: blocks,
 * a departed athlete, supervision, guardians as the owner), then the Training
 * privacy `workouts` aspect — `hidden: true` and nothing else, the workouts
 * routes' own answer. A NON-OWNER's clips come only from sessions that viewer
 * could open (completed, not hidden, decided). Each address is a media-proxy
 * path, and the proxy checks the viewer again when the bytes are asked for.
 * Viewer-dependent: `private, no-store`.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!isUuid(profileId)) return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });
    const { user } = await getServerAuth(request);
    const admin = getSupabaseAdmin();
    const access = await resolveActivityAccess(admin, user?.id ?? null, profileId);
    if (!access.ok) return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });

    const isOwner = access.audience === 'owner';
    if (!isOwner && aspectHidden(await fetchTrainingPrivacy(admin, profileId), 'workouts', isOwner)) {
      return NextResponse.json({ clips: [], isOwner: false, hidden: true }, { headers: NO_STORE });
    }

    const read = await readLatestClips(admin, profileId, { visitor: !isOwner });
    if (!read.ok) return NextResponse.json({ error: 'Could not load clips' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ clips: read.clips, isOwner }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/clips] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
