import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { canReadPost } from '@/lib/posts/read-gate';
import { filterBlockedBidirectional } from '@/lib/blocks';
import { FEATURE_FLAGS } from '@/lib/features';
import { LIKERS_PAGE, likersPage, parseLikersCursor } from '@/lib/likes/likers';
import { reportRouteError } from '@/lib/observability/report';

// Viewer-dependent (who may read the post, who the viewer has blocked): never a shared cache's.
const NO_STORE = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/posts/[id]/likes — who liked a post (Tom, Dec 18 2026): a tap on
 * the like count opens the list.
 *
 * Whoever may READ the post may read its list (`canReadPost`, the single
 * read's own rule: 404 for anyone else, never a 403). People with a block
 * between them and the viewer, either way, are left out. Newest first, in
 * pages by keyset (`?before=<created_at>`).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: postId } = await params;
    if (!isUuid(postId)) return NextResponse.json({ error: 'Invalid post ID' }, { status: 400 });
    const before = parseLikersCursor(new URL(request.url).searchParams.get('before'));

    const admin = getSupabaseAdmin();
    // Optional auth: a public post on a public account is read signed out too.
    const [{ user }, { data: post }] = await Promise.all([
      getServerAuth(request),
      admin.from('posts').select('id, profile_id, visibility, status, profile:profile_id ( visibility )').eq('id', postId).maybeSingle(),
    ]);
    if (!post) return NextResponse.json({ error: 'Post not found' }, { status: 404, headers: NO_STORE });
    const viewerId = user?.id ?? null;
    const ownerId = post.profile_id as string;
    const isOwner = viewerId === ownerId;
    const author = (Array.isArray(post.profile) ? post.profile[0] : post.profile) as { visibility?: string | null } | null;
    let hasAccess = false;
    let isFan = false;
    if (viewerId && !isOwner) {
      const [access, follow] = await Promise.all([
        FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES
          ? admin.from('profile_access').select('role').eq('user_id', viewerId).eq('profile_id', ownerId).maybeSingle()
          : Promise.resolve({ data: null }),
        admin.from('follows').select('status').eq('follower_id', viewerId).eq('following_id', ownerId).maybeSingle(),
      ]);
      hasAccess = !!access.data;
      isFan = follow.data?.status === 'accepted';
    }
    const allowed = canReadPost({
      isOwner,
      hasAccess,
      isFan,
      postVisibility: (post.visibility as string | null) ?? null,
      profileVisibility: author?.visibility ?? null,
      status: (post as { status?: string | null }).status ?? null,
    });
    if (!allowed) return NextResponse.json({ error: 'Post not found' }, { status: 404, headers: NO_STORE });

    // One row over the page: its presence is "there are more".
    let q = admin
      .from('post_likes')
      .select('profile_id, created_at, profile:profile_id ( id, first_name, last_name, full_name, avatar_url, handle )')
      .eq('post_id', postId)
      .order('created_at', { ascending: false })
      .limit(LIKERS_PAGE + 1);
    if (before) q = q.lt('created_at', before);
    const { data: rows, error } = await q;
    if (error) {
      reportRouteError('[post-likes] read failed:', error);
      return NextResponse.json({ error: 'Could not load likes' }, { status: 500, headers: NO_STORE });
    }
    const page = likersPage((rows ?? []) as never[]);
    // A block between the viewer and a person, either way: that person is not listed.
    let people = page.people;
    if (viewerId && people.length > 0) {
      const { allowed: kept } = await filterBlockedBidirectional(admin, viewerId, people.map(p => p.id));
      const keep = new Set([...kept, viewerId]);
      people = people.filter(p => keep.has(p.id));
    }
    return NextResponse.json({ people, next: page.next }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[post-likes] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
