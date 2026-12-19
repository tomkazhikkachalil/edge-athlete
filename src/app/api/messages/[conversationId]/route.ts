import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { toProxyUrl } from '@/lib/media/proxy-url';
import { reportRouteError } from '@/lib/observability/report';
import { FEATURE_FLAGS } from '@/lib/features';
import { sharedPostSummary } from '@/lib/messages/shared-post-summary';
import type { GolfRoundSummaryInput } from '@/lib/sports/stats-summary';

// ── GET /api/messages/[conversationId] ───────────────────────────────────────
// Returns conversation details + cursor-paginated messages (50/page, newest first).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { conversationId } = await params;
    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }
    const { searchParams } = new URL(request.url);
    const cursor = searchParams.get('cursor');
    // Honor ?limit= (clamped 1–50; default 50). ChatWindow's realtime handler
    // passes limit=1 to fetch just the newest message.
    const rawLimit = parseInt(searchParams.get('limit') || '50', 10);
    const limit = Number.isNaN(rawLimit) ? 50 : Math.min(Math.max(rawLimit, 1), 50);

    // ONE stage for the four reads nothing else waits on (chat speed, Dec 18
    // 2026 — they ran one after another): the viewer's own row (the guard),
    // the conversation, its active members, and the viewer's group holds
    // (333). Nothing is answered from the other three unless the guard
    // passes: the 404 below comes first.
    const serverNow = new Date().toISOString();
    const [{ data: myParticipant }, { data: conv, error: convError }, { data: participants }, { data: holds }] = await Promise.all([
      supabase
        .from('conversation_participants')
        .select('id, role, last_read_at, is_muted, joined_at, left_at')
        .eq('conversation_id', conversationId)
        .eq('profile_id', user.id)
        .is('left_at', null)
        .is('held_at', null)
        .maybeSingle(),
      supabase
        .from('conversations')
        .select('id, type, name, avatar_url, created_by, created_at, updated_at, cochat_for, paused_at, closed_at')
        .eq('id', conversationId)
        .maybeSingle(),
      supabase
        .from('conversation_participants')
        .select(`
          id,
          conversation_id,
          profile_id,
          role,
          last_read_at,
          is_muted,
          joined_at,
          left_at,
          held_at,
          seat_for,
          profile:profiles (
            id,
            first_name,
            last_name,
            full_name,
            avatar_url,
            handle
          )
        `)
        .eq('conversation_id', conversationId)
        .is('left_at', null),
      supabase.from('message_holds').select('message_id').eq('profile_id', user.id).gt('deliver_after', serverNow).limit(500),
    ]);

    // Guard: the viewer is an active, unheld participant.
    if (!myParticipant) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    if (convError || !conv) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }

    // Fetch messages (cursor-based, newest first)
    // Exclude gif_reactions from top-level list — they'll be nested under parent.
    // Replies (non-gif_reaction with parent_message_id) stay in the main list.
    // NOTE: `edited_at` comes from migration 019 (applied). It is included in
    // the SELECT so the "edited" indicator survives page reloads, not just
    // realtime payloads.
    //
    // GIF reactions (type='gif_reaction') are NOT filtered out — they flow
    // through the regular reply pipeline and render as standalone messages
    // aligned to their sender, with a QuotedReply preview of the parent.
    let msgQuery = supabase
      .from('messages')
      .select(`
        id,
        conversation_id,
        sender_id,
        type,
        content,
        media_url,
        media_type,
        shared_post_id,
        shared_profile_id,
        parent_message_id,
        deleted_at,
        created_at,
        updated_at,
        edited_at,
        sender:profiles!messages_sender_id_fkey (
          id,
          first_name,
          last_name,
          full_name,
          avatar_url,
          handle
        )
      `)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(limit + 1);
    // Quiet hours (328): a message waiting for THIS viewer is not here yet.
    // NOT behind the redesign's switch (Dec 8 2026): a hold that exists is
    // honoured by every build, as the read policy and the two lists do.
    const quietFilter = `quiet_for.is.null,quiet_for.neq.${user.id},deliver_after.lte.${serverNow}`;
    msgQuery = msgQuery.or(quietFilter);  // hardening-ok: session UUID + a server clock value
    // 333: a group message held for this viewer alone (message_holds, read in the first stage).
    const heldIds = (holds ?? []).map(h => h.message_id as string);
    {
      if (heldIds.length > 0) msgQuery = msgQuery.not('id', 'in', `(${heldIds.join(',')})`);  // hardening-ok: UUIDs read from our own table
    }

    if (cursor) {
      msgQuery = msgQuery.lt('created_at', cursor);
    }

    const { data: rawMessages, error: msgError } = await msgQuery;

    if (msgError) {
      reportRouteError('GET /api/messages/[id] messages error:', msgError);
      return NextResponse.json({ error: 'Failed to load messages' }, { status: 500 });
    }

    const hasMore = (rawMessages?.length || 0) > limit;
    const messages = hasMore ? rawMessages!.slice(0, limit) : (rawMessages || []);
    const nextCursor = hasMore && messages.length > 0
      ? messages[messages.length - 1].created_at
      : null;

    // The page is known: its reactions, its replies' parents and the unread
    // count depend on nothing but the page, so they START here and are
    // awaited where they are used (chat speed, Dec 18 2026 — each waited for
    // the one before it). A Supabase read answers with `{ error }`; it does
    // not reject, so a promise left running is never an unhandled rejection.
    const pageLiveIds = messages.filter(m => !m.deleted_at).map(m => m.id);
    const pageParentIds = [...new Set(messages.filter(m => m.parent_message_id && !m.deleted_at).map(m => m.parent_message_id as string))];
    const reactionsPending = pageLiveIds.length > 0
      ? supabase
          .from('message_reactions')
          .select('message_id, emoji, profile_id')
          .in('message_id', pageLiveIds)
          // Bounded (SCALE_AUDIT §1.3, Nov 2026): a page of messages carries at most
          // this many reactions back; PostgREST would otherwise cut at 1,000 silently.
          .limit(pageLiveIds.length * 24)
          .then(r => r)
      : Promise.resolve({ data: [] as Array<{ message_id: string; emoji: string; profile_id: string }> });
    const parentsPending = pageParentIds.length > 0
      ? supabase
          .from('messages')
          .select(`
            id, sender_id, type, content, media_url, deleted_at,
            shared_post_id, shared_profile_id,
            sender:profiles!messages_sender_id_fkey (
              first_name, last_name, full_name
            )
          `)
          .in('id', pageParentIds)
          .then(r => r)
      : null;
    let unreadQuery = supabase
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .neq('sender_id', user.id)
      .is('deleted_at', null);
    unreadQuery = unreadQuery.or(quietFilter);  // hardening-ok: session UUID + a server clock value
    if (heldIds.length > 0) unreadQuery = unreadQuery.not('id', 'in', `(${heldIds.join(',')})`);  // hardening-ok: UUIDs read from our own table
    if (myParticipant.last_read_at) {
      unreadQuery = unreadQuery.gt('created_at', myParticipant.last_read_at);
    }
    const unreadPending = unreadQuery.then(r => r);
    // The notices (349) that fall inside this page: from the page's oldest
    // message (everything, on the last page) up to the cursor (now, on the
    // first page). An ordinary group only.
    const { hasNotices, readConversationEvents } = await import('@/lib/messages/events-server');
    // `events_since` (an open chat that just heard of a notice on the live
    // channel): the notices from that moment on, whatever the page holds.
    const rawSince = searchParams.get('events_since');
    const eventsSince = rawSince && !Number.isNaN(Date.parse(rawSince)) ? new Date(rawSince).toISOString() : null;
    const eventsPending = hasNotices(conv)
      ? readConversationEvents(supabase, conversationId, eventsSince ? { after: eventsSince } : { after: hasMore ? nextCursor : null, before: cursor })
      : Promise.resolve([]);

    // Shared content for the page's non-deleted messages — the shared posts,
    // the shared profiles, then the post owners' visibility and the viewer's
    // follows among them: FOUR batched reads at most (scale round 2
    // leftovers, Nov 7 2026). It was one read per shared message plus one
    // pair per owner — a page of 30 shares was 30–90 trips.
    const live = messages.filter(m => !m.deleted_at);
    const sharedPostIds = [...new Set(live.filter(m => m.type === 'shared_post' && m.shared_post_id).map(m => m.shared_post_id as string))];
    const sharedProfileIds = [...new Set(live.filter(m => m.type === 'shared_profile' && m.shared_profile_id).map(m => m.shared_profile_id as string))];
    type SharedMedia = { media_url: string; media_type: string; thumbnail_url?: string | null };
    type SharedPostRow = { id: string; caption: string | null; visibility: string | null; created_at: string; sport_key?: string | null; stats_data?: Record<string, unknown> | null; golf_round?: GolfRoundSummaryInput | GolfRoundSummaryInput[] | null; profile: { id?: string } | { id?: string }[] | null; media: SharedMedia[] | null };
    type SharedProfileRow = { id: string };
    const [sharedPostsResult, sharedProfilesResult] = await Promise.all([
      sharedPostIds.length > 0
        ? supabase
            .from('posts')
            .select(`
              id, caption, visibility, created_at, sport_key, stats_data,
              golf_round:round_id (
                course, gross_score, par, holes, gir_percentage, fir_percentage, total_putts
              ),
              profile:profiles!posts_profile_id_fkey (
                id, first_name, last_name, full_name, avatar_url, handle
              ),
              media:post_media (
                media_url, media_type, thumbnail_url
              )
            `)
            .in('id', sharedPostIds)
        : Promise.resolve({ data: [] as SharedPostRow[] }),
      sharedProfileIds.length > 0
        ? supabase.from('profiles').select('id, first_name, last_name, full_name, avatar_url, handle, bio, sport').in('id', sharedProfileIds)
        : Promise.resolve({ data: [] as SharedProfileRow[] }),
    ]);
    const sharedPosts = new Map(((sharedPostsResult.data ?? []) as SharedPostRow[]).map(post => [post.id, post]));
    const sharedProfiles = new Map(((sharedProfilesResult.data ?? []) as SharedProfileRow[]).map(profile => [profile.id, profile]));

    // Privacy filter for shared posts: this route runs on the admin client
    // (bypasses posts RLS), so post visibility must be enforced here. A shared
    // post is viewable when the owner's profile is visible to the viewer AND
    // (the post is public OR the viewer follows the owner).
    const ownerOf = (post: SharedPostRow): string | null => {
      const owner = Array.isArray(post.profile) ? post.profile[0] : post.profile;
      return owner?.id ?? null;
    };
    const ownerPublic = new Map<string, boolean>();
    const followed = new Set<string>();
    const knownOwners = new Set<string>();
    /** The owners' visibility and the viewer's follows among them — one pair of
     *  batched reads for the owners not loaded yet (the page's shares first,
     *  the reply previews' shares after). */
    const loadOwnerAccess = async (ids: readonly (string | null)[]) => {
      const missing = [...new Set(ids.filter((id): id is string => !!id && id !== user.id && !knownOwners.has(id)))];
      if (missing.length === 0) return;
      const [ownersResult, followsResult] = await Promise.all([
        supabase.from('profiles').select('id, visibility').in('id', missing),
        supabase.from('follows').select('following_id').eq('follower_id', user.id).eq('status', 'accepted').in('following_id', missing),
      ]);
      for (const o of (ownersResult.data ?? []) as Array<{ id: string; visibility: string | null }>) ownerPublic.set(o.id, o.visibility !== 'private');
      for (const f of (followsResult.data ?? []) as Array<{ following_id: string }>) followed.add(f.following_id);
      for (const id of missing) knownOwners.add(id);
    };
    await loadOwnerAccess([...sharedPosts.values()].map(ownerOf));
    const viewableSharedPost = (post: SharedPostRow | undefined): SharedPostRow | null => {
      if (!post) return null;
      const ownerId = ownerOf(post);
      if (!ownerId) return null;
      if (ownerId === user.id) return post;
      const isFollower = followed.has(ownerId);
      const profileOk = (ownerPublic.get(ownerId) ?? true) || isFollower;
      const postOk = post.visibility !== 'private' || isFollower;
      return profileOk && postOk ? post : null;
    };

    // What a shared post's card says about its stats (Dec 19 2026): two lines
    // of words made in the map below. A golf post's round rides the posts read
    // above (no extra trip); `stats_data` and the round never leave the server.

    // Enrich shared content for non-deleted messages — no reads in here.
    const enrichedMessages = messages.map((msg) => {
      if (msg.deleted_at) {
        // Soft-deleted: the UI shows "Message deleted" — never ship the
        // original content/media back to clients.
        return { ...msg, content: null, media_url: null, media_type: null, shared_post_id: null, shared_profile_id: null };
      }

      // The message's own media (image/video) is proxied and re-authorized
      // per participant. A gif_reaction is an external Giphy URL, which
      // toProxyUrl leaves untouched (not a protected bucket).
      const mediaUrl = toProxyUrl(msg.media_url, { type: 'message', id: msg.id }, { visibility: 'private' });

      if (msg.type === 'shared_post' && msg.shared_post_id) {
        const viewable = viewableSharedPost(sharedPosts.get(msg.shared_post_id));
        // The shared original's media is post media — proxied under the
        // original post's id (its own visibility governs it).
        const { stats_data: sharedStats, golf_round: sharedRound, ...sharedRest } = viewable ?? ({} as SharedPostRow);
        const shared_post = viewable
          ? {
              ...sharedRest,
              summary: sharedPostSummary({ statsData: sharedStats, golfRound: (Array.isArray(sharedRound) ? sharedRound[0] : sharedRound) ?? null }),
              media: (viewable.media || []).map((m: SharedMedia) => ({
                ...m,
                media_url: toProxyUrl(m.media_url, { type: 'post', id: viewable.id }),
                thumbnail_url: toProxyUrl(m.thumbnail_url ?? null, { type: 'post', id: viewable.id }),
              })),
            }
          : null;
        return { ...msg, media_url: mediaUrl, shared_post };
      }

      if (msg.type === 'shared_profile' && msg.shared_profile_id) {
        return { ...msg, media_url: mediaUrl, shared_profile: sharedProfiles.get(msg.shared_profile_id) ?? null };
      }

      return { ...msg, media_url: mediaUrl };
    });

    // Enrich with emoji reactions (the chip-style reactions on each message).
    // GIF reactions are now part of `enrichedMessages` itself — they are
    // ordinary messages with parent_message_id, surfaced through the same
    // reply_to pipeline as text replies. The separate gif_reactions array is
    // no longer needed.
    // Reactor profiles are fetched separately below to avoid coupling this
    // query to a specific FK constraint name in the schema cache.
    // (The read itself started when the page was known.)
    const emojiReactionsResult = await reactionsPending;

    // Aggregate emoji reactions per message, tracking reactor profiles per emoji.
    type ReactorProfile = {
      id: string;
      first_name: string | null;
      last_name: string | null;
      full_name: string | null;
      avatar_url: string | null;
      handle: string | null;
    };
    type ReactionEntry = { count: number; reacted: boolean; reactors: ReactorProfile[] };
    const reactionsByMessage = new Map<string, Map<string, ReactionEntry>>();
    const reactionOrder = new Map<string, string[]>();

    // Resolve reactor profiles via a separate fetch keyed by profile id so
    // we don't depend on a specific FK constraint name in PostgREST's schema
    // cache. Profile data is then merged into the aggregation below. Best
    // effort — if this fetch fails the reactions still render, just without
    // names/avatars in the "who reacted" popover.
    const reactorProfilesById = new Map<string, ReactorProfile>();
    const reactorIds = Array.from(new Set(
      (emojiReactionsResult.data || []).map(r => r.profile_id).filter(Boolean)
    ));
    if (reactorIds.length > 0) {
      const { data: reactorProfiles } = await supabase
        .from('profiles')
        .select('id, first_name, last_name, full_name, avatar_url, handle')
        .in('id', reactorIds);
      for (const p of reactorProfiles || []) {
        reactorProfilesById.set(p.id, p as ReactorProfile);
      }
    }

    for (const r of emojiReactionsResult.data || []) {
      if (!reactionsByMessage.has(r.message_id)) {
        reactionsByMessage.set(r.message_id, new Map());
        reactionOrder.set(r.message_id, []);
      }
      const msgReactions = reactionsByMessage.get(r.message_id)!;
      if (!msgReactions.has(r.emoji)) {
        msgReactions.set(r.emoji, { count: 0, reacted: false, reactors: [] });
        reactionOrder.get(r.message_id)!.push(r.emoji);
      }
      const entry = msgReactions.get(r.emoji)!;
      entry.count++;
      if (r.profile_id === user.id) entry.reacted = true;

      const reactor = reactorProfilesById.get(r.profile_id);
      if (reactor) {
        entry.reactors.push(reactor);
      }
    }

    // Fetch parent messages for replies. Now that GIF reactions are part of
    // enrichedMessages they are included here automatically — both text
    // replies and GIF reactions get their reply_to populated below.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parentMessagesMap = new Map<string, { id: string; sender_id: string; type: string; content: string | null; media_url: string | null; deleted_at: string | null; sender_name: string; shared_post?: any; shared_profile?: any }>();

    if (parentsPending) {
      const { data: parentMsgs } = await parentsPending;

      for (const pm of parentMsgs || []) {
        const rawSender = pm.sender as unknown;
        const s = (Array.isArray(rawSender) ? rawSender[0] : rawSender) as { first_name: string | null; last_name: string | null; full_name: string | null } | null;
        const senderName = s?.full_name
          || [s?.first_name, s?.last_name].filter(Boolean).join(' ')
          || 'Unknown';
        parentMessagesMap.set(pm.id, {
          id: pm.id,
          sender_id: pm.sender_id,
          type: pm.type,
          // Soft-deleted parents render as "Message deleted" — never ship
          // the original content/media in the reply preview.
          content: pm.deleted_at ? null : pm.content,
          media_url: pm.deleted_at ? null : pm.media_url,
          deleted_at: pm.deleted_at,
          sender_name: senderName,
        });
      }

      // Enrich immediate parent messages that are shared_post or shared_profile types
      const postParents = (parentMsgs || []).filter(pm => pm.type === 'shared_post' && pm.shared_post_id && !pm.deleted_at);
      const profileParents = (parentMsgs || []).filter(pm => pm.type === 'shared_profile' && pm.shared_profile_id && !pm.deleted_at);

      const [parentPostsResult, parentProfilesResult] = await Promise.all([
        postParents.length > 0
          ? supabase
              .from('posts')
              .select(`
                id, caption, visibility, created_at,
                profile:profiles!posts_profile_id_fkey (
                  id, first_name, last_name, full_name, avatar_url, handle
                ),
                media:post_media (
                  media_url, media_type, thumbnail_url
                )
              `)
              .in('id', postParents.map(pm => pm.shared_post_id))
          : Promise.resolve({ data: [] }),
        profileParents.length > 0
          ? supabase
              .from('profiles')
              .select('id, first_name, last_name, full_name, avatar_url, handle, bio, sport')
              .in('id', profileParents.map(pm => pm.shared_profile_id))
          : Promise.resolve({ data: [] }),
      ]);

      // Build lookup maps
      const parentPostsById = new Map((parentPostsResult.data || []).map(p => [p.id, p]));
      const parentProfilesById = new Map((parentProfilesResult.data || []).map(p => [p.id, p]));

      // Attach to parentMessagesMap entries (privacy-filtered, same as
      // top-level shared posts; their owners join the batched lookup first).
      await loadOwnerAccess(((parentPostsResult.data || []) as SharedPostRow[]).map(ownerOf));
      for (const pm of postParents) {
        const entry = parentMessagesMap.get(pm.id);
        if (entry) entry.shared_post = viewableSharedPost(parentPostsById.get(pm.shared_post_id) as SharedPostRow | undefined);
      }
      for (const pm of profileParents) {
        const entry = parentMessagesMap.get(pm.id);
        if (entry) entry.shared_profile = parentProfilesById.get(pm.shared_profile_id) ?? null;
      }
    }

    // Helper: strip internal parent_message_id from map entries for client output
    const toReplyPreview = (entry: typeof parentMessagesMap extends Map<string, infer V> ? V : never) => ({
      id: entry.id,
      sender_id: entry.sender_id,
      sender_name: entry.sender_name,
      type: entry.type,
      content: entry.content,
      media_url: entry.media_url,
      deleted_at: entry.deleted_at,
      ...(entry.shared_post ? { shared_post: entry.shared_post } : {}),
      ...(entry.shared_profile ? { shared_profile: entry.shared_profile } : {}),
    });

    // Attach reactions and reply_to to each message. GIF reactions are now
    // standalone messages in this list, so the legacy `gif_reactions` array
    // is intentionally omitted from the response payload.
    const messagesWithReactions = enrichedMessages.map(msg => {
      const msgReactions = reactionsByMessage.get(msg.id);
      const order = reactionOrder.get(msg.id);
      const reactions = msgReactions && order
        ? order.map(emoji => ({ emoji, ...msgReactions.get(emoji)! }))
        : [];

      const parentEntry = msg.parent_message_id
        ? parentMessagesMap.get(msg.parent_message_id) ?? null
        : null;
      const reply_to = parentEntry ? toReplyPreview(parentEntry) : null;

      return {
        ...msg,
        reactions,
        reply_to,
      };
    });

    // Compute unread count. GIF reactions count as replies (same treatment
    // as text replies) — they're real messages in the chat stream.
    // (Started when the page was known.)
    const { count: unreadCount } = await unreadPending;

    // Club-verified adults (328): in a co-chat, the adult who is staff at a
    // club whose roster the athlete is on carries the mark ("Coach").
    let participantsOut: Array<Record<string, unknown>> = participants || [];
    // The Coach mark is a surface of the redesign; the holds above are not.
    if (FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 && conv.cochat_for) {
      const { clubVerifiedAmong } = await import('@/lib/family/safety-server');
      const adults = participantsOut.filter(p => !p.seat_for && p.profile_id !== conv.cochat_for).map(p => p.profile_id as string);
      const verified = await clubVerifiedAmong(supabase, conv.cochat_for as string, adults);
      if (verified.size > 0) participantsOut = participantsOut.map(p => (verified.has(p.profile_id as string) ? { ...p, club_verified: true } : p));
    }

    const myParticipantFull = {
      ...myParticipant,
      conversation_id: conversationId,
      profile_id: user.id,
      profile: { id: user.id, first_name: null, last_name: null, full_name: null, avatar_url: null, handle: null },
    };

    return NextResponse.json({
      conversation: {
        ...conv,
        participants: participantsOut,
        last_message: messages[0] || null,
        unread_count: unreadCount || 0,
        my_participant: myParticipantFull,
      },
      messages: messagesWithReactions,
      events: await eventsPending,
      has_more: hasMore,
      next_cursor: nextCursor,
    });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('GET /api/messages/[id] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// ── PATCH /api/messages/[conversationId] ─────────────────────────────────────
// Update group settings (name, avatar_url) — admin only.
// Update mute state — any participant.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);
    const { conversationId } = await params;
    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }
    const body = await request.json();
    const { name, avatar_url, is_muted } = body;

    // Verify active participant
    const { data: myParticipant } = await supabase
      .from('conversation_participants')
      .select('id, role')
      .eq('conversation_id', conversationId)
      .eq('profile_id', user.id)
      .is('left_at', null)
      .is('held_at', null)
      .maybeSingle();

    if (!myParticipant) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }

    // Handle mute toggle (any participant)
    if (typeof is_muted === 'boolean') {
      const { error } = await supabase
        .from('conversation_participants')
        .update({ is_muted })
        .eq('id', myParticipant.id);

      if (error) {
        return NextResponse.json({ error: 'Failed to update mute setting' }, { status: 500 });
      }
    }

    // Handle group settings (admin only)
    if (name !== undefined || avatar_url !== undefined) {
      if (myParticipant.role !== 'admin') {
        return NextResponse.json({ error: 'Only admins can update group settings' }, { status: 403 });
      }
      // Co-chat (326): its name is the people in it; it is never renamed.
      const { data: kind } = await supabase.from('conversations').select('type, name, avatar_url, cochat_for').eq('id', conversationId).maybeSingle();
      if (kind?.cochat_for) {
        return NextResponse.json({ error: 'This chat cannot be renamed.' }, { status: 403 });
      }
      // The picture (Dec 18 2026): this door only REMOVES it. A picture is
      // set through POST …/avatar, which stores the file itself; a URL sent
      // here was written as it came (any address, drawn in every member's
      // list).
      if (avatar_url !== undefined && avatar_url !== null) {
        return NextResponse.json({ error: 'Set the picture with the upload, not a link.' }, { status: 400 });
      }
      if (name !== undefined && typeof name !== 'string') {
        return NextResponse.json({ error: 'A group name is text.' }, { status: 400 });
      }

      const updates: Record<string, string | null> = {};
      if (name !== undefined) updates.name = name;
      if (avatar_url === null) updates.avatar_url = null;

      const { error } = await supabase
        .from('conversations')
        .update(updates)
        .eq('id', conversationId);

      if (error) {
        return NextResponse.json({ error: 'Failed to update group settings' }, { status: 500 });
      }

      // The notices (349): a real rename, a picture taken away. Quiet, best-effort.
      const { hasNotices, recordConversationEvents } = await import('@/lib/messages/events-server');
      if (hasNotices(kind)) {
        const { renameDetail } = await import('@/lib/messages/notices');
        const renamed = name !== undefined ? renameDetail(kind?.name as string | null, name) : null;
        const removedPicture = avatar_url === null && !!kind?.avatar_url;
        await recordConversationEvents(supabase, conversationId, user.id, [
          ...(renamed ? [{ kind: 'renamed' as const, detail: renamed }] : []),
          ...(removedPicture ? [{ kind: 'picture_removed' as const }] : []),
        ]);
      }
      if (avatar_url === null && kind?.avatar_url) {
        const { removeGroupPictureFile } = await import('@/lib/messages/group-picture-server');
        await removeGroupPictureFile(supabase, kind.avatar_url as string);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('PATCH /api/messages/[id] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
