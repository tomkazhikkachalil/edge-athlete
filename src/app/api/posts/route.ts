import { HIDDEN_NOTICE, isResultPost, type PostResultFacts } from '@/lib/results/kinds';
import { isBlurHash } from '@/lib/media/blur';
import { setResultHidden } from '@/lib/results/hide-server';
import { deleteResultPost, deleteRoundResult } from '@/lib/results/delete-server';
import { resolveResultOrigin } from '@/lib/results/origin-server';
import { OFFICIAL_RESULT_REFUSAL } from '@/lib/results/official';
import { naturalKey } from '@/lib/performance/types';
import { NextRequest, NextResponse } from 'next/server';
import { applyRoundCounts, SPORT_EVENT_ROUND_LABEL_SELECT, sportEventIdsOf, sportEventLabelsByRound } from '@/lib/sport-events/feed';
import { applyMatchResults } from '@/lib/sport-events/feed-server';
import { UUID_RE, isUuid } from '@/lib/uuid';
import { filterBlockedBidirectional } from '@/lib/blocks';
import { getEnabledSports } from '@/lib/sports/SportRegistry';
import { validateStatLine } from '@/lib/sports/stat-line-validate';
import { isActivityShareRequest } from '@/lib/activities/post-card';
import { buildActivityPostStats, buildActivitySportLine, linkActivityPost } from '@/lib/activities/share-server';
import { fromStatLinePost } from '@/lib/performance/map';
import { upsertPerformances } from '@/lib/performance/write-server';
import { requireAuth, getSupabaseAdmin, requireActiveWriter } from '@/lib/auth-server';
import { GROUP_SCORECARD_SELECT, transformGroupPostToScorecard } from '@/lib/golf/scorecard-transform';
import { scorecardForViewer } from '@/lib/family/live';
import { isRoundLive } from '@/lib/golf/round-status';
import { isActiveParticipant } from '@/lib/golf/round-status';
import { publishDraftPost } from '@/lib/posts/publish-server';
import { canPin, MAX_PINNED_POSTS } from '@/lib/posts/pinning';
import { deletePostCascade } from '@/lib/posts/delete-post-server';
import { deleteOrHideRound } from '@/lib/golf/round-delete-server';
import { resolveRepostTarget, canViewSharedPost, validateRepostBody } from '@/lib/reposts';
import { normalizePostIdentity } from '@/lib/posts/post-category';
import { createGolfRoundEntities } from '@/lib/golf/post-write';
import { fetchGolfRoundById, fetchGolfRoundsByIds } from '@/lib/golf/post-read';
import { ATTACH_COLUMN, parseAttachRef, type StatPlateData } from '@/lib/posts/attachment';
import { COPOST_PENDING, mayAnswerCoPost, waitsForAthlete } from '@/lib/family/copost';
import { FEATURE_FLAGS } from '@/lib/features';
import { familyAuthorRoles, withFamilyRole } from '@/lib/family/copost-server';
import { checkAttachment, platesFor } from '@/lib/posts/attachment-server';
import { locationOf, parsePostLocation } from '@/lib/posts/location';
import { enforceRateLimit } from '@/lib/rate-limit';
import { isOrgLensVisible, parseOrgParam } from '@/lib/affiliations/org-peers';
import { toProxyUrl } from '@/lib/media/proxy-url';
import { isMediaCodec, mediaJobsEnabled, needsTranscode, type MediaRowForPlan } from '@/lib/media/media-jobs';
import { enqueueForPostMedia, MEDIA_JOB_PLAN_COLUMNS } from '@/lib/media/enqueue-server';
import { isPublicPostMedia } from '@/lib/media/visibility';

/** The URL life a post's media gets: a public post's is stable, a private post's expires. */
const mediaVisibilityOf = (post: { visibility?: string | null; profiles?: { visibility?: string | null } | null }) =>
  isPublicPostMedia({ postVisibility: post.visibility, ownerVisibility: post.profiles?.visibility }) ? ('public' as const) : ('private' as const);
import { reportRouteError } from '@/lib/observability/report';
import { declareSport } from '@/lib/sports/declare-server';
import type { SportKey } from '@/lib/sports/SportRegistry';

// Interface for tagged profiles
interface TaggedProfile {
  id: string;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle: string | null;
}

// Reject non-UUID ids up front (garbage used to hit PostgREST as 22P02 → 500)
/** Select shape for a repost's quoted ORIGINAL — the wire subset
 *  QuotedPostEmbed renders, plus visibility/status/profile visibility for
 *  the per-viewer gate (stripped before shipping). */
const SHARED_POST_SELECT = `
  id,
  caption,
  visibility,
  status,
  created_at,
  profile_id,
  profile:profile_id (
    id, first_name, last_name, full_name, avatar_url, handle, visibility
  ),
  media:post_media ( media_url, media_type, thumbnail_url, blur_hash, codec, processing_at )
`;

/** feed_viewer_side (281): raw ids, every array present (COALESCE'd in SQL). */
type FeedViewerSide = { hidden?: string[]; following?: string[]; saved?: string[]; liked?: string[] };

