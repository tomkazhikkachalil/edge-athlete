// ── The reader of an athlete's training posts (server) ───────────────────────
// Past workouts, Dec 17 2026. GET /api/vitals held this query inline with a
// limit of 20 and no way past it: the page called those 20 the total, and an
// athlete's 21st post silently pushed their first one off the profile. One
// reader now, for the tab's first page and for "Load more"
// (GET /api/profile/[profileId]/training/posts).
//
// Admin client; the ROUTE decides who may read (resolveActivityAccess and the
// whole-tab Training privacy switch). Here: which ROWS that reader receives.

import type { SupabaseClient } from '@supabase/supabase-js';
import { encodeCursor } from '@/lib/activities/read-server';
import { toProxyUrl } from '@/lib/media/proxy-url';

export const TRAINING_POSTS_PAGE = 20;

const SELECT = `
  id,
  caption,
  sport_key,
  post_category,
  stats_data,
  visibility,
  created_at,
  likes_count,
  comments_count,
  saves_count,
  profile:profile_id (
    id,
    first_name,
    middle_name,
    last_name,
    full_name,
    avatar_url,
    handle
  ),
  media:post_media (
    id,
    media_url,
    media_type,
    display_order,
    thumbnail_url,
    blur_hash
  ),
  likes:post_likes (
    profile_id
  )
`;

export interface TrainingPostsCursor {
  /** The last shown post's created_at (the cursor's shape is the activity readers': an instant and an id). */
  startedAt: string;
  id: string;
}

interface PostRow {
  id: string;
  created_at: string;
  media?: Array<{ media_url: string }> | null;
}

/**
 * One page of the posts filed under Training (post_category = 'training',
 * migration 077), newest first. `next` is null on the last page; `total` is
 * every post this reader may see, or null when the count failed.
 */
export async function listTrainingPosts(
  admin: SupabaseClient,
  profileId: string,
  opts: { isOwner: boolean; viewerId: string | null; cursor: TrainingPostsCursor | null }
): Promise<{ ok: true; posts: PostRow[]; next: string | null; total: number | null } | { ok: false; error: unknown }> {
  let pageQ = admin
    .from('posts')
    .select(SELECT)
    .eq('profile_id', profileId)
    .eq('post_category', 'training')
    // Published only, owner included (269): the owner's hidden results are
    // listed by results/hidden-list.ts, never here; a draft or a moderated
    // post has no place in Training Activity.
    .eq('status', 'published')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(TRAINING_POSTS_PAGE + 1);
  let countQ = admin.from('posts').select('id', { count: 'exact', head: true }).eq('profile_id', profileId).eq('post_category', 'training').eq('status', 'published');
  // Non-owners (even permitted viewers of a public profile) must NOT see
  // the athlete's PRIVATE training posts — filter to public for them.
  if (!opts.isOwner) {
    pageQ = pageQ.eq('visibility', 'public');
    countQ = countQ.eq('visibility', 'public');
  }
  // The viewer's OWN like only (Oct 4 2026): the card tests
  // `likes.some(l => l.profile_id === viewer)`, and a full like list is
  // capped at 1000 rows by PostgREST — the heart went empty on a popular post.
  if (opts.viewerId) pageQ = pageQ.eq('likes.profile_id', opts.viewerId);
  if (opts.cursor) pageQ = pageQ.or(`created_at.lt."${opts.cursor.startedAt}",and(created_at.eq."${opts.cursor.startedAt}",id.lt.${opts.cursor.id})`); // hardening-ok: decodeCursor admits a strict ISO timestamp + a uuid only

  const [page, count] = await Promise.all([pageQ, countQ]);
  if (page.error) return { ok: false, error: page.error };
  const rows = (page.data ?? []) as unknown as PostRow[];
  const shown = rows.slice(0, TRAINING_POSTS_PAGE);
  const last = shown[shown.length - 1];
  return {
    ok: true,
    // Training posts are ordinary posts — their media is post media, proxied
    // under each post's id (governed by the post rule).
    posts: shown.map(post => ({
      ...post,
      media: (post.media ?? []).map(m => ({ ...m, media_url: toProxyUrl(m.media_url, { type: 'post', id: post.id }) ?? m.media_url })),
    })),
    next: rows.length > TRAINING_POSTS_PAGE && last ? encodeCursor({ started_at: last.created_at, id: last.id }) : null,
    total: count.error ? null : count.count ?? null,
  };
}
