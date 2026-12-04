// Family console, Phase 3 (docs/specs/family-console.md): the ONE writer of
// a co-post's answer. pending_athlete_ok → published | rejected, by the
// athlete. The route authorises (mayAnswerCoPost); this does the move.

import type { SupabaseClient } from '@supabase/supabase-js';
import { COPOST_PENDING } from './copost';
import { isUuid } from '@/lib/uuid';
import { declareSport } from '@/lib/sports/declare-server';
import { fromStatLinePost } from '@/lib/performance/map';
import { upsertPerformances } from '@/lib/performance/write-server';
import { notifyUser, profileFirstName } from '@/lib/guardian-notify';
import type { SportKey } from '@/lib/sports/SportRegistry';

export type CoPostAnswer =
  | { ok: true; status: 'published' | 'rejected' }
  | { ok: false; status: 409 | 500; error: string };

export async function answerCoPost(
  admin: SupabaseClient,
  input: { postId: string; athleteId: string; accept: boolean }
): Promise<CoPostAnswer> {
  const { postId, athleteId, accept } = input;
  const next = accept ? 'published' : 'rejected';
  // Compare-and-set: two taps, or a cancel racing an OK, move one row once.
  // An OK'd post is dated now: it goes up when the athlete says so.
  const { data: moved, error } = await admin
    .from('posts')
    .update(accept ? { status: next, created_at: new Date().toISOString() } : { status: next })
    .eq('id', postId)
    .eq('profile_id', athleteId)
    .eq('status', COPOST_PENDING)
    .select('id, profile_id, sport_key, created_at, status, stats_data, created_by_user_id, tags')
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: 'Failed to update post' };
  if (!moved) return { ok: false, status: 409, error: 'This post is not waiting for your OK' };

  if (accept) {
    // Now it is seen: what a published post does at create happens here.
    // Each is best-effort, as it is at create.
    const tagged = (Array.isArray(moved.tags) ? (moved.tags as unknown[]) : [])
      .filter((id): id is string => typeof id === 'string' && isUuid(id));
    if (tagged.length > 0) {
      await admin.from('post_tags').upsert(
        tagged.map(id => ({ post_id: postId, tagged_profile_id: id, created_by_profile_id: athleteId, status: 'active' })),
        { onConflict: 'post_id,tagged_profile_id', ignoreDuplicates: true }
      );
    }
    if (moved.sport_key && moved.sport_key !== 'general') {
      await declareSport(admin, athleteId, moved.sport_key as SportKey);
    }
    const perf = fromStatLinePost(moved);
    if (perf) await upsertPerformances(admin, [perf]);
  }

  if (moved.created_by_user_id && moved.created_by_user_id !== athleteId) {
    const athleteName = await profileFirstName(admin, athleteId);
    await notifyUser(admin, moved.created_by_user_id, {
      type: 'copost_result',
      title: accept ? `${athleteName} said OK. Your post is up` : `${athleteName} said not this one`,
      actionUrl: accept ? `/feed?post=${postId}` : '/app/guardian',
      actorId: athleteId,
      metadata: { post_id: postId, result: accept ? 'ok' : 'declined' },
    });
  }
  return { ok: true, status: next };
}

/** Who wrote a post on someone else's profile, in family terms. A guardian
 *  (or, after the handover, a former guardian who kept a view-only seat)
 *  reads "with Jordan"; anyone else (an event host posting a result) keeps
 *  "Posted by". One query per page, and only when the page has such posts. */
export type FamilyRoles = Map<string, 'guardian' | 'viewer'>;
type AuthorRef = { id: string } | null | undefined;

export async function familyAuthorRoles(
  admin: SupabaseClient,
  posts: Array<{ profile_id?: unknown; created_by?: unknown }>
): Promise<FamilyRoles> {
  const roles: FamilyRoles = new Map();
  const authors = new Set<string>();
  const profiles = new Set<string>();
  for (const post of posts) {
    const author = post.created_by as AuthorRef;
    if (!author?.id || typeof post.profile_id !== 'string' || author.id === post.profile_id) continue;
    authors.add(author.id);
    profiles.add(post.profile_id);
  }
  if (authors.size === 0) return roles;
  const { data } = await admin
    .from('profile_access')
    .select('user_id, profile_id, role')
    .in('user_id', [...authors])
    .in('profile_id', [...profiles])
    .in('role', ['guardian', 'viewer']);
  for (const row of data ?? []) {
    roles.set(`${row.user_id}:${row.profile_id}`, row.role as 'guardian' | 'viewer');
  }
  return roles;
}

export function withFamilyRole<T extends { id: string }>(author: T | null | undefined, profileId: string, roles: FamilyRoles): (T & { family_role: 'guardian' | 'viewer' | null }) | null {
  if (!author) return null;
  return { ...author, family_role: roles.get(`${author.id}:${profileId}`) ?? null };
}