/** Gate + shape a fetched original for a given viewer. Returns the wire
 *  QuotedPost or null ("post unavailable" to this viewer). Mirrors the
 *  messages route's filterViewableSharedPost semantics via canViewSharedPost. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function gateSharedPost(orig: any, currentUserId: string | null, followingIds: Set<string>) {
  if (!orig) return null;
  const owner = Array.isArray(orig.profile) ? orig.profile[0] : orig.profile;
  if (!owner?.id) return null;
  // Approval queue: unpublished originals stay hidden from everyone but
  // their author. UNCONDITIONAL — never flag-gate a publish filter (Wave 1
  // inversion: the flag hides surfaces, it must never unhide minors'
  // pending content). posts.status exists since migration 051.
  if (
    orig.status && orig.status !== 'published' &&
    orig.profile_id !== currentUserId
  ) {
    return null;
  }
  const visible = canViewSharedPost({
    postVisibility: orig.visibility,
    ownerVisibility: owner.visibility,
    isOwner: currentUserId === owner.id,
    isFollower: followingIds.has(owner.id),
  });
  if (!visible) return null;
  return {
    id: orig.id,
    caption: orig.caption,
    created_at: orig.created_at,
    profile: {
      id: owner.id,
      first_name: owner.first_name,
      last_name: owner.last_name,
      full_name: owner.full_name,
      avatar_url: owner.avatar_url,
      handle: owner.handle,
    },
    media: (orig.media || []).map((m: { media_url: string; media_type: string; thumbnail_url?: string | null; blur_hash?: string | null; codec?: string | null; processing_at?: string | null }) => ({
      media_url: toProxyUrl(m.media_url, { type: 'post', id: orig.id }),
      media_type: m.media_type,
      // The quoted video's poster (Oct 13 2026) — the embed is its poster, never a <video>.
      thumbnail_url: toProxyUrl(m.thumbnail_url ?? null, { type: 'post', id: orig.id }),
      blur_hash: m.blur_hash ?? null,
      codec: m.codec ?? null,
      processing: !!m.processing_at,
    })),
  };
}

export async function POST(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    // Require authentication
    const user = await requireActiveWriter(request, { limit: 'post-create' }); // 286
    const limited = await enforceRateLimit(request, 'post-create', { userId: user.id });
    if (limited) return limited;


    const body = await request.json();
    const {
      postType: rawPostType = 'general', // 'general' or a registry sport_key
      caption = '',
      hashtags = [],
      visibility = 'public',
      media = [],
      golfData = null,
      taggedProfiles: rawTaggedProfiles = [], // Array of profile IDs to tag in this post
      stats_data: incomingStatsData = null, // Optional structured metadata (e.g. vitals_entry)
      sharedPostId = null, // Repost: the post being shared (075)
      postCategory: rawPostCategory = null, // Cross-cutting category (077): 'training'
      onFeed: rawOnFeed = true, // The feed switch (269): false = profile only
    } = body;
    if (typeof rawOnFeed !== 'boolean') {
      return NextResponse.json({ error: 'onFeed must be a boolean' }, { status: 400 });
    }
    const onFeed: boolean = rawOnFeed;

    // Category normalization — also maps the pre-077 legacy shape
    // (postType 'training') onto {general + training}.
    const identity = normalizePostIdentity(rawPostType, rawPostCategory);
    if ('error' in identity) {
      return NextResponse.json({ error: identity.error }, { status: 400 });
    }
    const { postType } = identity;
    // An activity shared from Training is a TRAINING post (Oct 1 2026) — it
    // lists under Training → Training Activity like a shared workout. The
    // client need not say so.
    // ONLY a general post (269): an activity posted AS a sport result (a stat
    // line with a sport_key) is a SPORT post and belongs in Stats — the
    // category used to stamp it training and evict it (Convention 47).
    const postCategory =
      identity.postCategory ?? (isActivityShareRequest(incomingStatsData) && postType === 'general' ? ('training' as const) : null);

    // Content owner: the session user, or — guardian-profiles — a managed
    // athlete via targetProfileId. The shared gate (guardian-gate.ts) is
    // server-authoritative: guardian row re-checked, publishing to a
    // supervised profile requires APPROVED parental consent.
    const targetProfileId =
      typeof body.targetProfileId === 'string' ? body.targetProfileId : null;
    const { resolveActingProfile } = await import('@/lib/guardian-gate');
    const gate = await resolveActingProfile(
      user.id, targetProfileId, 'You do not have permission to post to this profile'
    );
    if (!gate.ok) {
      return NextResponse.json({ error: gate.error }, { status: gate.status });
    }
    const userId = gate.actorId;

    // Tagged people: UUID-validate, then blocks gate tagging (Aug 2026) —
    // anyone with a user_blocks row in either direction vs the author is
    // SILENTLY dropped (group-add semantics; never reveal the block). The
    // filtered list feeds BOTH posts.tags (the read store) and post_tags,
    // so the two can't drift.
    if (!Array.isArray(rawTaggedProfiles) ||
        rawTaggedProfiles.some((id: unknown) => !isUuid(typeof id === 'string' ? id : null))) {
      if (Array.isArray(rawTaggedProfiles) && rawTaggedProfiles.length > 0) {
        return NextResponse.json({ error: 'Invalid tagged profile ID' }, { status: 400 });
      }
    }
    const { allowed: allowedTagged } = Array.isArray(rawTaggedProfiles) && rawTaggedProfiles.length > 0
      ? await filterBlockedBidirectional(getSupabaseAdmin(), userId, rawTaggedProfiles as string[])
      : { allowed: [] as string[] };
    // Filter IN PLACE (original order kept; a self-tag passes through — the
    // helper drops the actor id by design, so re-admit it here).
    const allowedTaggedSet = new Set(allowedTagged);
    const taggedProfiles = (Array.isArray(rawTaggedProfiles) ? rawTaggedProfiles as string[] : [])
      .filter(id => id === userId || allowedTaggedSet.has(id));
    // Co-posting (324): a guardian's post for an athlete waits for the
    // athlete's OK when the guardian asked for that AND the athlete can sign
    // in to answer. Otherwise it publishes, as it always has. Only with the
    // redesign on: without it the athlete has no screen to answer on. (The
    // answer itself, athlete_ok / athlete_decline, is never flag-gated.)
    if (gate.actingAs && body.athleteOkFirst === true && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) {
      const { data: selfLogin } = await getSupabaseAdmin()
        .from('profile_access')
        .select('user_id')
        .eq('profile_id', userId)
        .eq('user_id', userId)
        .maybeSingle();
      if (waitsForAthlete({ actingAs: true, askedFirst: true, hasLogin: !!selfLogin })) {
        body.__pendingAthleteOk = true;
      }
    }
    if (!gate.actingAs) {
      // Supervised minors posting to their OWN profile: content queues for
      // guardian approval — they can write, never publish (resolver matrix).
      // Unconditional (Wave 1 inversion): the pending pipeline is a safety
      // behavior, not a feature surface, so no flag can disable it.
      const { getProfileRole } = await import('@/lib/auth-server');
      let selfRole = await getProfileRole(user.id, user.id);
      // No seat row at all (Dec 8 2026: found by a test whose managed athlete
      // had a session but no login row): the profile itself says whether it
      // is managed. A missing row must never read as "free to publish".
      if (selfRole === null) {
        const { data: own } = await getSupabaseAdmin().from('profiles').select('supervision_state').eq('id', user.id).maybeSingle();
        if (own?.supervision_state === 'supervised') selfRole = 'supervised';
      }
      if (selfRole === 'supervised') {
        // Family console Controls (323): the Posts level decides. Nothing
        // saved = Together = held, exactly as before; a level only loosens
        // this when a guardian chose it AND consent is approved.
        const { supervisedPostDecision } = await import('@/lib/family/controls-server');
        const decision = await supervisedPostDecision(getSupabaseAdmin(), user.id);
        if (decision.hold) body.__forcePendingApproval = true;
        else if (decision.headsUp) body.__postHeadsUp = true;
      }
    }

    // Validate post type: 'general' plus any registry-enabled sport.
    // Enabling a sport in SportRegistry automatically allows its posts here.
    const validPostTypes = ['general', ...getEnabledSports().map(s => s.sport_key)];
    if (!validPostTypes.includes(postType)) {
      return NextResponse.json({ error: 'Invalid post type' }, { status: 400 });
    }

    // Validate visibility
    if (!['public', 'private'].includes(visibility)) {
      return NextResponse.json({ error: 'Invalid visibility setting' }, { status: 400 });
    }

    // An attached activity and a location (321, the General post spec, Nov 26
    // 2026). The attachment is a REFERENCE the author must own and that may be
    // attached (finished, not hidden from the profile, not Only me) — the
    // plate is read from the source on every read, nothing is copied.
    const attachRef = parseAttachRef(body.attached);
    if (attachRef === 'invalid') {
      return NextResponse.json({ error: 'Invalid attached activity' }, { status: 400 });
    }
    let attachedPlate: StatPlateData | null = null;
    if (attachRef) {
      if (sharedPostId) return NextResponse.json({ error: 'A repost cannot attach an activity' }, { status: 400 });
      const checked = await checkAttachment(supabase, attachRef, userId);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      attachedPlate = checked.plate;
    }
    const postLocation = parsePostLocation(body.location);
    if (postLocation === 'invalid') {
      return NextResponse.json({ error: 'Invalid location' }, { status: 400 });
    }

    // Repost validation. A repost is caption-only — media/golf/stats would
    // break the 074 STATEMENT classification — and must target a post the
    // REPOSTER can see. Repost-of-a-repost collapses to the ROOT original,
    // and the gate runs against that root (it's what viewers will see).
    let repostTargetId: string | null = null;
    if (sharedPostId) {
      if (typeof sharedPostId !== 'string' || !UUID_RE.test(sharedPostId)) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }
      const repostError = validateRepostBody({ media, golfData, stats_data: incomingStatsData });
      if (repostError) {
        return NextResponse.json({ error: repostError }, { status: 400 });
      }
      if (postType !== 'general') {
        return NextResponse.json({ error: 'A repost must be a general post' }, { status: 400 });
      }

      const fetchOriginal = async (id: string) => {
        const { data } = await supabase
          .from('posts')
          .select('id, profile_id, visibility, status, shared_post_id, profiles:profile_id (visibility)')
          .eq('id', id)
          .maybeSingle();
        return data;
      };
      let original = await fetchOriginal(sharedPostId);
      if (original?.shared_post_id) {
        // Root-collapse, then re-gate against the root.
        original = await fetchOriginal(resolveRepostTarget(original));
      }
      // 404 (not 403) throughout — don't confirm a hidden post's existence.
      if (!original) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }
      if (
        original.status && original.status !== 'published' &&
        original.profile_id !== userId
      ) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }
      const ownerProfile = Array.isArray(original.profiles) ? original.profiles[0] : original.profiles;
      let isFollower = false;
      if (original.profile_id !== userId) {
        const { data: follow } = await supabase
          .from('follows')
          .select('id')
          .eq('follower_id', userId)
          .eq('following_id', original.profile_id)
          .eq('status', 'accepted')
          .maybeSingle();
        isFollower = !!follow;
      }
      const canRepost = canViewSharedPost({
        postVisibility: original.visibility,
        ownerVisibility: ownerProfile?.visibility,
        isOwner: original.profile_id === userId,
        isFollower,
      });
      if (!canRepost) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }
      repostTargetId = original.id;
    }

    // Calendar-event link (134, Wave 5 batch upload). Guardian-CONFIRMED
    // suggestion only — the client never sends this without an explicit
    // Attach tap. Validated against the CONTENT OWNER's calendar: the target
    // athlete must be the organizer or hold an event_guests row, so a
    // guardian can't stamp sibling A's post with sibling B's event.
    let eventId: string | null = null;
    if (body.eventId != null) {
      if (typeof body.eventId !== 'string' || !isUuid(body.eventId)) {
        return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
      }
      const admin = getSupabaseAdmin();
      const [{ data: eventRow }, { data: guestRow }] = await Promise.all([
        admin.from('events').select('id, organizer_id').eq('id', body.eventId).maybeSingle(),
        admin.from('event_guests').select('id')
          .eq('event_id', body.eventId).eq('profile_id', userId).maybeSingle(),
      ]);
      if (!eventRow || (eventRow.organizer_id !== userId && !guestRow)) {
        return NextResponse.json(
          { error: "That event isn't on this athlete's calendar" },
          { status: 400 }
        );
      }
      eventId = body.eventId;
    }

    // A stat line is validated SERVER-SIDE against the sport's schema (data
    // foundation F2, Sep 13 2026): an unknown stat, a value out of range,
    // a non-number, a bad or future date, a sport mismatch → 400 naming the
    // field — never clamped, never stripped. A body-metrics entry or any other
    // non-stat-line payload passes untouched.
    // Activities (245): "Share to feed" sends `{ type: 'activity', activity_id }`
    // — a REQUEST. The card's payload is rebuilt from the athlete's own row
    // (owner, not Only me, not already shared); the client's is never stored.
    let statsData: Record<string, unknown> | null = incomingStatsData;
    let shareActivityId: string | null = null;
    if (isActivityShareRequest(incomingStatsData)) {
      if (postType === 'general') {
        const built = await buildActivityPostStats(supabase, userId, incomingStatsData.activity_id);
        if (!built.ok) return NextResponse.json({ error: built.error }, { status: built.status });
        statsData = { ...built.statsData };
        shareActivityId = built.activityId;
      } else {
        // The share-time bridge (Live Activities, Oct 4 2026): "Post as a
        // [Cycling] result" — the sport's stat line built from the row; the
        // stat-line validation below and fromStatLinePost then do their jobs.
        const built = await buildActivitySportLine(supabase, userId, incomingStatsData.activity_id, postType);
        if (!built.ok) return NextResponse.json({ error: built.error }, { status: built.status });
        statsData = { ...built.statsData };
        shareActivityId = built.activityId;
      }
    }

    if (statsData && postType !== 'golf') {
      const line = validateStatLine(statsData, postType);
      if (!line.ok) return NextResponse.json({ error: line.error }, { status: 400 });
      // A bout's envelope result is derived on the server (bout.ts): store the checked line.
      if (line.value && typeof line.value === 'object' && (line.value as { bout?: unknown }).bout !== undefined) statsData = { ...(line.value as unknown as Record<string, unknown>) };
    }

    // Create the post record
    const postData: {
      profile_id: string;
      sport_key: string;
      caption: string;
      visibility: string;
      tags: string[];
      hashtags: string[];
      likes_count: number;
      comments_count: number;
      round_id?: string;
      stats_data?: Record<string, unknown>;
      activity_mode?: string;
      shared_post_id?: string;
      post_category?: string;
      created_by_user_id?: string;
      event_id?: string;
      on_feed: boolean;
      attached_round_id?: string;
      attached_workout_id?: string;
      attached_activity_id?: string;
      attached_post_id?: string;
      location_label?: string;
      location_place_id?: string;
    } = {
      profile_id: userId,
      // The feed switch (269): never an audience — the account decides who sees it.
      on_feed: onFeed,
      sport_key: postType, // Use postType as sport_key for our unified approach
      caption: caption,
      visibility: visibility,
      // Supervised authors queue for guardian approval (guardian-profiles).
      ...(body.__forcePendingApproval ? { status: 'pending_approval' } : {}),
      // A co-post waiting for the athlete's OK (324).
      ...(body.__pendingAthleteOk ? { status: COPOST_PENDING } : {}),
      // Attribution (090): when a guardian posts on behalf of a managed
      // athlete, record the HUMAN author. NULL for normal self-posts.
      ...(userId !== user.id ? { created_by_user_id: user.id } : {}),
      tags: taggedProfiles, // Store tagged people IDs (not category tags)
      hashtags: hashtags,
      likes_count: 0,
      comments_count: 0,
      ...(statsData && postType !== 'golf' ? { stats_data: statsData } : {}),
      ...(repostTargetId ? { shared_post_id: repostTargetId } : {}),
      ...(postCategory ? { post_category: postCategory } : {}),
      ...(eventId ? { event_id: eventId } : {}),
      ...(attachRef ? { [ATTACH_COLUMN[attachRef.kind]]: attachRef.id } : {}),
      ...(postLocation ? { location_label: postLocation.label, ...(postLocation.placeId ? { location_place_id: postLocation.placeId } : {}) } : {}),
    };

    let roundId: string | null = null;

    // Sport write dispatch — golf is the only deep-table sport today; its
    // round/holes creation lives in src/lib/golf/post-write.ts (moved intact,
    // migration-020/023 history documented there).
    //
    // LEGACY CREATE PATH (Aug 2026 flow unification): the composer no longer
    // sends golfData — every new golf round rides POST /api/group-posts.
    // This branch stays for stale clients mid-deploy and because legacy
    // golf_rounds posts still render through it; do not extend it.
    if (postType === 'golf' && golfData) {
      const golfResult = await createGolfRoundEntities(supabase, userId, golfData);
      if (!golfResult.ok) {
        return NextResponse.json({ error: golfResult.message }, { status: 500 }); // hardening-ok: crafted union literals, see post-write.ts
      }
      roundId = golfResult.roundId;

      // Add golf references to post.
      // activity_mode is the sport-agnostic column (migration 020).
      if (roundId) {
        postData.round_id = roundId;
        postData.activity_mode = 'round_recap';
      }
    }

    let { data: post, error: postError } = await supabase
      .from('posts')
      .insert(postData)
      .select()
      .single();

    // Defensive: migration 020 adds posts.activity_mode. If it hasn't been
    // applied yet, Postgres/PostgREST rejects the column (42703 / PGRST204).
    // Retry once without it so post creation never breaks on migration lag.
    if (
      postError &&
      postData.activity_mode !== undefined &&
      (postError.code === '42703' || postError.code === 'PGRST204') &&
      (postError.message || '').includes('activity_mode')
    ) {
      console.warn('[POST] activity_mode column missing (migration 020 not applied) — retrying insert without it');
      delete postData.activity_mode;
      ({ data: post, error: postError } = await supabase
        .from('posts')
        .insert(postData)
        .select()
        .single());
    }

    // Same migration-lag guard for attribution (migration 090).
    if (
      postError &&
      postData.created_by_user_id !== undefined &&
      (postError.code === '42703' || postError.code === 'PGRST204') &&
      (postError.message || '').includes('created_by_user_id')
    ) {
      console.warn('[POST] created_by_user_id column missing (migration 090 not applied) — retrying insert without it');
      delete postData.created_by_user_id;
      ({ data: post, error: postError } = await supabase
        .from('posts')
        .insert(postData)
        .select()
        .single());
    }

    if (postError) {
      reportRouteError('[POST] Post creation error:', postError);
      return NextResponse.json({ error: 'Failed to create post' }, { status: 500 });
    }

    // Data foundation F4: the performance projection of a stat line, AFTER
    // the origin write — awaited, never throws, never fails the post (a
    // golf post's round is projected by post-write.ts; a pending post is
    // projected on approval).
    // The activity learns its card; a lost race (another tab shared it a
    // moment earlier) removes this second card rather than keep two.
    if (post?.id && shareActivityId) {
      const linked = await linkActivityPost(supabase, shareActivityId, userId, post.id);
      if (!linked) {
        await supabase.from('posts').delete().eq('id', post.id).eq('profile_id', userId);
        return NextResponse.json({ error: 'This activity is already on your feed.' }, { status: 409 });
      }
      // Live Activities (251): the activity's photos ride the card (best-effort).
      const { mirrorActivityMedia } = await import('@/lib/activities/media-server');
      await mirrorActivityMedia(supabase, shareActivityId, post.id);
    }

    // Sports on the profile (Oct 14 2026): playing a sport adds it to the
    // person's list — a PUBLISHED post of a sport declares the sport (an
    // empty sport_settings row; the ONE writer, idempotent, never fails the
    // post). A pending / draft post declares nothing until it is seen.
    if (post?.id && postType !== 'general' && (post.status ?? 'published') === 'published') {
      await declareSport(supabase, userId, postType as SportKey);
    }
    if (post?.id && statsData && postType !== 'golf') {
      const perf = fromStatLinePost({
        id: post.id,
        profile_id: userId,
        sport_key: postType,
        created_at: post.created_at ?? new Date().toISOString(),
        status: post.status ?? null,
        created_by_user_id: postData.created_by_user_id ?? null,
        stats_data: statsData,
      });
      if (perf) await upsertPerformances(supabase, [perf]);
    }

    // Guardian-profiles: a supervised author's post just entered the approval
    // queue — push it to their guardians' bells (best-effort, never fails the
    // post).
    if (body.__forcePendingApproval && post?.id) {
      const { notifyGuardians, profileFirstName } = await import('@/lib/guardian-notify');
      const childName = await profileFirstName(supabase, userId);
      await notifyGuardians(supabase, userId, {
        type: 'post_pending_approval',
        title: `${childName} shared a post that needs your review`,
        actionUrl: '/app/guardian/approvals',
        actorId: userId,
        metadata: { post_id: post.id },
      });
    }
    // Co-posting (324): the athlete is asked. Best-effort.
    if (body.__pendingAthleteOk && post?.id) {
      const { notifyUser, profileFirstName } = await import('@/lib/guardian-notify');
      const guardianName = await profileFirstName(supabase, user.id);
      await notifyUser(supabase, userId, {
        type: 'copost_request',
        title: `${guardianName} wants to post with you`,
        message: typeof caption === 'string' && caption.trim() ? caption.trim().slice(0, 140) : null,
        actionUrl: `/feed?post=${post.id}`,
        actorId: user.id,
        metadata: { post_id: post.id },
      });
    }
    // Controls, Posts at Heads up: it published; the guardians are told.
    if (body.__postHeadsUp && post?.id) {
      const { notifyGuardians, profileFirstName } = await import('@/lib/guardian-notify');
      const childName = await profileFirstName(supabase, userId);
      await notifyGuardians(supabase, userId, {
        type: 'post_heads_up',
        title: `${childName} shared a post`,
        actionUrl: `/athlete/${userId}`,
        actorId: userId,
        metadata: { post_id: post.id },
      });
    }

    // Add media files if provided
    if (media && media.length > 0) {
      // Positive-finite guard on client-probed numbers — width/height/duration
      // are nullable metadata, never trusted enough to fail the insert.
      const dim = (v: unknown) =>
        typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
      // Non-destructive media (120): recipes are validated, never trusted —
      // a malformed envelope stores as null (the media itself still posts).
      const { recipeEnvelope, parseRecipeEnvelope } = await import('@/lib/media/recipes');
      // A composer may send back the media-proxy paths a GET handed it (a
      // shared workout's set photos) — the STORED value is the storage URL
      // (Oct 4 2026; the sweep parses `public/uploads/…`). Heal, and refuse an
      // unverifiable proxied path by name rather than store it.
      const { healStoredMediaUrl } = await import('@/lib/media/proxy-url');
      const healOrNull = (value: unknown): string | null | undefined => {
        if (typeof value !== 'string' || !value) return value as string | undefined;
        return healStoredMediaUrl(value);
      };
      for (const file of media as Array<{ url: string }>) {
        if (healStoredMediaUrl(file.url) === null) {
          return NextResponse.json({ error: 'A media URL could not be verified' }, { status: 400 });
        }
      }
      const mediaRecords = media.map((file: { url: string; type: string; sortOrder?: number; thumbnailUrl?: string; blurHash?: unknown; codec?: unknown; width?: number; height?: number; duration?: number; sourceUrl?: string; editRecipe?: unknown }, index: number) => {
        const recipe = parseRecipeEnvelope(file.editRecipe);
        // The codec the server read at upload completion (261 / PR 7). An HEVC clip is
        // "processing" until the worker converts it — ONLY when the worker is on; an
        // H.264 render or an in-app camera clip is never processing.
        const codec = file.type === 'video' && isMediaCodec(file.codec) ? file.codec : null;
        return {
          post_id: post.id,
          media_url: healStoredMediaUrl(file.url) ?? file.url,
          media_type: file.type,
          display_order: (file.sortOrder ?? index) + 1, // ?? — sortOrder 0 is valid (|| collapsed slots 0 and 1)
          thumbnail_url: healOrNull(file.thumbnailUrl) || null,
          // The blurred placeholder (261): a ThumbHash the device computed at attach, or nothing.
          blur_hash: isBlurHash(file.blurHash) ? file.blurHash : null,
          codec,
          processing_at: codec && needsTranscode(codec) && mediaJobsEnabled() ? new Date().toISOString() : null,
          width: dim(file.width),
          height: dim(file.height),
          duration: dim(file.duration),
          source_url: typeof file.sourceUrl === 'string' && file.sourceUrl ? (healStoredMediaUrl(file.sourceUrl) ?? file.sourceUrl) : null,
          edit_recipe: recipe ? recipeEnvelope(recipe) : null
        };
      });

      const { data: insertedMedia, error: mediaError } = await supabase
        .from('post_media')
        .insert(mediaRecords)
        .select(MEDIA_JOB_PLAN_COLUMNS);

      if (mediaError) {
        reportRouteError('Media creation error:', mediaError);
        // Don't fail the entire request, but log the error
      } else {
        // 261 / PR 8: the worker's jobs for these rows (an HEVC clip's
        // conversion, a missing poster, a missing blur) — best-effort,
        // never the user's problem.
        await enqueueForPostMedia(getSupabaseAdmin(), post.id, insertedMedia as MediaRowForPlan[] | null, 'upload');
      }
    }

    // Create tags if taggedProfiles provided. A co-post waiting for the
    // athlete writes none: the tag trigger notifies on insert, and nobody is
    // told about a post that may never go up. athlete_ok writes them.
    if (!body.__pendingAthleteOk && taggedProfiles && taggedProfiles.length > 0) {
      const tagRecords = taggedProfiles.map((profileId: string) => ({
        post_id: post.id,
        tagged_profile_id: profileId,
        created_by_profile_id: userId,
        status: 'active'
      }));

      const { error: tagError } = await supabase
        .from('post_tags')
        .insert(tagRecords);

      if (tagError) {
        reportRouteError('Tag creation error during post creation:', tagError);
        // Don't fail the post creation if tags fail
      }
    }

    // Fetch the complete post with profile, media, and tagged profiles
    const { data: completePost, error: fetchError } = await supabase
      .from('posts')
      .select(`
        *,
        post_media (
          id,
          media_url,
          media_type,
          thumbnail_url,
          blur_hash,
          codec,
          processing_at,
          display_order
        ),
        profiles:profile_id (
          id,
          full_name,
          first_name,
          middle_name,
          last_name,
          avatar_url,
          visibility,
          handle
        ),
        created_by:created_by_user_id (
          id,
          first_name,
          last_name,
          full_name,
          handle
        ),
        event:event_id (
          id,
          title,
          starts_at
        )
      `)
      .eq('id', post.id)
      .single();

    if (fetchError) {
      reportRouteError('[POST] Error fetching complete post:', fetchError);
      // Return the basic post if fetch fails, but this shouldn't happen
      return NextResponse.json({
        success: true,
        post: post,
        message: 'Post created successfully!'
      });
    }

    // Verify profile data was fetched successfully
    if (!completePost.profiles) {
      reportRouteError('[POST] Post created but profile data missing for post:', post.id);
      // Return basic post data without transformation
      return NextResponse.json({
        success: true,
        post: post,
        message: 'Post created successfully!'
      });
    }

    // Fetch golf round if exists (src/lib/golf/post-read.ts — the one
    // hydration slot for deep-table sports)
    let golfRound = null;
    if (completePost.round_id) {
      golfRound = await fetchGolfRoundById(supabase, completePost.round_id);
    }

    // Fetch tagged profiles if exists
    let taggedProfilesList: TaggedProfile[] = [];
    if (completePost.tags && completePost.tags.length > 0) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, first_name, middle_name, last_name, full_name, avatar_url, handle')
        .in('id', completePost.tags);

      if (profiles) {
        taggedProfilesList = profiles;
      }
    }

    // Transform to match expected format
    const transformedPost = {
      id: completePost.id,
      caption: completePost.caption,
      sport_key: completePost.sport_key,
      post_category: completePost.post_category ?? null,
      event_id: completePost.event_id ?? null,
      event: completePost.event ?? null,
      stats_data: completePost.stats_data,
      visibility: completePost.visibility,
      status: completePost.status ?? 'published',
      // Only non-null while status='changes_requested', and those rows only
      // reach their author — resubmit clears it before anything publishes.
      review_note: completePost.review_note ?? null,
      tags: completePost.tags || [],
      hashtags: completePost.hashtags || [],
      created_at: completePost.created_at,
      likes_count: completePost.likes_count ?? 0,
      comments_count: completePost.comments_count ?? 0,
      saves_count: completePost.saves_count ?? 0,
      profile: {
        id: completePost.profiles.id,
        first_name: completePost.profiles.first_name,
        middle_name: completePost.profiles.middle_name,
        last_name: completePost.profiles.last_name,
        full_name: completePost.profiles.full_name,
        avatar_url: completePost.profiles.avatar_url,
        handle: completePost.profiles.handle
      },
      created_by: withFamilyRole(completePost.created_by as { id: string } | null, userId, gate.actingAs ? new Map([[`${user.id}:${userId}`, 'guardian' as const]]) : new Map()),
      media: (completePost.post_media || [])
        .sort((a: { display_order: number }, b: { display_order: number }) => a.display_order - b.display_order)
        .map((media: { id: string; media_url: string; media_type: string; display_order: number; thumbnail_url: string | null; blur_hash?: string | null; codec?: string | null; processing_at?: string | null }) => ({
          id: media.id,
          media_url: toProxyUrl(media.media_url, { type: 'post', id: completePost.id }, { visibility: mediaVisibilityOf(completePost) }),
          media_type: media.media_type,
          display_order: media.display_order,
          // Selected above and then dropped here, so PostCard's
          // poster={media.thumbnail_url} was ALWAYS undefined and every video
          // in the app rendered a black first frame.
          thumbnail_url: toProxyUrl(media.thumbnail_url, { type: 'post', id: completePost.id }, { visibility: mediaVisibilityOf(completePost) }),
          blur_hash: media.blur_hash ?? null,
          // 261 / PR 8: the codec the server read, and whether the worker still owes the playable file — never the timestamp.
          codec: media.codec ?? null,
          processing: !!media.processing_at,
        })),
      // A just-created post cannot have likes — no embed, no query.
      likes: [],
      golf_round: golfRound,
      attached_plate: attachedPlate,
      location: locationOf(completePost),
      tagged_profiles: taggedProfilesList,
      shared_post_id: completePost.shared_post_id ?? null,
      shared_post: null as ReturnType<typeof gateSharedPost>,
      reposts_count: completePost.reposts_count ?? 0,
      // Impact (252): the cached counters (0 pre-252 — the columns are absent).
      views_count: completePost.views_count ?? 0,
      plays_count: completePost.plays_count ?? 0
    };

    // Hydrate the quoted original so the feed's optimistic prepend renders
    // the full repost card. The creator just passed the repost gate, so
    // visibility is a formality — but run it through the same gate anyway.
    if (transformedPost.shared_post_id) {
      const { data: orig } = await supabase
        .from('posts')
        .select(SHARED_POST_SELECT)
        .eq('id', transformedPost.shared_post_id)
        .maybeSingle();
      const origOwner = orig ? (Array.isArray(orig.profile) ? orig.profile[0] : orig.profile) : null;
      transformedPost.shared_post = gateSharedPost(
        orig, userId,
        new Set(origOwner?.id ? [origOwner.id] : [])
      );
    }

    return NextResponse.json({
      success: true,
      post: transformedPost,
      message: 'Post created successfully!'
    });

  } catch (error) {
    reportRouteError('Post creation error:', error);

    if (error instanceof Response) {
      return error;
    }

    return NextResponse.json({ error: 'Failed to create post' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(request.url);
    const postId = searchParams.get('postId');
    const userId = searchParams.get('userId');
    const sportKey = searchParams.get('sportKey');
    // pinned=true → only the profile's Featured (pinned) posts, newest pin
    // first. Same privacy filters as the normal list apply below.
    const pinnedOnly = searchParams.get('pinned') === 'true';
    // scope=orgs → the feed's "My orgs" lens: posts by the viewer's org
    // peers, restricted to ALREADY anonymous-visible content. A scope, not
    // an access grant — main-feed only (ignored on profile/pinned modes).
    // Org Pages R5: ONE org's members' public posts (the org page's grid).
    // `org=` wins over `scope=orgs`; it shares the lens's SQL arm below.
    const orgFilter = !userId && !pinnedOnly ? parseOrgParam(searchParams.get('org')) : null;
    if (searchParams.get('org') && !orgFilter && !userId && !pinnedOnly) {
      return NextResponse.json({ error: 'Invalid org' }, { status: 400 });
    }
    const withMedia = searchParams.get('withMedia') === '1';
    // Contest Place E2: ONE contest's attached posts (mig 181) — the public,
    // published posts whose rounds were counted there. Anonymous-visible by
    // construction (the org lens rule), so no session is needed; pre-181 the
    // column is missing and the filter answers an empty page, not a 500.
    const contestParam = searchParams.get('contest');
    const contestFilter = contestParam && !userId && !pinnedOnly && !orgFilter ? contestParam : null;
    if (contestParam && !contestFilter) {
      return NextResponse.json({ error: 'Invalid contest' }, { status: 400 });
    }
    if (contestFilter && !UUID_RE.test(contestFilter)) {
      return NextResponse.json({ error: 'Invalid contest' }, { status: 400 });
    }
    const orgScope = (searchParams.get('scope') === 'orgs' && !userId && !pinnedOnly) || !!orgFilter;
    const followScope = searchParams.get('scope') === 'following' && !userId && !pinnedOnly;
    // Guard against NaN (e.g. ?limit=abc) which would produce an invalid
    // .range() and 500. Clamp to sane bounds.
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '20', 10) || 20, 1), 100);
    const offset = Math.max(parseInt(searchParams.get('offset') || '0', 10) || 0, 0);

    // Keyset cursor (hardening round): "<created_at>_<id>", parsed from the
    // RIGHT (a UUID is exactly 36 chars; ISO timestamps contain no '_').
    // When present it replaces .range() with a (created_at, id) keyset —
    // O(page) at any depth where offset degrades linearly — and the response
    // gains nextCursor. Absent → the legacy offset path, byte-identical
    // (old clients, e2e pins, FeaturedPosts). Cursor wins if both arrive.
    // Present-but-EMPTY cursor = "first keyset page": no keyset filter yet,
    // but the response carries nextCursor so the client can continue. This is
    // how a new client opts into cursor mode from page one.
    const cursorParam = searchParams.get('cursor');
    const keysetMode = cursorParam !== null;
    // ?since=<created_at>: strictly NEWER than a timestamp, newest first —
    // the feed's "anything new since the top of my list?" poll (Round 3:
    // it replaced a platform-wide realtime subscription on every public
    // post insert). Never with a cursor.
    const sinceParam = searchParams.get('since');
    if (sinceParam !== null && (Number.isNaN(Date.parse(sinceParam)) || keysetMode)) {
      return NextResponse.json({ error: 'Invalid since' }, { status: 400 });
    }
    let cursor: { ts: string; id: string } | null = null;
    if (cursorParam) {
      const id = cursorParam.slice(-36);
      const ts = cursorParam.slice(0, -37);
      if (!isUuid(id) || cursorParam[cursorParam.length - 37] !== '_' || Number.isNaN(Date.parse(ts))) {
        return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 });
      }
      cursor = { ts, id };
    }

    // UUID_RE hoisted to module scope (reposts need it in POST too)
    if (postId && !UUID_RE.test(postId)) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }
    if (userId && !UUID_RE.test(userId)) {
      return NextResponse.json({ error: 'Invalid userId' }, { status: 400 });
    }

    // Get current authenticated user (for privacy checks)
    let currentUserId: string | null = null;
    try {
      const user = await requireAuth(request);
      currentUserId = user.id;
    } catch {
      // Not authenticated - will only see public content
      currentUserId = null;
      // A session cookie that resolved to nobody is the quiet failure behind
      // "the count is right but the heart is empty" (Oct 4 2026): the client
      // keeps its own liked truth (src/lib/likes/store.ts) and the envelope
      // below says who was resolved — make the miss visible here too.
      if (/sb-[^=;]+-auth-token/.test(request.headers.get('cookie') ?? '')) {
        reportRouteError('[posts GET] session cookie present, auth resolved nobody', { postId });
      }
    }

    // If fetching a single post by ID
    if (postId) {
      const { data: post, error } = await supabase
        .from('posts')
        .select(`
          *,
          post_media (
            id,
            media_url,
            media_type,
            thumbnail_url,
            blur_hash,
            codec,
            processing_at,
            display_order
          ),
          profiles:profile_id (
            id,
            full_name,
            first_name,
            middle_name,
            last_name,
            avatar_url,
            visibility,
            handle
          ),
          created_by:created_by_user_id (
            id,
            first_name,
            last_name,
            full_name,
            handle
          ),
          event:event_id (
            id,
            title,
            starts_at
          )
        `)
        .eq('id', postId)
        .maybeSingle();

      // maybeSingle() returns null (not an error) for a missing row, so a
      // bogus/deleted postId correctly yields 404 instead of a 500.
      if (error) {
        reportRouteError('Post fetch error:', error);
        return NextResponse.json({ error: 'Failed to fetch post' }, { status: 500 });
      }

      if (!post) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }

      // Privacy gate — mirror the list branch's rules exactly (own post;
      // public post on public profile; accepted follower). This branch runs
      // on the admin client, so without this check anyone with a UUID could
      // read private posts. 404, not 403, so a hidden post's existence isn't
      // confirmed.
      const isOwnPost = currentUserId === post.profile_id;
      // Guardian access: approve_content holders may open their athletes'
      // posts (the approval queue reviews pending ones here). Resolved
      // lazily and memoized — the profile_access lookup only runs when a
      // cheaper gate would otherwise refuse.
      let guardianAllowed: boolean | null = null;
      const viewerIsGuardian = async (): Promise<boolean> => {
        if (guardianAllowed === null) {
          if (currentUserId && !isOwnPost) {
            const { getProfileRole } = await import('@/lib/auth-server');
            const { resolveProfileAction } = await import('@/lib/profile-roles');
            const role = await getProfileRole(currentUserId, post.profile_id);
            guardianAllowed = resolveProfileAction(role, 'approve_content') ||
              // Co-managers (327): a helper with Approvals opens what they review.
              (role === 'viewer' && await (await import('@/lib/family/managers-server')).canManage(getSupabaseAdmin(), currentUserId, post.profile_id, 'approvals'));
          } else {
            guardianAllowed = false;
          }
        }
        return guardianAllowed;
      };
      // Shared-round participants can always open the round's post: the
      // resume banner and useSharedRound's refresh deep-link here, and an
      // invited player need not follow the creator (or be able to see a
      // private profile) to score the round they're playing in. Resolved
      // lazily and memoized, like the guardian check.
      let participantAllowed: boolean | null = null;
      const viewerIsParticipant = async (): Promise<boolean> => {
        if (participantAllowed === null) {
          if (currentUserId && post.group_post_id) {
            const { data: participantRow } = await supabase
              .from('group_post_participants')
              .select('status')
              .eq('group_post_id', post.group_post_id)
              .eq('profile_id', currentUserId)
              .maybeSingle();
            participantAllowed = !!participantRow && isActiveParticipant(participantRow.status);
          } else {
            participantAllowed = false;
          }
        }
        return participantAllowed;
      };
      // Pending/rejected posts are visible only to their author and their
      // guardians. UNCONDITIONAL — publish filters are never flag-gated
      // (Wave 1 inversion); posts.status exists since migration 051.
      // A DRAFT (253) — a round recorded but not yet posted — is ALSO open to
      // the round's players: the /live page's "View post" and the invite
      // bell land here while the round is in progress. Nobody else.
      if (
        post.status && post.status !== 'published' && !isOwnPost &&
        !(await viewerIsGuardian()) &&
        !(post.status === 'draft' && (await viewerIsParticipant()))
      ) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }
      const publiclyVisible = isPublicPostMedia({ postVisibility: post.visibility, ownerVisibility: post.profiles?.visibility });
      if (!isOwnPost && !publiclyVisible) {
        let allowed = false;
        if (currentUserId) {
          const { data: follow } = await supabase
            .from('follows')
            .select('id')
            .eq('follower_id', currentUserId)
            .eq('following_id', post.profile_id)
            .eq('status', 'accepted')
            .maybeSingle();
          allowed = !!follow;

          // Shared-round participants (see viewerIsParticipant above).
          if (!allowed && post.group_post_id) {
            allowed = await viewerIsParticipant();
          }
        }
        // Guardians can view their (forced-private) athletes' posts without
        // a follow edge.
        if (!allowed) {
          allowed = await viewerIsGuardian();
        }
        if (!allowed) {
          return NextResponse.json({ error: 'Post not found' }, { status: 404 });
        }
      }

      // Check if profile data exists (critical for transformation)
      if (!post.profiles) {
        reportRouteError('[GET] Post found but profile data missing:', postId);
        return NextResponse.json({
          error: 'Post profile data not found',
          details: 'The profile associated with this post no longer exists'
        }, { status: 404 });
      }

      // Fetch golf round if exists (src/lib/golf/post-read.ts)
      let golfRound = null;
      if (post.round_id) {
        golfRound = await fetchGolfRoundById(supabase, post.round_id);
      }

      // Fetch shared golf scorecard if exists (same shape as the feed list —
      // PostCard's targeted refetch after score entry depends on this)
      let groupScorecard = null;
      if (post.group_post_id) {
        const { data: groupData, error: groupError } = await supabase
          .from('group_posts')
          .select(GROUP_SCORECARD_SELECT)
          .eq('id', post.group_post_id)
          .maybeSingle();
        if (groupError) {
          reportRouteError('[GET] Error fetching group scorecard (single):', groupError);
        } else {
          const whole = transformGroupPostToScorecard(groupData);
          // Family console: the place of a managed athlete's game, kept from someone who did not play in it.
          groupScorecard = whole ? scorecardForViewer(whole, currentUserId, isRoundLive(whole.group_post)) : whole;
        }
      }

      // Hydrate the quoted original for a repost, gated for THIS viewer —
      // an invisible original renders as a "post unavailable" placeholder.
      let sharedPost: ReturnType<typeof gateSharedPost> = null;
      if (post.shared_post_id) {
        const { data: orig } = await supabase
          .from('posts')
          .select(SHARED_POST_SELECT)
          .eq('id', post.shared_post_id)
          .maybeSingle();
        const origOwner = orig ? (Array.isArray(orig.profile) ? orig.profile[0] : orig.profile) : null;
        let followsOrigOwner = false;
        if (currentUserId && origOwner?.id && origOwner.id !== currentUserId) {
          const { data: follow } = await supabase
            .from('follows')
            .select('id')
            .eq('follower_id', currentUserId)
            .eq('following_id', origOwner.id)
            .eq('status', 'accepted')
            .maybeSingle();
          followsOrigOwner = !!follow;
        }
        sharedPost = gateSharedPost(
          orig, currentUserId,
          followsOrigOwner && origOwner?.id ? new Set([origOwner.id as string]) : new Set<string>()
        );
      }

      // Viewer-scoped like membership (the feed's pattern, :~1000): consumers
      // only ever test `likes.some(l => l.profile_id === viewer)`, so the
      // full per-post like list was pure payload (silently capped at 1000
      // rows by PostgREST on a viral post). Wire shape unchanged.
      let viewerLikedPost = false;
      if (currentUserId) {
        const { data: likeRow } = await supabase
          .from('post_likes')
          .select('post_id')
          .eq('post_id', post.id)
          .eq('profile_id', currentUserId)
          .maybeSingle();
        viewerLikedPost = !!likeRow;
      }

      // Fetch tagged profiles if exists
      let taggedProfiles: TaggedProfile[] = [];
      if (post.tags && post.tags.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, first_name, middle_name, last_name, full_name, avatar_url, handle')
          .in('id', post.tags);

        if (profiles) {
          taggedProfiles = profiles;
        }
      }

      // Events program (203): the event beside a deep-linked post.
      let singleSportEvent = null;
      if (post.sport_event_round_id) {
        const { data: rows } = await getSupabaseAdmin().from('sport_event_rounds').select(SPORT_EVENT_ROUND_LABEL_SELECT).eq('id', post.sport_event_round_id);
        const labels = sportEventLabelsByRound(rows ?? []);
        const eventIds = sportEventIdsOf(labels);
        if (eventIds.length > 0) {
          // Phase 2: "Round n of m" — the event's non-cancelled rounds.
          const { data: counts } = await getSupabaseAdmin().from('sport_event_rounds').select('sport_event_id').in('sport_event_id', eventIds).neq('status', 'cancelled');
          applyRoundCounts(labels, (counts ?? []) as Array<{ sport_event_id: string }>);
        }
        // Phase 3: a completed match round's results ride the label (one matches read per such round).
        await applyMatchResults(getSupabaseAdmin(), labels);
        singleSportEvent = labels.get(post.sport_event_round_id) ?? null;
      }

      // Transform single post
      const familyRoles = await familyAuthorRoles(getSupabaseAdmin(), [post]);
      const transformedPost = {
        id: post.id,
        caption: post.caption,
        sport_key: post.sport_key,
        post_category: post.post_category ?? null,
        event_id: post.event_id ?? null,
        event: post.event ?? null,
        sport_event_round_id: post.sport_event_round_id ?? null,
        sport_event: singleSportEvent,
        stats_data: post.stats_data,
        visibility: post.visibility,
        status: post.status ?? 'published',
        review_note: post.review_note ?? null,
        tags: post.tags || [],
        hashtags: post.hashtags || [],
        created_at: post.created_at,
        likes_count: post.likes_count ?? 0,
        comments_count: post.comments_count ?? 0,
        saves_count: post.saves_count ?? 0,
        is_pinned: post.is_pinned ?? false,
        pinned_at: post.pinned_at ?? null,
        profile: {
          id: post.profiles.id,
          first_name: post.profiles.first_name,
          middle_name: post.profiles.middle_name,
          last_name: post.profiles.last_name,
          full_name: post.profiles.full_name,
          avatar_url: post.profiles.avatar_url,
          handle: post.profiles.handle
        },
        // Attribution (090): the human author, when a guardian posted on
        // behalf of this profile. Null for self-authored posts.
        created_by: withFamilyRole(post.created_by as { id: string } | null, post.profile_id as string, familyRoles),
        media: (post.post_media || [])
          .sort((a: { display_order: number }, b: { display_order: number }) => a.display_order - b.display_order)
          .map((media: { id: string; media_url: string; media_type: string; display_order: number; thumbnail_url: string | null; blur_hash?: string | null; codec?: string | null; processing_at?: string | null }) => ({
            id: media.id,
            // Proxy protected-bucket bytes; the viewer is re-authorized at load.
            // A private post's URL EXPIRES (speed round 2); a public one is stable.
            media_url: toProxyUrl(media.media_url, { type: 'post', id: post.id }, { visibility: mediaVisibilityOf(post) }),
            media_type: media.media_type,
            display_order: media.display_order,
            // Selected above and then dropped here, so PostCard's
            // poster={media.thumbnail_url} was ALWAYS undefined and every video
            // in the app rendered a black first frame.
            thumbnail_url: toProxyUrl(media.thumbnail_url, { type: 'post', id: post.id }, { visibility: mediaVisibilityOf(post) }),
            blur_hash: media.blur_hash ?? null,
            codec: media.codec ?? null,
            processing: !!media.processing_at,
          })),
        likes: viewerLikedPost && currentUserId ? [{ profile_id: currentUserId }] : [],
        golf_round: golfRound,
        group_scorecard: groupScorecard,
        attached_plate: (await platesFor(supabase, [post])).get(post.id) ?? null,
        location: locationOf(post),
        tagged_profiles: taggedProfiles,
        shared_post_id: post.shared_post_id ?? null,
        shared_post: sharedPost,
        reposts_count: post.reposts_count ?? 0,
        // Impact (252): the cached counters (0 pre-252 — the columns are absent).
        views_count: post.views_count ?? 0,
        plays_count: post.plays_count ?? 0
      };

      // `viewer` = who the server resolved (the client trusts the liked flag
      // only when it is them); viewer-dependent, so never cached anywhere.
      return NextResponse.json({ post: transformedPost, viewer: currentUserId }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // Org lens: resolve the peer set up front — anonymous viewers and
    // viewers with no orgs get their empty envelope without touching posts.
    let orgPeerIds: string[] = [];
    let orgFilterHeaders: Record<string, string> | undefined;
    if (orgFilter) {
      // R5: org exists → a private org answers members and the owner only;
      // a public org answers anyone (the activity precedent — the content
      // is anonymous-visible by construction). Authors = the org's people
      // (kind-blind org-scope rows, the same definition getOrgPeerIds
      // uses), capped like the lens.
      const [{ readOrgAccess }, { getOrgAndRole }, { memberProfileIds }, { unionPeerIds }] = await Promise.all([
        import('@/lib/orgs/access'),
        import('@/lib/orgs/authz'),
        import('@/lib/orgs/members'),
        import('@/lib/affiliations/org-peers'),
      ]);
      const access = await readOrgAccess(supabase, orgFilter.side, orgFilter.orgId);
      if (!access.known) {
        return NextResponse.json({ error: orgFilter.side === 'league' ? 'League not found' : 'Club not found' }, { status: 404 });
      }
      let isMember = false;
      if (currentUserId) {
        const loaded = await getOrgAndRole(supabase, orgFilter.side, orgFilter.orgId, currentUserId);
        if (loaded.status !== 'found') {
          return NextResponse.json({ error: orgFilter.side === 'league' ? 'League not found' : 'Club not found' }, { status: 404 });
        }
        isMember = !!loaded.role || loaded.org.owner_profile_id === currentUserId;
      }
      if (access.visibility === 'private' && !isMember) {
        return NextResponse.json({ error: 'Members only' }, { status: 403 });
      }
      const { profileIds } = await memberProfileIds(supabase, { side: orgFilter.side, orgId: orgFilter.orgId });
      orgPeerIds = unionPeerIds([profileIds]);
      orgFilterHeaders = { 'Cache-Control': 'private, no-store' };
      if (orgPeerIds.length === 0) {
        return NextResponse.json({ posts: [], hasMore: false }, { headers: orgFilterHeaders });
      }
    } else if (orgScope) {
      if (!currentUserId) {
        return NextResponse.json({ posts: [], hasMore: false });
      }
      const { getOrgPeerIds } = await import('@/lib/affiliations/org-peers');
      orgPeerIds = await getOrgPeerIds(supabase, currentUserId);
      if (orgPeerIds.length === 0) {
        return NextResponse.json({ posts: [], hasMore: false, noOrgs: true });
      }
    }

    // Following lens (Tom's product call, Aug 2026): the viewer's accepted
    // follows ∪ self. Resolved up front like the org lens — anonymous viewers
    // and viewers who follow nobody get their empty envelope without touching
    // posts. Unlike orgs this lens is NOT public-only: an accepted follow of
    // a private profile SHOULD see that profile's posts here (the existing
    // per-post privacy filter below enforces exactly that rule).
    // Round 3 (mig 230): the page's post ids come from feed_following() —
    // the join in SQL — instead of a read of EVERY accepted follow (capped
    // at 2 000, so a viewer following more saw a silently truncated feed)
    // and a 2 001-id IN list. "Follows nobody" is a LIMIT 1 existence read.
    let followPageIds: string[] | null = null;
    if (followScope) {
      if (!currentUserId) {
        return NextResponse.json({ posts: [], hasMore: false });
      }
      const { data: anyFollow } = await supabase
        .from('follows')
        .select('id')
        .eq('follower_id', currentUserId)
        .eq('status', 'accepted')
        .limit(1);
      if (!anyFollow || anyFollow.length === 0) {
        return NextResponse.json({ posts: [], hasMore: false, noFollowing: true });
      }
      const { data: pageIds, error: pageError } = await supabase.rpc('feed_following', {
        p_viewer: currentUserId,
        p_limit: keysetMode && !pinnedOnly ? limit + 1 : limit,
        p_cursor_ts: keysetMode && cursor ? cursor.ts : null,
        p_cursor_id: keysetMode && cursor ? cursor.id : null,
        p_offset: keysetMode ? 0 : offset,
      });
      if (pageError) {
        reportRouteError('feed_following error:', pageError);
        return NextResponse.json({ error: 'Failed to fetch posts' }, { status: 500 });
      }
      followPageIds = ((pageIds as unknown as string[] | null) ?? []);
      if (followPageIds.length === 0) {
        return NextResponse.json({ posts: [], hasMore: false, nextCursor: null });
      }
    }

    // Fetch posts with profile and follow relationship info
    let query = supabase
      .from('posts')
      .select(`
        *,
        post_media${withMedia && orgFilter ? '!inner' : ''} (
          id,
          media_url,
          media_type,
          thumbnail_url,
          blur_hash,
          codec,
          processing_at,
          display_order
        ),
        profiles:profile_id (
          id,
          full_name,
          first_name,
          middle_name,
          last_name,
          avatar_url,
          visibility,
          handle
        ),
        created_by:created_by_user_id (
          id,
          first_name,
          last_name,
          full_name,
          handle
        ),
        event:event_id (
          id,
          title,
          starts_at
        )
      `)
      // NB: post_likes is deliberately NOT embedded here. It used to pull the
      // ENTIRE like list of every post in the page just so the client could
      // tell whether the VIEWER liked it — a viral post shipped tens of
      // thousands of rows, ×20 posts/page, and silently capped at 1000 (so the
      // heart mis-rendered on popular posts). The viewer's own likes are
      // batch-fetched below into likedPostIds, exactly like savedPostIds; the
      // count comes from the denormalized likes_count column.
      .order(pinnedOnly ? 'pinned_at' : 'created_at', { ascending: false });
    if (!pinnedOnly) {
      // id tiebreak: identical created_at values were nondeterministically
      // ordered across pages (an ordering-stability fix, not a behavior
      // change). Required for the keyset to be a total order.
      query = query.order('id', { ascending: false });
    }
    if (keysetMode && !pinnedOnly) {
      if (cursor) {
        // Strictly-older-than-the-cursor keyset. The double quotes protect
        // the timestamp's reserved chars inside .or() (PostgREST-documented;
        // smoke-tested against live Supabase).
        query = query.or(
          `created_at.lt."${cursor.ts}",and(created_at.eq."${cursor.ts}",id.lt.${cursor.id})`
        );
      }
      query = query.limit(limit + 1); // overfetch for hasMore
    } else if (sinceParam !== null && !pinnedOnly) {
      query = query.gt('created_at', sinceParam).limit(limit);
    } else {
      query = query.range(offset, offset + limit - 1);
    }

    // Filter by user if provided
    if (userId) {
      query = query.eq('profile_id', userId);
    }

    // Org lens: SQL-level scope (keeps offset pagination coherent) — peers
    // only, public posts only; the author-visibility half of the rule is
    // applied in the filter below.
    if (orgScope) {
      query = query.in('profile_id', orgPeerIds).eq('visibility', 'public');
    }
    if (contestFilter) {
      query = query.eq('contest_id', contestFilter).eq('visibility', 'public');
    }

    // Following lens: authors = follows ∪ SELF (your own posts belong in
    // your following feed). No SQL visibility restriction — the privacy
    // filter below grants private posts to accepted followers, which is the
    // point of following someone.
    if (followScope && followPageIds) {
      // The RPC chose the page (order, cursor, offset); the select hydrates
      // it — the keyset / range clauses above are harmless on ≤ limit+1 ids.
      query = query.in('id', followPageIds);
    }

    // Approval queue: unpublished posts never reach list surfaces — EXCEPT
    // for their own author (Round D, mirroring the comments viewer clause):
    // a supervised child must see their pending/rejected posts on their own
    // surfaces instead of watching them silently vanish.
    // UNCONDITIONAL — never flag-gate a publish filter (Wave 1 inversion);
    // posts.status exists since migration 051.
    // The org lens takes the strict published-only arm even for the author —
    // pending posts have no place in an org schedule of public content.
    // Results hidden from the profile (241) are the one exception to "the
    // author sees their own": migration 241 assumed a status alone would hide
    // them, and this arm handed every hidden result straight back to its
    // owner — in the feed, unmarked ("Hide doesn't work", Tom, Oct 2026).
    // They are returned in ONE place: the owner's own profile list, where the
    // card says it is hidden and offers the way back.
    // A DRAFT (253) is returned in NO list — not the feed, not the owner's
    // own profile list: a recorded-but-unposted round lives in the Drafts
    // area and its review screen (the single-post branch below serves it to
    // its owner), and nowhere else until the owner posts it.
    const ownProfileList = !!userId && userId === currentUserId && !pinnedOnly;
    query = currentUserId && !orgScope && !contestFilter
      ? query.or(ownProfileList
          ? `status.eq.published,and(profile_id.eq.${currentUserId},status.neq.draft)`  // hardening-ok: session UUID
          : `status.eq.published,and(profile_id.eq.${currentUserId},status.not.in.(profile_hidden,draft))`)  // hardening-ok: session UUID
      : query.eq('status', 'published');
    // The feed is a SWITCH (269, Convention 47): every feed-side lens — the
    // default feed, the following lens, the org lens, a contest — lists
    // on-feed posts only. A profile list (?userId=) and the pinned strip are
    // profile-side and ignore it: an off-feed post stays on the profile.
    if (!userId) {
      query = query.eq('on_feed', true);
    }

    if (pinnedOnly) {
      query = query.eq('is_pinned', true);
    }

    // Filter by sport if provided
    if (sportKey && sportKey !== 'all') {
      query = query.eq('sport_key', sportKey);
    }

    const { data: posts, error } = await query;

    if (error) {
      // Pre-181: the contest filter names a column that is not there yet —
      // an empty page, not a broken contest page.
      if (contestFilter && error.code === '42703') {
        return NextResponse.json({ posts: [], hasMore: false, nextCursor: null });
      }
      reportRouteError('Posts fetch error:', error);
      return NextResponse.json({ error: 'Failed to fetch posts' }, { status: 500 });
    }

    // The viewer's side of this page in ONE call (migration 281, trip-count
    // program PR 2 — six reads became one): the authors the viewer never sees
    // (mutes + blocks both ways, Spec 2 / mig 223 — they used to ride
    // alongside the page as three reads), the viewer's accepted follows AMONG
    // THIS PAGE'S AUTHORS (and, below, the quoted originals' owners) — bounded
    // by the page, never the whole graph (Round 3: this read had no limit, so
    // PostgREST capped it at 1 000 silently and a viewer following more lost
    // private posts from their oldest follows) — and the viewer's saves and
    // likes among the page's posts (PostCard reads post.saved_posts /
    // post.likes only to test the viewer's own membership; without saved_posts
    // every post rendered unsaved and the bookmark toggled a saved post OFF).
    // Raw ids; every rule below is TypeScript. In the following lens every
    // author on the page is followed by construction (or is the viewer), so no
    // author ids are sent. Anonymous: nothing hidden, followed, saved or
    // liked — exactly the reads it never made. A read error fails OPEN as the
    // four reads did (a log; nothing hidden, nothing followed); only a
    // database ahead of 281 answers 503 so the deploy order shows.
    let hiddenAuthors: Set<string> = new Set();
    let followingIds: Set<string> = new Set();
    let savedPostIds = new Set<string>();
    let likedPostIds = new Set<string>();
    const pageAuthorIds = [...new Set((posts || []).map(p => p.profile_id as string))];
    if (followScope) {
      followingIds = new Set(pageAuthorIds);
    }
    if (currentUserId) {
      const { data: side, error: sideError } = await supabase.rpc('feed_viewer_side', {
        p_viewer: currentUserId,
        p_author_ids: followScope ? [] : pageAuthorIds,
        p_post_ids: (posts || []).map(p => p.id as string),
      });
      if (sideError?.code === 'PGRST202') {
        // A deploy ahead of migration 281 on this database: say so, cache nothing.
        return NextResponse.json({ error: 'Feed service updating' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
      if (sideError) {
        reportRouteError('Feed viewer-side read error:', sideError);
      } else {
        const s = (side ?? {}) as FeedViewerSide;
        hiddenAuthors = new Set(s.hidden ?? []);
        if (!followScope) followingIds = new Set(s.following ?? []);
        savedPostIds = new Set(s.saved ?? []);
        likedPostIds = new Set(s.liked ?? []);
      }
    }

    // Cursor mode: the +1 overfetch answers hasMore exactly; trim BEFORE the
    // privacy filter so the extra row never leaks into the page. nextCursor
    // comes from the last RAW row of the trimmed page — the scan frontier
    // advances past privacy-filtered rows instead of stalling on them.
    const cursorMode = keysetMode && !pinnedOnly;
    let rawPage = posts || [];
    let cursorHasMore = false;
    if (cursorMode) {
      cursorHasMore = rawPage.length > limit;
      rawPage = rawPage.slice(0, limit);
    }
    const lastRawRow = rawPage.length ? rawPage[rawPage.length - 1] : null;
    const nextCursor =
      cursorMode && cursorHasMore && lastRawRow
        ? `${lastRawRow.created_at}_${lastRawRow.id}`
        : null;

    // Filter posts based on privacy rules
    const visiblePosts = rawPage.filter(post => {
      if (!post.profiles) return false;
      if (hiddenAuthors.has(post.profile_id) && currentUserId !== post.profile_id) return false;

      const postOwner = post.profiles;
      const isOwnPost = currentUserId === post.profile_id;

      // Org lens: strictly anonymous-visible content (the activity-server
      // rule) — no own-post or follow exceptions widen it.
      if (orgScope || contestFilter) {
        return isOrgLensVisible(post.visibility, postOwner.visibility);
      }

      // Rule 1: User can always see their own posts
      if (isOwnPost) {
        return true;
      }

      // Rule 2: Post is public AND profile is public
      if (post.visibility === 'public' && postOwner.visibility === 'public') {
        return true;
      }

      // Rule 3: Viewer is connected (following the poster with accepted status)
      if (currentUserId && followingIds.has(post.profile_id)) {
        return true;
      }

      // If none of the above conditions are met, hide the post
      return false;
    });

    // Apply final visibility filter (organization-based features not yet implemented)
    const finalVisiblePosts = visiblePosts;

    // hasMore must reflect the RAW page size (pre-privacy-filter): a page
    // where many posts were filtered out used to make clients stop paginating
    // even though older visible posts exist.
    const rawPageCount = rawPage.length;

    // The viewer's saved state and OWN likes for this page (post.saved_posts /
    // post.likes) arrived with the viewer side above (281) — one bounded call
    // keyed on the viewer, never the per-post embed of everyone's likes.

    // Batched enrichment — ONE query per data type instead of one per post.
    // (The old per-post Promise.all fired a deep group_posts query and a
    // golf_rounds query for EVERY post in the page: a feed of shared rounds
    // cost N nested round-trips.)
    const roundIds = [...new Set(finalVisiblePosts.map(p => p.round_id).filter(Boolean))];
    const groupPostIds = [...new Set(finalVisiblePosts.map(p => p.group_post_id).filter(Boolean))];
    const tagProfileIds = [...new Set(finalVisiblePosts.flatMap(p => p.tags || []))];
    const sharedPostIds = [...new Set(finalVisiblePosts.map(p => p.shared_post_id).filter(Boolean))];
    // E2: the contest chip's label — only when a post on the page is
    // attached (the column rides the `*` select once 181 has run).
    const contestIds = [...new Set(finalVisiblePosts.map(p => p.contest_id).filter(Boolean))] as string[];

    // Events program (203): the event beside a post — the chip's label and
    // the announce card's facts (name, date, course, status, joining).
    const sportEventRoundIds = [...new Set(finalVisiblePosts.map(p => p.sport_event_round_id).filter(Boolean))] as string[];
    // Attached activities (321): the page's stat plates, read beside the rest (no read when no post attaches one).
    const attachedPlatesPromise = platesFor(supabase, finalVisiblePosts);
    const [roundsResult, groupsResult, tagProfilesResult, sharedResult, contestsResult, sportEventRoundsResult] = await Promise.all([
      fetchGolfRoundsByIds(supabase, roundIds as string[]),
      groupPostIds.length > 0
        ? supabase.from('group_posts').select(GROUP_SCORECARD_SELECT).in('id', groupPostIds)
        : Promise.resolve({ data: [], error: null }),
      tagProfileIds.length > 0
        ? supabase
            .from('profiles')
            .select('id, first_name, middle_name, last_name, full_name, avatar_url, handle')
            .in('id', tagProfileIds)
        : Promise.resolve({ data: [], error: null }),
      sharedPostIds.length > 0
        ? supabase.from('posts').select(SHARED_POST_SELECT).in('id', sharedPostIds)
        : Promise.resolve({ data: [], error: null }),
      contestIds.length > 0
        ? supabase.from('contests').select('id, round, competition:competition_id (name)').in('id', contestIds)
        : Promise.resolve({ data: [], error: null }),
      sportEventRoundIds.length > 0
        ? getSupabaseAdmin().from('sport_event_rounds').select(SPORT_EVENT_ROUND_LABEL_SELECT).in('id', sportEventRoundIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (sportEventRoundsResult.error) reportRouteError('[GET] Error fetching sport event labels:', sportEventRoundsResult.error);
    const attachedPlates = await attachedPlatesPromise;
    const sportEventByRound = sportEventLabelsByRound(sportEventRoundsResult.data ?? []);
    // Phase 2: one grouped read for "Round n of m" — behind the same branch as the labels.
    const sportEventIds = sportEventIdsOf(sportEventByRound);
    if (sportEventIds.length > 0) {
      const { data: roundCounts, error: countsError } = await getSupabaseAdmin().from('sport_event_rounds').select('sport_event_id').in('sport_event_id', sportEventIds).neq('status', 'cancelled');
      if (countsError) reportRouteError('[GET] Error fetching sport event round counts:', countsError);
      applyRoundCounts(sportEventByRound, (roundCounts ?? []) as Array<{ sport_event_id: string }>);
      // Phase 3: a completed match round's results ride the label — behind the same branch (one matches read per such round on the page).
      await applyMatchResults(getSupabaseAdmin(), sportEventByRound);
    }
    if (contestsResult.error) reportRouteError('[GET] Error fetching contest labels:', contestsResult.error);
    const contestById = new Map<string, { id: string; round: string | null; competition_name: string }>();
    for (const c of (contestsResult.data ?? []) as { id: string; round: string | null; competition: { name: string } | { name: string }[] | null }[]) {
      const comp = Array.isArray(c.competition) ? c.competition[0] : c.competition;
      contestById.set(c.id, { id: c.id, round: c.round, competition_name: comp?.name ?? 'Competition' });
    }

    if (roundsResult.error) reportRouteError('[GET] Error fetching golf rounds:', roundsResult.error);
    if (groupsResult.error) reportRouteError('[GET] Error fetching group scorecards:', groupsResult.error);
    if (tagProfilesResult.error) reportRouteError('[GET] Error fetching tagged profiles:', tagProfilesResult.error);
    if (sharedResult.error) reportRouteError('[GET] Error fetching shared originals:', sharedResult.error);

    // Quoted originals, gated PER VIEWER. The followingIds set is bounded to
    // the page's authors (above); the originals' owners are one more
    // bounded read here — a quoted private post shows when its owner is
    // followed, exactly as before.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sharedById = new Map<string, any>();
    for (const orig of sharedResult.data || []) {
      sharedById.set(orig.id, orig);
    }
    if (currentUserId && sharedById.size > 0) {
      const ownerIds = [...new Set([...sharedById.values()].map(o => o?.profile_id as string | undefined).filter((id): id is string => !!id && !followingIds.has(id)))];
      if (ownerIds.length > 0) {
        const { data: ownerFollows } = await supabase
          .from('follows')
          .select('following_id')
          .eq('follower_id', currentUserId)
          .eq('status', 'accepted')
          .in('following_id', ownerIds);
        for (const f of ownerFollows || []) followingIds.add(f.following_id as string);
      }
    }

    // Rounds arrive pre-sorted + keyed from post-read.ts
    const roundsById = roundsResult.byId;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scorecardsByGroupId = new Map<string, any>();
    for (const groupRow of groupsResult.data || []) {
      const scorecard = transformGroupPostToScorecard(groupRow);
      if (scorecard) scorecardsByGroupId.set(groupRow.id, scorecardForViewer(scorecard, currentUserId, isRoundLive(scorecard.group_post)));
    }

    const tagProfilesById = new Map<string, TaggedProfile>();
    for (const profile of tagProfilesResult.data || []) {
      tagProfilesById.set(profile.id, profile as TaggedProfile);
    }

    const postsWithRounds = finalVisiblePosts
      .map(post => ({
        ...post,
        golf_round: post.round_id ? roundsById.get(post.round_id) ?? null : null,
        group_scorecard: post.group_post_id ? scorecardsByGroupId.get(post.group_post_id) ?? null : null,
        shared_post: post.shared_post_id
          ? gateSharedPost(sharedById.get(post.shared_post_id), currentUserId, followingIds)
          : null,
        tagged_profiles: (post.tags || [])
          .map((id: string) => tagProfilesById.get(id))
          .filter((p: TaggedProfile | undefined): p is TaggedProfile => !!p),
      }));
    // A round in progress used to be filtered out of the feed HERE, in
    // JavaScript, after the page was read — and only here: profile grids,
    // explore and search showed it. Since 253 a round's post is a DRAFT until
    // the owner posts it (publish-server.ts), and the status arm above is the
    // one rule for every list. An event's round (203) is published by its
    // lifecycle and was never filtered here.

    // Transform the data to match the expected format
    // Co-posting (Phase 3): is the human author family? One query, only when the page has such posts.
    const familyRoles = await familyAuthorRoles(supabase, postsWithRounds);
    const transformedPosts = postsWithRounds
      .filter(post => {
        if (!post.profiles) {
          console.warn('[GET] Skipping post with missing profile data:', post.id);
          return false;
        }
        return true;
      })
      .map(post => ({
          id: post.id,
          caption: post.caption,
          sport_key: post.sport_key,
          post_category: post.post_category ?? null,
          event_id: post.event_id ?? null,
          event: post.event ?? null,
          // E2: the counted contest (mig 181) + its chip label.
          contest_id: post.contest_id ?? null,
          contest: post.contest_id ? (contestById.get(post.contest_id) ?? null) : null,
          sport_event_round_id: post.sport_event_round_id ?? null,
          sport_event: post.sport_event_round_id ? (sportEventByRound.get(post.sport_event_round_id) ?? null) : null,
          stats_data: post.stats_data,
          visibility: post.visibility,
          status: post.status ?? 'published',
          review_note: post.review_note ?? null,
          tags: post.tags || [],
          hashtags: post.hashtags || [],
          created_at: post.created_at,
          likes_count: post.likes_count ?? 0,
          comments_count: post.comments_count ?? 0,
          saves_count: post.saves_count ?? 0,
          saved_posts: currentUserId && savedPostIds.has(post.id) ? [{ profile_id: currentUserId }] : [],
          is_pinned: post.is_pinned ?? false,
          pinned_at: post.pinned_at ?? null,
          profile: {
          id: post.profiles.id,
          first_name: post.profiles.first_name,
          middle_name: post.profiles.middle_name,
          last_name: post.profiles.last_name,
          full_name: post.profiles.full_name,
          avatar_url: post.profiles.avatar_url,
          handle: post.profiles.handle
        },
        // Attribution (090): the human author, when a guardian posted on
        // behalf of this profile. Null for self-authored posts.
        created_by: withFamilyRole(post.created_by as { id: string } | null, post.profile_id as string, familyRoles),
        media: (post.post_media || [])
          .sort((a: { display_order: number }, b: { display_order: number }) => a.display_order - b.display_order)
          .map((media: { id: string; media_url: string; media_type: string; display_order: number; thumbnail_url: string | null; blur_hash?: string | null; codec?: string | null; processing_at?: string | null }) => ({
            id: media.id,
            // Proxy protected-bucket bytes; the viewer is re-authorized at load.
            media_url: toProxyUrl(media.media_url, { type: 'post', id: post.id }),
            media_type: media.media_type,
            display_order: media.display_order,
            // Selected above and then dropped here, so PostCard's
            // poster={media.thumbnail_url} was ALWAYS undefined and every video
            // in the app rendered a black first frame.
            thumbnail_url: toProxyUrl(media.thumbnail_url, { type: 'post', id: post.id }),
            blur_hash: media.blur_hash ?? null,
            codec: media.codec ?? null,
            processing: !!media.processing_at,
          })),
          // Same shape PostCard expects (an array holding the viewer's like
          // iff present) — never other users' likes. Count is likes_count.
          likes: currentUserId && likedPostIds.has(post.id) ? [{ profile_id: currentUserId }] : [],
          golf_round: post.golf_round || null,
          group_scorecard: post.group_scorecard || null,
          attached_plate: attachedPlates.get(post.id) ?? null,
          location: locationOf(post),
          tagged_profiles: post.tagged_profiles || [],
          shared_post_id: post.shared_post_id ?? null,
          shared_post: post.shared_post ?? null,
          reposts_count: post.reposts_count ?? 0,
          // Impact (252): the cached counters (0 pre-252 — the columns are absent).
          views_count: post.views_count ?? 0,
          plays_count: post.plays_count ?? 0
        }));

    return NextResponse.json({
      posts: transformedPosts,
      hasMore: cursorMode ? cursorHasMore : rawPageCount === limit,
      // Additive: present only in cursor mode, so legacy responses stay
      // byte-identical for old clients and the pinned/e2e paths.
      ...(cursorMode ? { nextCursor } : {}),
      // Who the server resolved — the client records the liked flags only
      // when this is them (src/lib/likes/store.ts).
      viewer: currentUserId,
    }, orgFilterHeaders ? { headers: orgFilterHeaders } : undefined);

  } catch (error) {
    reportRouteError('Posts fetch error:', error);
    return NextResponse.json({ error: 'Failed to fetch posts' }, { status: 500 });
  }
}

/**
 * PATCH /api/posts — pin or unpin one of your own posts to the "Featured"
 * row on your profile. Body: { postId, action: 'pin' | 'unpin' }.
 * Also `action: 'post'` (Drafts round, 253): POST a draft — the one door to
 * publish-server.ts, the only writer of draft → published.
 * Cap (MAX_PINNED_POSTS) enforced here, mirroring comment pinning — but with
 * an explicit 400 instead of silent eviction: with 3 slots, auto-unpinning
 * the wrong one is worse than asking.
 */
