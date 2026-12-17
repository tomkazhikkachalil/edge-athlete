import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { decodeCursor, resolveActivityAccess } from '@/lib/activities/read-server';
import { fetchTrainingPrivacy } from '@/lib/training-privacy-server';
import { listTrainingPosts } from '@/lib/training/posts-server';

/**
 * GET /api/profile/[profileId]/training/posts — the athlete's training posts,
 * twenty a page, newest first (past workouts, Dec 17 2026).
 *
 *   ?cursor=<opaque>   the next page
 *   → { posts, next, total }
 *
 * The tab's first page still arrives with GET /api/vitals (the same reader);
 * this is "Load more". The gate is that route's own: resolveActivityAccess,
 * then the whole-tab Training privacy switch (`hidden: true` and no post).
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

    const rawCursor = new URL(request.url).searchParams.get('cursor');
    const cursor = decodeCursor(rawCursor);
    if (rawCursor && !cursor) return NextResponse.json({ error: 'Invalid cursor' }, { status: 400, headers: NO_STORE });

    if (!isOwner && (await fetchTrainingPrivacy(admin, profileId)).hidden) {
      return NextResponse.json({ posts: [], next: null, total: null, hidden: true }, { headers: NO_STORE });
    }

    const read = await listTrainingPosts(admin, profileId, { isOwner, viewerId: user?.id ?? null, cursor });
    if (!read.ok) {
      reportRouteError('[training/posts] read failed:', read.error);
      return NextResponse.json({ error: 'Could not load training posts' }, { status: 500, headers: NO_STORE });
    }
    return NextResponse.json({ posts: read.posts, next: read.next, total: read.total }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/posts] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
