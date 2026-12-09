import { HIDDEN_NOTICE } from '@/lib/results/kinds';
import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { isRoundLive } from '@/lib/golf/round-status';
import { hiddenGameTitle, hidesLocation } from '@/lib/family/live';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { toProxyUrl } from '@/lib/media/proxy-url';
import { deleteOrHideRound } from '@/lib/golf/round-delete-server';
import { deleteRoundResult } from '@/lib/results/delete-server';
import { finishRound } from '@/lib/golf/round-finish';
import { groupPostActionUrl, notifyRoundFinal } from '@/lib/golf/group-notifications';
import { reportRouteError } from '@/lib/observability/report';

/**
 * GET /api/group-posts/[id]
 * Fetch a specific group post with all details
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Verify authentication
  const { supabase, user, error: authError } = await getServerAuth(request);
  if (authError || !user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid group post ID' }, { status: 400 });
    }

    // Fetch group post with all related data - RLS handles access control
    // Live limits: a managed athlete's live game is participants-only with a
    // stamp, and their guardians may have opened it to managers or fans. For
    // such a viewer the row is read by the server (RLS would say no).
    const family = await (await import('@/lib/family/safety-server')).familyRoundView(getSupabaseAdmin(), { roundId: id, viewerId: user.id, live: true });
    const reader = family.stamped && family.watchAllowed ? getSupabaseAdmin() : supabase;
    const { data: groupPost, error: fetchError } = await reader
      .from('group_posts')
      .select(`
        *,
        creator:creator_id (
          id,
          full_name,
          first_name,
          middle_name,
          last_name,
          avatar_url,
          sport,
          school
        ),
        participants:group_post_participants (
          id,
          profile_id,
          status,
          role,
          attested_at,
          data_contributed,
          last_contribution,
          profile:profile_id (
            id,
            full_name,
            first_name,
            middle_name,
            last_name,
            avatar_url,
            sport,
            school
          )
        ),
        media:group_post_media (
          id,
          media_url,
          media_type,
          caption,
          position,
          uploaded_by,
          created_at,
          segment_number,
          segment_kind,
          thumbnail_url,
          duration_seconds
        )
      `)
      .eq('id', id)
      .single();

    if (fetchError) {
      if (fetchError.code === 'PGRST116') {
        return NextResponse.json({ error: 'Group post not found' }, { status: 404 });
      }
      reportRouteError('Error fetching group post:', fetchError);
      return NextResponse.json({ error: 'Failed to fetch group post' }, { status: 500 });
    }

    // Proxy round media bytes (governed by the group rule; id = group post id).
    const gp = groupPost as { media?: Array<{ media_url: string; thumbnail_url: string | null }> };
    if (Array.isArray(gp.media)) {
      gp.media = gp.media.map(m => ({
        ...m,
        media_url: toProxyUrl(m.media_url, { type: 'group', id }) ?? m.media_url,
        thumbnail_url: toProxyUrl(m.thumbnail_url, { type: 'group', id }),
      }));
    }
    // Family console (329): the course of a managed athlete's round, kept
    // from someone who is not playing in it (the stamp rides the row).
    {
      const row = groupPost as { creator_id?: string; status?: string | null; date?: string | null; family_live_location?: string | null; title?: string | null; location?: string | null; participants?: Array<{ profile_id: string }> };
      const inRound = row.creator_id === user.id || (row.participants ?? []).some(p => p.profile_id === user.id);
      if (!inRound && hidesLocation(row.family_live_location, isRoundLive(row))) {
        row.title = hiddenGameTitle();
        row.location = null;
      }
    }
    return NextResponse.json({ group_post: groupPost });
  } catch (error) {
    reportRouteError('Unexpected error in GET /api/group-posts/[id]:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * PATCH /api/group-posts/[id]
 * Update a group post (only creator can update)
 * Body: Partial group post fields (title, description, date, location, visibility, status)
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Verify authentication
  const { supabase, user, error: authError, limited } = await getServerAuth(request, { limit: 'group-post-edit' });
  if (authError || !user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (limited) return limited;

  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid group post ID' }, { status: 400 });
    }
    const body = await request.json();

    // Extract allowed fields
    const { title, description, date, location, visibility, status } = body;

    // Validate status up front — otherwise the DB CHECK constraint rejects it
    // as an opaque 500 instead of a clear 400.
    const validStatuses = ['pending', 'active', 'completed', 'cancelled'];
    if (status !== undefined && !validStatuses.includes(status)) {
      return NextResponse.json(
        { error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` },
        { status: 400 }
      );
    }

    // Build update object
    const updates: Record<string, unknown> = {};
    if (title !== undefined) updates.title = title;
    if (description !== undefined) updates.description = description;
    if (date !== undefined) updates.date = date;
    if (location !== undefined) updates.location = location;
    if (visibility !== undefined) updates.visibility = visibility;
    if (status !== undefined) updates.status = status;

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
    }

    // Update group post - RLS will ensure only creator can update
    const { data: updatedGroupPost, error: updateError } = await supabase
      .from('group_posts')
      .update(updates)
      .eq('id', id)
      .select(`
        *,
        creator:creator_id (
          id,
          full_name,
          first_name,
          middle_name,
          last_name,
          avatar_url,
          sport,
          school
        ),
        participants:group_post_participants (
          id,
          profile_id,
          status,
          role,
          attested_at,
          data_contributed,
          profile:profile_id (
            id,
            full_name,
            first_name,
            middle_name,
            last_name,
            avatar_url,
            sport,
            school
          )
        )
      `)
      .single();

    if (updateError) {
      reportRouteError('Error updating group post:', updateError);
      return NextResponse.json({ error: 'Failed to update group post' }, { status: 500 });
    }

    // FINISH: the one writer (round-finish.ts) mirrors every player's scores
    // into golf_rounds and the media onto the post. The status itself was
    // written above under RLS (creator-only); the writer's own guarded
    // update is then a no-op, and `statusWritten` tells it to write the
    // record all the same (until Nov 19 2026 it returned before mirroring).
    // The post stays a DRAFT (253): Post — from the review screen —
    // publishes it and stamps its timestamp.
    if (status === 'completed') {
      await finishRound(getSupabaseAdmin(), id, { statusWritten: true });
      // The round's last milestone (Nov 19 2026): its golfers hear once that it
      // is final, whether the last card filled or the creator finished it.
      const creatorId = (updatedGroupPost as { creator_id: string }).creator_id;
      await notifyRoundFinal(
        { supabase: getSupabaseAdmin(), groupPostId: id, title: (updatedGroupPost as { title?: string | null }).title || 'Shared round', actionUrl: await groupPostActionUrl(getSupabaseAdmin(), id, creatorId) },
        creatorId
      );
    }

    return NextResponse.json({
      group_post: updatedGroupPost,
      message: 'Group post updated successfully',
    });
  } catch (error) {
    reportRouteError('Unexpected error in PATCH /api/group-posts/[id]:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * DELETE /api/group-posts/[id]
 * Delete a round completely (creator only): group post + children (cascade),
 * the linked feed post (storage-safe), and the golf_rounds stat mirrors —
 * via the shared deleteRoundCascade. The previous version deleted through
 * the RLS client without checking the row count, so an RLS refusal reported
 * success while deleting nothing — and it left the feed post and mirrors
 * behind. It also had no callers; the live-round Delete button is the first.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Verify authentication
  const { user, error: authError, limited } = await getServerAuth(request, { limit: 'group-post-edit' });
  if (authError || !user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (limited) return limited;

  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid group post ID' }, { status: 400 });
    }
    // A REAL delete, asked for by name (Oct 2 2026): an unfinished casual
    // round is discarded whatever has been scored (nothing is recorded until
    // it completes — the only way out used to be End Round, which records
    // it); a finished one follows the delete rule (results/delete-rule.ts).
    if (new URL(request.url).searchParams.get('mode') === 'delete') {
      const out = await deleteRoundResult(getSupabaseAdmin(), id, user.id);
      switch (out.status) {
        case 'deleted':
          return NextResponse.json({ deleted: true, message: 'Round deleted' });
        case 'refused':
          return NextResponse.json({ error: out.message }, { status: 409 }); // hardening-ok: crafted strings, see results/delete-rule.ts
        case 'not_found':
          return NextResponse.json({ error: 'Round not found' }, { status: 404 });
        case 'forbidden':
          return NextResponse.json({ error: 'Only someone who played this round can delete it' }, { status: 403 });
        case 'error':
          return NextResponse.json({ error: out.message }, { status: 500 }); // hardening-ok: crafted strings, see results/delete-server.ts
      }
    }

    // Results-kept (241): a round with any score is HIDDEN, never deleted; an unplayed one deletes.
    const result = await deleteOrHideRound(getSupabaseAdmin(), id, user.id);

    switch (result.status) {
      case 'deleted':
        return NextResponse.json({ message: 'Round deleted successfully' });
      case 'hidden':
        return NextResponse.json({ hidden: true, message: HIDDEN_NOTICE });
      case 'not_found':
        return NextResponse.json({ error: 'Round not found' }, { status: 404 });
      case 'forbidden':
        return NextResponse.json(
          { error: 'Only the round creator can delete it' },
          { status: 403 }
        );
      case 'error':
        return NextResponse.json({ error: result.message }, { status: 500 }); // hardening-ok: crafted strings, see round-delete-server.ts
    }
  } catch (error) {
    reportRouteError('Unexpected error in DELETE /api/group-posts/[id]:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