// Acting-as parity (Round C): may this session manage content that lives on
// ownerId's profile? Owner always; a guardian of the profile via the matrix
// ('write_content'). The first thing a guardian tries after posting as their
// athlete is editing/deleting/pinning that post — hard owner-only checks
// made "Post as" a one-way door.
async function sessionMayManagePostContent(userId: string, ownerId: string): Promise<boolean> {
  if (userId === ownerId) return true;
  const { getProfileRole } = await import('@/lib/auth-server');
  const { resolveProfileAction } = await import('@/lib/profile-roles');
  return resolveProfileAction(await getProfileRole(userId, ownerId), 'write_content');
}

export async function PATCH(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    const user = await requireAuth(request);

    const body = await request.json();
    const { postId, action } = body;

    if (!postId || typeof postId !== 'string') {
      return NextResponse.json({ error: 'Post ID is required' }, { status: 400 });
    }
    if (!['pin', 'unpin', 'approve', 'reject', 'request_changes', 'post', 'athlete_ok', 'athlete_decline'].includes(action)) {
      return NextResponse.json({ error: "action must be 'pin', 'unpin', 'post', 'approve', 'reject', 'request_changes', 'athlete_ok' or 'athlete_decline'" }, { status: 400 });
    }

    const { data: post, error: fetchError } = await supabase
      .from('posts')
      .select('id, profile_id, is_pinned, status')
      .eq('id', postId)
      .maybeSingle();

    if (fetchError) {
      reportRouteError('[PATCH] Post fetch error:', fetchError);
      return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
    }
    if (!post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }
    // Co-posting (324): the ATHLETE answers a guardian's co-post. Their own
    // session only: a guardian can cancel (delete) one, never OK it for them.
    if (action === 'athlete_ok' || action === 'athlete_decline') {
      if (!mayAnswerCoPost({ sessionUserId: user.id, postProfileId: post.profile_id, status: post.status })) {
        return post.profile_id === user.id
          ? NextResponse.json({ error: 'This post is not waiting for your OK' }, { status: 400 })
          : NextResponse.json({ error: 'Only the athlete can answer this' }, { status: 403 });
      }
      const { answerCoPost } = await import('@/lib/family/copost-server');
      const out = await answerCoPost(supabase, { postId, athleteId: user.id, accept: action === 'athlete_ok' });
      if (!out.ok) {
        if (out.status === 500) reportRouteError('[PATCH] co-post answer failed:', out.error);
        return NextResponse.json({ error: out.error }, { status: out.status }); // hardening-ok: crafted strings, see family/copost-server.ts
      }
      return NextResponse.json({ ok: true, status: out.status });
    }

    // Approval-queue actions (guardian-profiles): guardians of the post's
    // profile publish or reject a supervised author's pending post. Not
    // flag-gated: the pending pipeline runs unconditionally (Wave 1
    // inversion), so its release valve must too — role checks are the gate.
    if (action === 'approve' || action === 'reject' || action === 'request_changes') {
      const { getProfileRole } = await import('@/lib/auth-server');
      const { resolveProfileAction } = await import('@/lib/profile-roles');
      const role = await getProfileRole(user.id, post.profile_id);
      // Co-managers (327): a helper with Approvals reviews too.
      if (!resolveProfileAction(role, 'approve_content') &&
          !(role === 'viewer' && await (await import('@/lib/family/managers-server')).canManage(supabase, user.id, post.profile_id, 'approvals'))) {
        return NextResponse.json({ error: 'Guardian access required' }, { status: 403 });
      }
      if (post.status !== 'pending_approval') {
        return NextResponse.json({ error: 'This post is not awaiting approval' }, { status: 400 });
      }
      // Send back with a note (Wave 2, mig 129): the middle path between the
      // one-tap approve and the terminal reject. Ungated like reject — nothing
      // publishes; the ball moves to the child's court (PUT resubmit flips it
      // back to pending_approval and clears the note).
      if (action === 'request_changes') {
        const note = typeof body.note === 'string' ? body.note.trim() : '';
        if (note.length > 500) {
          return NextResponse.json({ error: 'Keep the note under 500 characters.' }, { status: 400 });
        }
        const { error: sendBackError } = await supabase
          .from('posts')
          .update({ status: 'changes_requested', review_note: note || null })
          .eq('id', postId);
        if (sendBackError) {
          return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
        }
        {
          const { notifyUser } = await import('@/lib/guardian-notify');
          await notifyUser(supabase, post.profile_id, {
            type: 'post_approval_result',
            title: 'Your guardian asked for changes before this post goes live',
            message: note || null,
            actionUrl: `/feed?post=${postId}`,
            actorId: user.id,
            metadata: { post_id: postId, result: 'changes_requested' },
          });
        }
        await (await import('@/lib/family/managers-server')).recordFamilyActivity(supabase, post.profile_id, user.id, 'post_sent_back', { post_id: postId });
        return NextResponse.json({ ok: true, status: 'changes_requested' });
      }
      // Publishing a child's content requires approved consent — the same
      // promise the acting-as branch and the go-public gate enforce. The
      // child can WRITE pending posts regardless (invisible, so nothing is
      // displayed pre-consent); the guardian-facing approval is the
      // chokepoint where the consent CTA is actionable. Reject stays
      // ungated: a rejection is data minimization.
      if (action === 'approve') {
        const { getConsentState } = await import('@/lib/consent');
        const consent = await getConsentState(supabase, post.profile_id);
        if (consent !== 'approved') {
          return NextResponse.json(
            { error: 'Complete the consent review before approving posts.', code: 'consent_required' },
            { status: 403 }
          );
        }
      }
      const { error: statusError } = await supabase
        .from('posts')
        .update({ status: action === 'approve' ? 'published' : 'rejected' })
        .eq('id', postId);
      if (statusError) {
        return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
      }
      // Data foundation F4: an approved stat line enters the performance
      // projection now (it was skipped while pending). Best-effort.
      if (action === 'approve') {
        const { data: approved } = await supabase
          .from('posts')
          .select('id, profile_id, sport_key, created_at, status, stats_data')
          .eq('id', postId)
          .maybeSingle();
        const perf = approved ? fromStatLinePost(approved) : null;
        if (perf) await upsertPerformances(supabase, [perf]);
      }
      // Tell the supervised author what happened (their bell — they see it on
      // their next PIN login). Best-effort.
      {
        const { notifyUser } = await import('@/lib/guardian-notify');
        await notifyUser(supabase, post.profile_id, {
          type: 'post_approval_result',
          title: action === 'approve'
            ? 'Your post was approved and is now live'
            : "Your post wasn't approved",
          // Rejected posts stay openable by their author (Round D): the
          // single-post gate lets the author through, so the notification can
          // finally land somewhere instead of being a dead bell entry.
          actionUrl: `/feed?post=${postId}`,
          actorId: user.id,
          metadata: { post_id: postId, result: action },
        });
      }
      await (await import('@/lib/family/managers-server')).recordFamilyActivity(supabase, post.profile_id, user.id, action === 'approve' ? 'post_approved' : 'post_declined', { post_id: postId });
      return NextResponse.json({ ok: true, status: action === 'approve' ? 'published' : 'rejected' });
    }

    if (!(await sessionMayManagePostContent(user.id, post.profile_id))) {
      return NextResponse.json({ error: action === 'post' ? 'You can only post your own drafts' : 'You can only pin your own posts' }, { status: 403 });
    }

    // Post a draft (253): the owner (or their write_content guardian) has
    // reviewed it and chosen to publish. Finish and Post are two actions —
    // the round must be completed first; the writer refuses otherwise.
    if (action === 'post') {
      // The feed switch rides the Post (269): the draft's review decided it.
      const outcome = await publishDraftPost(supabase, { postId, onFeed: typeof body.onFeed === 'boolean' ? body.onFeed : undefined });
      if (!outcome.ok) {
        return NextResponse.json({ error: outcome.error, reason: outcome.reason }, { status: outcome.status });
      }
      return NextResponse.json({ success: true, action, status: outcome.status, posted_at: outcome.posted_at });
    }

    if (action === 'pin' && !post.is_pinned) {
      const { count, error: countError } = await supabase
        .from('posts')
        .select('id', { count: 'exact', head: true })
        .eq('profile_id', user.id)
        .eq('is_pinned', true);
      if (countError) {
        reportRouteError('[PATCH] Pin count error:', countError);
        return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
      }
      if (!canPin(count ?? 0)) {
        return NextResponse.json(
          { error: `You can feature up to ${MAX_PINNED_POSTS} posts. Unpin one first.` },
          { status: 400 }
        );
      }
    }

    const { error: updateError } = await supabase
      .from('posts')
      .update(
        action === 'pin'
          ? { is_pinned: true, pinned_at: new Date().toISOString() }
          : { is_pinned: false, pinned_at: null }
      )
      .eq('id', postId);

    if (updateError) {
      reportRouteError('[PATCH] Pin update error:', updateError);
      return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
    }

    return NextResponse.json({ success: true, action, is_pinned: action === 'pin' });
  } catch (error) {
    reportRouteError('Post pin error:', error);
    if (error instanceof Response) {
      return error;
    }
    return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    // Require authentication
    const user = await requireActiveWriter(request);

    const body = await request.json();
    const {
      postId,
      caption: sentCaption,
      taggedProfiles: rawTaggedProfilesPut,
      hashtags: sentHashtags,
      visibility
    } = body;

    // Blocks gate tagging on edit too (Aug 2026). undefined stays undefined
    // (EditPostModal doesn't send the field and tags must be left alone).
    let taggedProfiles: string[] | undefined = undefined;
    if (Array.isArray(rawTaggedProfilesPut)) {
      if (rawTaggedProfilesPut.some((id: unknown) => !isUuid(typeof id === 'string' ? id : null))) {
        return NextResponse.json({ error: 'Invalid tagged profile ID' }, { status: 400 });
      }
      const { allowed } = rawTaggedProfilesPut.length > 0
        ? await filterBlockedBidirectional(getSupabaseAdmin(), user.id, rawTaggedProfilesPut as string[])
        : { allowed: [] as string[] };
      const allowedSet = new Set(allowed);
      taggedProfiles = (rawTaggedProfilesPut as string[])
        .filter(id => id === user.id || allowedSet.has(id));
    }

    if (!postId) {
      return NextResponse.json({ error: 'Post ID is required' }, { status: 400 });
    }

    // Validate visibility when provided; when omitted, the existing value is
    // preserved (defaulting to 'public' would silently flip private posts).
    if (visibility !== undefined && !['public', 'private'].includes(visibility)) {
      return NextResponse.json({ error: 'Invalid visibility setting' }, { status: 400 });
    }

    // First, verify the post belongs to the authenticated user
    const { data: existingPost, error: fetchError } = await supabase
      .from('posts')
      .select('profile_id, sport_key, status, tags, caption, hashtags')
      .eq('id', postId)
      .single();

    if (fetchError || !existingPost) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    // Ownership or guardianship of the post's profile (Round C parity)
    if (!(await sessionMayManagePostContent(user.id, existingPost.profile_id))) {
      return NextResponse.json({ error: 'Unauthorized to edit this post' }, { status: 403 });
    }

    // The words that were not sent stay as they are (Dec 11 2026). The feed
    // switch on the activity page sends { postId, onFeed } alone; defaulting
    // the caption to '' and the hashtags to [] erased both on every flip.
    // A caption sent without hashtags still clears them, as before (the
    // draft page's autosave).
    const wordsSent = sentCaption !== undefined || sentHashtags !== undefined;
    const caption = wordsSent ? (sentCaption ?? '') : (existingPost.caption ?? '');
    const hashtags = wordsSent ? (sentHashtags ?? []) : (existingPost.hashtags ?? []);

    // Results-kept round (241): a person who untagged THEMSELVES stays untagged —
    // re-listing them never re-tags them (their marker is kept below) — and the
    // people on an OFFICIAL result are corrected by Edge Athlete support only.
    if (Array.isArray(taggedProfiles)) {
      const { data: markers } = await supabase.from('post_tags').select('tagged_profile_id').eq('post_id', postId).eq('status', 'removed');
      const removed = new Set(((markers ?? []) as { tagged_profile_id: string }[]).map(m => m.tagged_profile_id));
      taggedProfiles = taggedProfiles.filter(id => !removed.has(id));
      const before = new Set(Array.isArray(existingPost.tags) ? (existingPost.tags as string[]) : []);
      const changed = taggedProfiles.length !== before.size || taggedProfiles.some(id => !before.has(id));
      if (changed && (await resolveResultOrigin(supabase, { kind: 'post', id: postId })).official) {
        return NextResponse.json({ error: OFFICIAL_RESULT_REFUSAL, official: true }, { status: 409 });
      }
    }

    // Send-back resubmit (Wave 2, mig 129): saving an edit of a sent-back
    // post IS the resubmit — back to pending_approval, note cleared, and the
    // guardians re-belled below. No separate "resend" concept.
    const resubmitting = existingPost.status === 'changes_requested';

    // A managed athlete's edit of an already-published post follows the
    // Posts level like a new post (Dec 9 2026): at Together it waits for a
    // guardian again, at Heads up the guardians are told. Before, the words
    // of an approved post could be rewritten with nobody seeing.
    let editHeld = false;
    let editHeadsUp = false;
    {
      const sameList = (a: unknown, b: unknown) => JSON.stringify([...(Array.isArray(a) ? a : [])].sort()) === JSON.stringify([...(Array.isArray(b) ? b : [])].sort());
      const contentChanged = (existingPost.caption ?? '') !== (caption ?? '')
        || !sameList(existingPost.hashtags, hashtags)
        || (Array.isArray(taggedProfiles) && !sameList(existingPost.tags, taggedProfiles));
      const editorIsAthlete = user.id === existingPost.profile_id;
      if (existingPost.status === 'published' && editorIsAthlete && contentChanged) {
        const { data: own } = await supabase.from('profiles').select('supervision_state').eq('id', user.id).maybeSingle();
        const { editGoesBackForReview } = await import('@/lib/family/controls');
        if (editGoesBackForReview({ status: existingPost.status, editorIsAthlete, athleteManaged: own?.supervision_state === 'supervised', contentChanged })) {
          const { supervisedPostDecision } = await import('@/lib/family/controls-server');
          const decision = await supervisedPostDecision(supabase, user.id);
          editHeld = decision.hold;
          editHeadsUp = !decision.hold && decision.headsUp;
        }
      }
    }

    // Update the post
    const { data: updatedPost, error: updateError } = await supabase
      .from('posts')
      .update({
        caption: caption,
        ...(visibility !== undefined ? { visibility } : {}),
        // The feed switch (269): "Show on feed" / "Remove from feed" — not a
        // visibility change (Convention 39: an edit never changes visibility).
        ...(typeof body.onFeed === 'boolean' ? { on_feed: body.onFeed } : {}),
        hashtags: hashtags,
        updated_at: new Date().toISOString(),
        // tags = tagged people IDs. Only overwrite when the caller explicitly
        // sends taggedProfiles — EditPostModal doesn't, and defaulting to []
        // used to silently wipe every post's tagged people on edit.
        ...(Array.isArray(taggedProfiles) ? { tags: taggedProfiles } : {}),
        ...(resubmitting || editHeld ? { status: 'pending_approval', review_note: null } : {})
      })
      .eq('id', postId)
      .select()
      .single();

    if (updateError) {
      reportRouteError('[PUT] Post update error:', updateError);
      return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
    }

    if (editHeadsUp) {
      const { notifyGuardians, profileFirstName } = await import('@/lib/guardian-notify');
      const childName = await profileFirstName(supabase, existingPost.profile_id);
      await notifyGuardians(supabase, existingPost.profile_id, {
        type: 'post_heads_up',
        title: `${childName} edited a post`,
        actionUrl: `/athlete/${existingPost.profile_id}`,
        actorId: user.id,
        metadata: { post_id: postId, edited: true },
      });
    }
    if (resubmitting || editHeld) {
      // Best-effort, exclude the acting editor (a guardian editing on the
      // child's behalf shouldn't ring their own bell).
      const { notifyGuardians, profileFirstName } = await import('@/lib/guardian-notify');
      const childName = await profileFirstName(supabase, existingPost.profile_id);
      await notifyGuardians(supabase, existingPost.profile_id, {
        type: 'post_pending_approval',
        title: `${childName} updated a post for your review`,
        actionUrl: '/app/guardian/approvals',
        actorId: user.id,
        metadata: { post_id: postId, resubmitted: resubmitting, edited: editHeld },
      }, user.id);
    }

    // Reconcile post_tags with the new tagged-people list. This used to be
    // skipped entirely, leaving post_tags permanently stale after any edit.
    // Upsert takes the ON CONFLICT UPDATE path for existing rows — the
    // notify trigger is AFTER INSERT, so only genuinely NEW tags notify.
    // A co-post still waiting for the athlete (324) has no tag rows yet:
    // posts.tags holds the list and athlete_ok writes the rows.
    if (Array.isArray(taggedProfiles) && existingPost.status !== COPOST_PENDING) {
      try {
        if (taggedProfiles.length > 0) {
          await supabase
            .from('post_tags')
            .delete()
            .eq('post_id', postId)
            .neq('status', 'removed') // 241: a self-untag marker is never erased by an edit
            .not('tagged_profile_id', 'in', `(${taggedProfiles.join(',')})`);
          await supabase
            .from('post_tags')
            .upsert(taggedProfiles.map((taggedId: string) => ({
              post_id: postId,
              tagged_profile_id: taggedId,
              created_by_profile_id: user.id,
              status: 'active',
            })), { onConflict: 'post_id,tagged_profile_id' });
        } else {
          await supabase.from('post_tags').delete().eq('post_id', postId).neq('status', 'removed');
        }
      } catch (tagSyncError) {
        // Non-fatal: posts.tags (the read store) is already updated above.
        reportRouteError('[PUT] post_tags reconciliation failed:', tagSyncError);
      }
    }

    return NextResponse.json({
      success: true,
      post: updatedPost,
      resubmitted: resubmitting,
      message: 'Post updated successfully!'
    });

  } catch (error) {
    reportRouteError('Post update error:', error);

    if (error instanceof Response) {
      return error;
    }

    return NextResponse.json({ error: 'Failed to update post' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin();
    // Require authentication
    const user = await requireAuth(request);

    const { searchParams } = new URL(request.url);
    const postId = searchParams.get('postId');

    if (!postId) {
      return NextResponse.json({ error: 'Post ID is required' }, { status: 400 });
    }

    // First, verify the post belongs to the authenticated user
    const { data: post, error: fetchError } = await supabase
      .from('posts')
      .select('profile_id, group_post_id, sport_event_round_id, stats_data')
      .eq('id', postId)
      .single();

    if (fetchError || !post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    // Ownership or guardianship of the post's profile (Round C parity)
    if (!(await sessionMayManagePostContent(user.id, post.profile_id))) {
      return NextResponse.json({ error: 'Unauthorized to delete this post' }, { status: 403 });
    }

    // A REAL delete, asked for by name (Tom, Oct 2 2026: a for-fun result
    // may be deleted; official ones only hidden). Everything below this
    // block is the Sep 26 default — a result is HIDDEN — and stays the
    // answer to a bare DELETE, so a tab opened before the deploy can never
    // destroy what its confirm promised to keep.
    if (searchParams.get('mode') === 'delete') {
      const out = post.group_post_id
        ? await deleteRoundResult(supabase, post.group_post_id, post.profile_id)
        : await deleteResultPost(supabase, postId, post.profile_id);
      if (out.status === 'deleted') return NextResponse.json({ success: true, deleted: true, message: 'Deleted for good.' });
      if (out.status === 'refused') return NextResponse.json({ error: out.message }, { status: 409 }); // hardening-ok: crafted strings, see results/delete-rule.ts
      if (out.status === 'error') return NextResponse.json({ error: out.message }, { status: 500 }); // hardening-ok: crafted strings, see results/delete-server.ts
      if (out.status === 'forbidden') return NextResponse.json({ error: 'Unauthorized to delete this post' }, { status: 403 });
      // not_found (a round row already gone): the caller still owns THIS
      // post — plain post deletion proceeds below.
      if (post.group_post_id) {
        const orphan = await deletePostCascade(supabase, postId);
        if (!orphan.ok) return NextResponse.json({ error: orphan.error }, { status: 500 });
        return NextResponse.json({ success: true, deleted: true, message: 'Deleted for good.' });
      }
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    // A round's post IS the round (Tom's call, Aug 19): deleting it deletes
    // the whole round — group post, scores, mirrors — through the shared
    // cascade. Anything else would orphan a live round that keeps resolving
    // at /live and feeding stats. The post owner is the round creator by
    // construction, so the cascade's own authz check passes; if the round
    // row is somehow already gone (legacy orphan), fall through and delete
    // just the post.
    if (post.group_post_id) {
      // The cascade's own check requires the ROUND CREATOR — which is the
      // post's owner by construction. The session user was already verified
      // above (owner or guardian), so pass the owner id: a guardian deleting
      // their athlete's round must not trip the creator check.
      // Results-kept (241): a round with any score is hidden, never deleted.
      const roundResult = await deleteOrHideRound(supabase, post.group_post_id, post.profile_id);
      if (roundResult.status === 'deleted') {
        return NextResponse.json({ success: true, message: 'Round deleted successfully' });
      }
      if (roundResult.status === 'hidden') {
        return NextResponse.json({ success: true, hidden: true, message: HIDDEN_NOTICE });
      }
      if (roundResult.status === 'error') {
        return NextResponse.json({ error: roundResult.message }, { status: 500 }); // hardening-ok: crafted strings, see round-delete-server.ts
      }
      // not_found / forbidden → legacy orphan or mismatched creator: the
      // caller still owns THIS post, so plain post deletion proceeds.
    }

    // Results-kept (241): a RESULT post (an event post, a stat line — its dataset
    // row is keyed by the post) is hidden from the profile, never deleted.
    const { count: perfRows } = await supabase.from('athlete_performances').select('id', { count: 'exact', head: true }).eq('natural_key', naturalKey.post(postId));
    if (isResultPost(post as PostResultFacts, (perfRows ?? 0) > 0)) {
      const hid = await setResultHidden(supabase, { kind: 'post', id: postId }, true, post.profile_id);
      if (!hid.ok) return NextResponse.json({ error: hid.error }, { status: hid.status });
      return NextResponse.json({ success: true, hidden: true, message: HIDDEN_NOTICE });
    }

    const result = await deletePostCascade(supabase, postId);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: 'Post deleted successfully' });

  } catch (error) {
    reportRouteError('Post deletion error:', error);

    if (error instanceof Response) {
      return error;
    }

    return NextResponse.json({ error: 'Failed to delete post' }, { status: 500 });
  }
}