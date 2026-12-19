'use client';

import { useState, useRef, memo, createElement } from 'react';
import { puttingRuleOf } from '@/lib/golf/putting-rule';
import { likedFor, rememberLike } from '@/lib/likes/store';
import { useViewBeacon } from '@/hooks/useViewBeacon';
import { recordView } from '@/lib/views/client';
import { countLabel } from '@/lib/views/format';
import { format } from 'date-fns';
import { shortAgo } from '@/lib/time/short-ago';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { draftReviewHref } from '@/lib/drafts/list';
import { refreshDrafts } from '@/hooks/useDrafts';
import { contestChipLabel } from '@/lib/competitions/contest-attachments';
import type { PostSportEvent } from '@/lib/sport-events/feed';
import { useSharedRound } from '@/hooks/useSharedRound';
import LazyImage from './LazyImage';
import MediaTile from './media/MediaTile';
import VideoFrame from './media/VideoFrame';
import { useProcessingRefresh } from './media/useProcessingRefresh';
import MediaStatStrip from './media/MediaStatStrip';
import MediaLightbox from './media/MediaLightbox';
import { clampIndex, clickBelongsToSwipe, neighbourIndexes, swipeStep } from '@/lib/media/carousel';
import { useOnScreen } from '@/hooks/useOnScreen';
import { createPortal } from 'react-dom';
import { faUpRightAndDownLeftFromCenter } from '@/lib/icons/fa/up-right-and-down-left-from-center';
import { GolfMediaPlate } from './golf/GolfPostPanel';
import { buildStatHighlights } from '@/lib/sports/post-stat-highlights';
import { buildPostHeadline } from '@/lib/sports/post-headline';
import ConfirmModal from './ConfirmModal';
import CommentSection from './CommentSection';
import SharePostModal from './SharePostModal';
import { shareableKind } from '@/lib/play/share-card';
import { challengePrefillFor } from '@/lib/play/challenge-prefill';
import dynamic from 'next/dynamic';

// Play (244): the composer loads only when an owner taps "Challenge a friend".
const ChallengeComposer = dynamic(() => import('./play/ChallengeComposer'), { ssr: false });
import RepostModal from './RepostModal';
import QuotedPostEmbed, { type QuotedPost } from './QuotedPostEmbed';
import SportPostBody from './SportPostBody';
import { isAutoRoundCaption } from '@/lib/golf/round-caption';
import SharedRoundQuickView from './golf/SharedRoundQuickView';
import SharedRoundFullCard from './golf/SharedRoundFullCard';
import ScoreEntryModal from './golf/ScoreEntryModal';
import { getSportName, getSportIcon, getSportColor } from '@/lib/config/sports-config';
import { isActiveParticipant, isRoundLive } from '@/lib/golf/round-status';
import { startingHoleNumber } from '@/lib/golf/holes';
import { countPartnersWithScores } from '@/lib/golf/round-delete';
import { anyScoreRecorded, isResultPost } from '@/lib/results/kinds';
import { offersDelete } from '@/lib/results/delete-rule';
import { COPY } from '@/lib/copy';
import { useToast } from '@/components/Toast';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { useAuth } from '@/lib/auth';
import { FEATURE_FLAGS } from '@/lib/features';
import { COPOST_PENDING, coPostByline, firstNameOf } from '@/lib/family/copost';
import { guardianWord, useMyGuardians } from '@/components/family/useMyGuardians';
import WorkoutPostCard from './workouts/WorkoutPostCard';
import ActivityPostCard from './activities/ActivityPostCard';
import { getHandle } from '@/lib/profile-display';
import PostOwnerMenu from '@/components/PostOwnerMenu';
import StatPlate from '@/components/posts/StatPlate';
import type { StatPlateData } from '@/lib/posts/attachment';
import ActionMenu from '@/components/ActionMenu';
import ReportSheet from '@/components/tickets/ReportSheet';
import type { CompleteGolfScorecard } from '@/types/group-posts';
import type { GolfRound } from '@/types/golf';
import FaIcon from '@/components/FaIcon';
import { faBolt } from '@/lib/icons/fa/bolt';
import { faBookmark } from '@/lib/icons/fa/bookmark';
import { faCalendarDay } from '@/lib/icons/fa/calendar-day';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faCircleMinus } from '@/lib/icons/fa/circle-minus';
import { faCommentRegular } from '@/lib/icons/fa/comment-regular';
import { faDumbbell } from '@/lib/icons/fa/dumbbell';
import { faEyeRegular } from '@/lib/icons/fa/eye-regular';
import { faEyeSlash } from '@/lib/icons/fa/eye-slash';
import { faFlagCheckered } from '@/lib/icons/fa/flag-checkered';
import { faHeart } from '@/lib/icons/fa/heart';
import { faHeartRegular } from '@/lib/icons/fa/heart-regular';
import { faBookmarkRegular } from '@/lib/icons/fa/bookmark-regular';
const LikersModal = dynamic(() => import('./posts/LikersModal'), { ssr: false });
import { faHourglassHalf } from '@/lib/icons/fa/hourglass-half';
import { faLock } from '@/lib/icons/fa/lock';
import { faPenToSquare } from '@/lib/icons/fa/pen-to-square';
import { faRetweet } from '@/lib/icons/fa/retweet';
import { faRotateLeft } from '@/lib/icons/fa/rotate-left';
import { faShareFromSquareRegular } from '@/lib/icons/fa/share-from-square-regular';
import { faThumbtack } from '@/lib/icons/fa/thumbtack';
import { faTrophy } from '@/lib/icons/fa/trophy';
import { faUserShield } from '@/lib/icons/fa/user-shield';
import { faFlag } from '@/lib/icons/fa/flag';

interface PostMedia {
  id: string;
  media_url: string;
  media_type: 'image' | 'video';
  thumbnail_url?: string | null;
  /** The stored ThumbHash (261) — painted under the picture while it loads. */
  blur_hash?: string | null;
  /** 261 / PR 8: the video's codec, and whether the worker still owes the playable file. */
  codec?: string | null;
  processing?: boolean;
  display_order: number;
}

interface Profile {
  id: string;
  first_name: string | null;
  middle_name?: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle?: string | null;
}

interface TaggedProfile {
  id: string;
  first_name: string | null;
  middle_name?: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle?: string | null;
}

interface Post {
  id: string;
  caption: string | null;
  sport_key: string | null;
  stats_data: Record<string, unknown> | null;
  visibility: string;
  created_at: string;
  likes_count: number;
  comments_count: number;
  saves_count?: number;
  /** Impact (252): people who saw the post / played its video, one per person per day. Absent pre-252. */
  views_count?: number;
  plays_count?: number;
  profile: Profile;
  /** Attribution (090): the human author when a guardian posted on behalf of
   *  this profile. Null/absent for self-authored posts. */
  created_by?: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
    handle: string | null;
    /** Co-posting (Phase 3): 'guardian' / 'viewer' when the author is the
     *  profile's family; null for anyone else (an event host's result). */
    family_role?: 'guardian' | 'viewer' | null;
  } | null;
  /** Approval pipeline (051/129): 'published' | 'pending_approval' |
   *  'rejected' | 'changes_requested'; 'draft' (253) — recorded, not yet
   *  posted. Non-published posts only ever reach their own author (or a
   *  guardian via the single-post gate; a draft also its round's players),
   *  so the banners below need no viewer check. */
  status?: string;
  /** The round this post is the card of (a result — see results/kinds.ts). */
  group_post_id?: string | null;
  /** Guardian send-back note (129) — only non-null while changes_requested. */
  review_note?: string | null;
  media: PostMedia[];
  likes?: { profile_id: string }[];
  saved_posts?: { profile_id: string }[];
  is_pinned?: boolean;
  tags?: string[];
  hashtags?: string[];
  golf_round?: GolfRound;
  tagged_profiles?: TaggedProfile[];
  group_scorecard?: CompleteGolfScorecard; // Shared round scorecard
  shared_post_id?: string | null; // Repost: the quoted original's id
  shared_post?: QuotedPost | null; // Gated server-side; null = unavailable to this viewer
  reposts_count?: number;
  post_category?: string | null; // Cross-cutting category (077): 'training'
  /** Calendar-event link (134): guardian-confirmed attach from the batch
   *  upload. Null/absent for the overwhelming majority of posts. */
  event_id?: string | null;
  event?: { id: string; title: string; starts_at: string } | null;
  /** Contest link (181): the contest this post's round was counted into —
   *  written by the golf sync only. The chip opens /event/[id]. */
  contest_id?: string | null;
  contest?: { id: string; round: string | null; competition_name: string } | null;
  /** Events program (203): the event this post belongs to — one post per
   *  round through announced → live → results. The chip opens /events/[id]. */
  sport_event_round_id?: string | null;
  sport_event?: PostSportEvent | null;
  /** The attached activity's stat plate (321): read from the source on every
   *  read; null when nothing is attached or the source is hidden or gone. */
  attached_plate?: StatPlateData | null;
  /** The post's one location, as shown beside the time (321). */
  location?: string | null;
}

// Module scope, so the component identity is stable across renders.
// getSportIcon is a registry lookup and its result is already stable, but a
// capitalized local used as a JSX tag is indistinguishable from an
// inline-defined component — to the linter, and to React's reconciler if that
// lookup ever stopped being stable.
function SportGlyph({ sportKey, color }: { sportKey: string; color: string }) {
  // createElement, not <Icon />: getSportIcon returns a component from a
  // registry, and binding it to a capitalized local to use as a JSX tag is
  // exactly the shape react-hooks/static-components exists to catch. This
  // creates an ELEMENT from an existing component rather than a component.
  return createElement(getSportIcon(sportKey), { size: 14, style: { color } });
}

/** The optimizer hint for a post's media, shared by the shown photo and the ones held ready: the SAME hint is what
 *  makes the held copy the one the swipe shows. */
const POST_MEDIA_SIZES = '(max-width: 640px) 100vw, 600px';
/** Inside the post window the photo is drawn wider on a large screen (the window is up to 896 px): a 600 px
 *  picture stretched there read soft. A phone asks for the same picture as the feed did. */
const POST_WINDOW_MEDIA_SIZES = '(max-width: 640px) 100vw, 900px';

/** The card's post row — exported for a PREVIEW built on the screen (the workout's preview step, Training fixes PR 4). */
export type PostCardPost = Post;

interface PostCardProps {
  post: Post;
  currentUserId?: string;
  /** `nextLiked` is the card's intent (the heart it just showed) — a parent
   *  never re-derives it, it only reconciles with the server's answer. */
  onLike?: (postId: string, nextLiked?: boolean) => void;
  onComment?: (postId: string) => void;
  /** `mode: 'delete'` asks for a REAL delete of a result (Oct 2026); without
   *  it the server hides a result and deletes an ordinary post. */
  onDelete?: (postId: string, mode?: 'delete') => void;
  /** The card's own round was deleted from inside it (the live card's Delete). */
  onRemoved?: (postId: string) => void;
  onEdit?: (postId: string) => void;
  onCommentCountChange?: (postId: string, newCount: number) => void;
  showActions?: boolean;
  /** Feed passes this to prepend the created repost. */
  onReposted?: (post: unknown) => void;
  /** Drafts (253): the owner posted this draft from the card. */
  onPosted?: (postId: string) => void;
  /** Drafts (253): rendered ON the review screen — no link to itself. */
  inReview?: boolean;
  /** The composer's preview (Nov 26 2026): the post does not exist yet, so the owner's "…" menu (pin, edit, delete) is not drawn. */
  preview?: boolean;
  /** One-shot: open the viewer's own score entry once the shared-round
   *  scorecard is available (resume-banner deep link). */
  /** The feed (Dec 18 2026): a tap on the post's photo or on its stats block opens the post window, on the photo
   *  that was tapped. ONE way in for every kind of post. Must be stable (the card is memoized). */
  onOpen?: (postId: string, mediaIndex: number) => void;
  /** Inside the post window: a tap on the photo opens it full screen in the app's viewer. */
  mediaViewer?: boolean;
  /** The photo the card starts on (the one tapped in the feed). */
  initialMediaIndex?: number;
}

function PostCard({
  post,
  currentUserId,
  onLike,
  onComment,
  onDelete,
  onRemoved,
  onEdit,
  onCommentCountChange,
  showActions = true,
  onReposted,
  onPosted,
  inReview = false,
  preview = false,
  onOpen,
  mediaViewer = false,
  initialMediaIndex,
}: PostCardProps) {
  const router = useRouter();
  // PR 8: while the worker still owes a fresh post's playable file, the card
  // asks for itself and swaps in the server's media when it is ready.
  const [refreshedMedia, setRefreshedMedia] = useState<PostMedia[] | null>(null);
  useProcessingRefresh(post.id, post.media, post.created_at, setRefreshedMedia);
  const shownMedia = refreshedMedia ?? post.media;
  // Round H acting-as honesty: likes/saves stay FIRST-PERSON on purpose
  // (Round C scope fence) — while a guardian is "posting as" a child these
  // controls are disabled instead of silently acting as the guardian.
  const { activeProfile } = useAuth();
  const actingAs = !!activeProfile;
  // Family console v2 (Phase 3): the athlete's own cards name their guardian,
  // and a guardian's co-post waits here for the athlete's answer.
  const familyV2 = FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
  const myGuardians = useMyGuardians();
  const [coPostAnswer, setCoPostAnswer] = useState<'ok' | 'declined' | null>(null);
  const [coPostBusy, setCoPostBusy] = useState(false);
  const coPostWaiting = post.status === COPOST_PENDING && coPostAnswer === null;
  const coPostAuthor = firstNameOf(post.created_by, 'Your guardian');
  const answerCoPost = async (accept: boolean) => {
    if (coPostBusy) return;
    setCoPostBusy(true);
    try {
      const res = await fetch('/api/posts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.id, action: accept ? 'athlete_ok' : 'athlete_decline' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError('Could not save your answer', typeof body.error === 'string' ? body.error : 'Please try again.');
        return;
      }
      setCoPostAnswer(accept ? 'ok' : 'declined');
    } catch {
      showError('Could not save your answer', 'Please try again.');
    } finally {
      setCoPostBusy(false);
    }
  };
  const [currentMediaIndex, setCurrentMediaIndex] = useState(() => clampIndex(initialMediaIndex, post.media?.length ?? 0));
  // The carousel holds its neighbours ready (carousel.ts): the next photo once the card is on screen, the previous
  // one too once the person has moved. `mediaMoved` is that "has moved".
  const [mediaMoved, setMediaMoved] = useState(false);
  // The full-screen viewer, inside the post window only.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // The tab's liked truth first, the row second (src/lib/likes/store.ts):
  // a refetch that resolved nobody cannot empty a heart this tab filled.
  const [isLiked, setIsLiked] = useState(likedFor(post.id, post.likes, currentUserId));
  const [isSaved, setIsSaved] = useState(
    post.saved_posts?.some(save => save.profile_id === currentUserId) || false
  );
  const [localLikesCount, setLocalLikesCount] = useState(post.likes_count);
  const [localCommentsCount, setLocalCommentsCount] = useState(post.comments_count);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isPinned, setIsPinned] = useState(post.is_pinned || false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [showFullScorecard, setShowFullScorecard] = useState(false);
  const [showScoreEntry, setShowScoreEntry] = useState(false);
  const [showRepostModal, setShowRepostModal] = useState(false);
  const [localRepostsCount, setLocalRepostsCount] = useState(post.reposts_count ?? 0);

  // What the Repost modal quotes: the card itself, or — when the card IS a
  // repost — its original (client-side root-collapse for the preview; the
  // server re-collapses authoritatively). A repost with an unavailable
  // original can't be reposted (the server would 404 the invisible root).
  const repostTarget: QuotedPost | null = post.shared_post_id
    ? post.shared_post ?? null
    : {
        id: post.id,
        caption: post.caption,
        created_at: post.created_at,
        profile: post.profile,
        media: (post.media || []).map(m => ({ media_url: m.media_url, media_type: m.media_type })),
      };
  const canRepost = !!currentUserId && !!repostTarget;

  // Shared-round live state (the live-scoring seam). Seeds from the scorecard
  // the feed loaded; subscribes to Realtime while the full card or score entry
  // is open — or while the round is actually LIVE, so the feed card itself
  // streams scores like a sports-app ticker (bounded: only live rounds hold a
  // channel). refreshScorecard() updates it imperatively right after you save.
  const [liveEnabled, setLiveEnabled] = useState(() =>
    post.group_scorecard ? isRoundLive(post.group_scorecard.group_post) : false
  );
  const { scorecard: groupScorecard, refresh: refreshScorecard, stale: scorecardStale } = useSharedRound({
    groupPostId: post.group_scorecard?.group_post.id ?? null,
    postId: post.id,
    initialScorecard: post.group_scorecard ?? null,
    enabled: showFullScorecard || showScoreEntry || liveEnabled,
  });
  // Recompute liveness from the hook's own (streamed) state every render —
  // a streamed FINAL flip or the hook's minute tick expires the badge AND
  // closes the channel. Deliberately NO dep array: the tick re-renders
  // without changing groupScorecard's identity, and time-based expiry must
  // still be re-evaluated. The functional setState bails on equality, so
  // this cannot loop.
  // Evaluated during render rather than in a dep-less effect: it runs on every
  // render either way (which is the point — the hook's minute tick re-renders
  // without changing groupScorecard's identity, and time-based expiry must
  // still be re-evaluated), and the equality guard means it cannot loop.
  {
    const next = groupScorecard ? isRoundLive(groupScorecard.group_post) : false;
    if (liveEnabled !== next) setLiveEnabled(next);
  }
  const [scoreEntryParticipantId, setScoreEntryParticipantId] = useState<string | null>(null);
  // The hole a player switch carries over (Nov 19 2026); null = resume at the first unscored hole.
  const [scoreEntryHole, setScoreEntryHole] = useState<number | null>(null);
  const [commentSectionOpen, setCommentSectionOpen] = useState(false);

  // Resume-banner deep link: open the viewer's own score entry once, as soon
  const [showShareModal, setShowShareModal] = useState(false);
  // Who liked: opened by a tap on the like count.
  const [likersOpen, setLikersOpen] = useState(false);
  const [challengeOpen, setChallengeOpen] = useState(false);

  // The one number the post is "about", for the strip over the lead media.
  // Null when there is nothing worth overlaying — an empty strip on someone's
  // photo is worse than no strip.
  const postHeadline = buildPostHeadline(post.sport_key, {
    golfRound: post.golf_round,
    statsData: post.stats_data,
    groupScorecard: post.group_scorecard,
    viewerId: currentUserId,
  });
  // A golf round's post (after-the-round spec, Dec 10 2026 — D4) wears the
  // mechanical dialect: the card is an `.ea-mech` scope (the house tokens are
  // re-pointed inside it, so the shared header, actions and comments follow),
  // the lead media carries the course and the owner's score, and the round
  // panel lists the players. An event's golf post keeps the event's own cards.
  const isGolfPost = post.sport_key === 'golf' && !post.sport_event;
  const golfHighlights = isGolfPost
    ? buildStatHighlights({
        sportKey: 'golf',
        statsData: post.stats_data,
        golfRound: post.golf_round,
        groupScorecard: (groupScorecard ?? post.group_scorecard ?? null) as Record<string, unknown> | null,
        viewerId: currentUserId,
        author: post.profile,
      })
    : null;
  // R2: the "with" line is dropped when everyone it names is a player listed
  // in the round panel (each name there links to the profile). A tag on
  // someone who did not play keeps the line: nothing a post says goes missing.
  const golfPlayerIds = new Set((golfHighlights?.players ?? []).map(p => p.profileId).filter(Boolean));
  const withLineInPanel = !!golfHighlights && (post.tagged_profiles ?? []).every(t => golfPlayerIds.has(t.id));
  // A shared workout: its media leads the card at 16 by 9 with a counter (the workout card's change note, Dec 9 2026).
  const isWorkoutPost = post.stats_data?.type === 'workout_session';
  const commentSectionRef = useRef<HTMLDivElement>(null);
  // Impact (252): half on screen for a second = one view (per person per day,
  // decided server-side); never the author's own looks, never while acting as.
  const cardRef = useRef<HTMLDivElement>(null);
  // A draft (253) is not a post yet: no view counts, no like / comment /
  // share / save row — it is reviewed, then posted.
  // Posting from the card (PR 1's door; PR 2's review screen is the fuller
  // one): the owner's explicit tap — PATCH action 'post' → the one writer.
  const [postedNowId, setPostedNowId] = useState<string | null>(null);
  const [postBusy, setPostBusy] = useState(false);
  const isDraft = post.status === 'draft' && postedNowId !== post.id;
  useViewBeacon(cardRef, { postId: post.id, enabled: !actingAs && !isDraft && currentUserId !== post.profile.id });
  // The carousel's neighbours wait for the card to be on screen (or close): a feed of cards nobody reached fetches nothing extra.
  const mediaOnScreen = useOnScreen(cardRef, (post.media?.length ?? 0) > 1);
  const playedRef = useRef(false);

  // Re-sync the optimistic local state when the post prop itself changes (a
  // feed refetch, say). Adjusting state DURING RENDER rather than in an effect
  // is the pattern React documents for this: it re-runs the component before
  // committing, so the stale values never paint.
  //
  // Each field is compared and applied INDEPENDENTLY, exactly as the six
  // separate effects this replaces behaved. Collapsing them into one "if
  // anything changed, reset everything" block would discard an in-flight
  // optimistic like whenever an unrelated field (a comment count, say)
  // refetched.
  const [synced, setSynced] = useState({
    likes: post.likes,
    savedPosts: post.saved_posts,
    likesCount: post.likes_count,
    commentsCount: post.comments_count,
    pinned: post.is_pinned,
    userId: currentUserId,
  });
  if (
    synced.likes !== post.likes ||
    synced.savedPosts !== post.saved_posts ||
    synced.likesCount !== post.likes_count ||
    synced.commentsCount !== post.comments_count ||
    synced.pinned !== post.is_pinned ||
    synced.userId !== currentUserId
  ) {
    if (synced.likes !== post.likes || synced.userId !== currentUserId) {
      setIsLiked(likedFor(post.id, post.likes, currentUserId));
    }
    if (synced.savedPosts !== post.saved_posts || synced.userId !== currentUserId) {
      setIsSaved(post.saved_posts?.some(save => save.profile_id === currentUserId) || false);
    }
    if (synced.likesCount !== post.likes_count) setLocalLikesCount(post.likes_count);
    if (synced.commentsCount !== post.comments_count) setLocalCommentsCount(post.comments_count);
    if (synced.pinned !== post.is_pinned) setIsPinned(post.is_pinned || false);
    setSynced({
      likes: post.likes,
      savedPosts: post.saved_posts,
      likesCount: post.likes_count,
      commentsCount: post.comments_count,
      pinned: post.is_pinned,
      userId: currentUserId,
    });
  }

  const displayName = formatDisplayName(
    post.profile.first_name,
    null,  // Don't include middle name in display
    post.profile.last_name,
    post.profile.full_name
  );

  // Compact on purpose (Just now · 5m · 3h · 2d · Oct 9): the long form
  // truncated the sport label on a phone. The full time is the title.
  const timeAgo = shortAgo(post.created_at);
  const timeFull = format(new Date(post.created_at), 'PPpp');

  // Chip identity: a 'training' CATEGORY post (077) wears the Training chip
  // regardless of sport_key (backfilled rows carry sport_key='general' —
  // sports-config keeps its string-keyed 'training' display entries for
  // exactly this).
  const chipKey = post.post_category === 'training' ? 'training' : post.sport_key;
  const sportColor = chipKey ? getSportColor(chipKey) : '#6B7280';

  const handleLike = () => {
    if (actingAs) return;
    if (onLike) {
      // Optimistic heart AND count — waiting on the server made the number
      // visibly pop a beat after the heart filled. Server response via props
      // remains the source of truth and corrects any drift.
      setLocalLikesCount(prev => Math.max(0, prev + (isLiked ? -1 : 1)));
      setIsLiked(!isLiked);
      rememberLike(post.id, !isLiked);

      // Call parent handler which will update with actual count from server
      onLike(post.id, !isLiked);
    }
  };

  const handleComment = () => {
    setCommentSectionOpen(true);
    requestAnimationFrame(() => {
      commentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    if (onComment) {
      onComment(post.id);
    }
  };

  const handleCommentCountChange = (newCount: number) => {
    setLocalCommentsCount(newCount);
    if (onCommentCountChange) {
      onCommentCountChange(post.id, newCount);
    }
  };

  const handleSave = async () => {
    if (!currentUserId || actingAs) return;

    // Optimistic update
    setIsSaved(!isSaved);

    try {
      const response = await fetch('/api/posts/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.id })
      });

      const data = await response.json();

      if (!response.ok) {
        // Revert on error
        setIsSaved(isSaved);
        return;
      }

      // Update state from server (the saves count is not rendered here)
      setIsSaved(data.isSaved);
    } catch (e) {
      console.error('Failed to toggle saved post:', e);
      // Revert on error
      setIsSaved(isSaved);
    }
  };

  // Pin/unpin to the profile's Featured row. Optimistic like handleSave;
  // the cap error (max pins) renders inline under the header — this codebase
  // has no global toast surface reachable from an embedded card.
  const handleTogglePin = async () => {
    if (!currentUserId || pinBusy) return;
    const next = !isPinned;
    setIsPinned(next);
    setPinBusy(true);
    setPinError(null);

    try {
      const response = await fetch('/api/posts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ postId: post.id, action: next ? 'pin' : 'unpin' })
      });
      const data = await response.json();
      if (!response.ok) {
        setIsPinned(!next);
        setPinError(data.error || 'Failed to update pin');
        setTimeout(() => setPinError(null), 5000);
      }
    } catch (e) {
      console.error('Failed to toggle pin:', e);
      setIsPinned(!next);
      setPinError('Failed to update pin');
      setTimeout(() => setPinError(null), 5000);
    } finally {
      setPinBusy(false);
    }
  };

  // Play (244): a public result (a golf round, a stat line) shares its CARD —
  // /r/<id> unfurls with the 1200×630 image and opens signed out; the page
  // itself falls back to the in-app link when the author is not public.
  const resultCard = shareableKind({ visibility: post.visibility, status: post.status ?? null, stats_data: post.stats_data, has_round: !!post.golf_round });
  const shareUrl = typeof window !== 'undefined'
    ? resultCard
      ? `${window.location.origin}/r/${post.id}`
      : `${window.location.origin}/athlete/${post.profile.id}?post=${post.id}`
    : '';

  const handleShare = () => {
    setShowShareModal(true);
  };

  const handleDeleteClick = () => {
    setDeleteForGood(false);
    setShowDeleteConfirm(true);
  };
  // The REAL delete of a result (Oct 2026) — its own confirm, its own words.
  const [deleteForGood, setDeleteForGood] = useState(false);
  const handleDeleteForGoodClick = () => {
    setDeleteForGood(true);
    setShowDeleteConfirm(true);
  };
  // The live card's own Delete removed the round under this card.
  const [roundGone, setRoundGone] = useState(false);

  // Results-kept round (241): a round anyone has scored, an event post or a stat
  // line is HIDDEN from the profile by the server, never deleted — say so here.
  const hidesInstead = post.group_scorecard
    ? anyScoreRecorded(post.group_scorecard.participants) || !!post.sport_event_round_id
    : isResultPost({ group_post_id: post.group_post_id ?? null, sport_event_round_id: post.sport_event_round_id ?? null, stats_data: post.stats_data });

  // Hidden from the profile (241): only its owner is ever sent one, and only
  // on their own profile. The card says so and carries the way back — it used
  // to look published and offer a Hide that did nothing (Tom, Oct 2026).
  const { showError } = useToast();
  const [shownAgainId, setShownAgainId] = useState<string | null>(null);
  const [showBusy, setShowBusy] = useState(false);
  const isProfileHidden = post.status === 'profile_hidden' && shownAgainId !== post.id;
  const handlePostDraft = async () => {
    if (postBusy) return;
    setPostBusy(true);
    try {
      const res = await fetch('/api/posts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.id, action: 'post' }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError('Could not post it', typeof body.error === 'string' ? body.error : 'Please try again.');
        return;
      }
      setPostedNowId(post.id);
      void refreshDrafts();
      onPosted?.(post.id);
      router.refresh();
    } catch {
      showError('Could not post it', 'Please try again.');
    } finally {
      setPostBusy(false);
    }
  };
  const handleShowOnProfile = async () => {
    if (showBusy) return;
    setShowBusy(true);
    try {
      const res = await fetch('/api/results/visibility', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'post', id: post.id, hidden: false }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError('Could not show it', typeof body.error === 'string' ? body.error : 'Please try again.');
        return;
      }
      setShownAgainId(post.id);
    } catch {
      showError('Could not show it', 'Please try again.');
    } finally {
      setShowBusy(false);
    }
  };

  // A round still being played has recorded nothing: there is nothing to
  // hide, only a round to discard (the live card carries that Delete).
  const roundUnfinished = !!post.group_scorecard && post.group_scorecard.group_post.status !== 'completed' && post.group_scorecard.group_post.status !== 'cancelled';
  // Both doors on a finished for-fun result: Hide (keeps counting, undoable)
  // and Delete for good. The server has the last word on "official".
  const offersHide = hidesInstead && !roundUnfinished;
  const offersDeleteForGood = hidesInstead && offersDelete({ eventRound: !!post.sport_event_round_id, contestLinked: !!post.contest_id });

  const handleDeleteConfirm = () => {
    if (onDelete) {
      onDelete(post.id, deleteForGood ? 'delete' : undefined);
    }
    setShowDeleteConfirm(false);
  };

  const handleDeleteCancel = () => {
    setShowDeleteConfirm(false);
  };

  const isOwner = currentUserId === post.profile.id;
  // Written by someone else onto this profile: a guardian's co-post.
  const coPostByGuardian = !!post.created_by && post.created_by.id !== post.profile.id;
  const challengePrefill = isOwner ? challengePrefillFor(post) : null;
  const [reportOpen, setReportOpen] = useState(false);

  const nextMedia = () => {
    if (post.media.length > 1) {
      setMediaMoved(true);
      setCurrentMediaIndex((prev) => (prev + 1) % post.media.length);
    }
  };

  // Touch swipe for the media carousel (mobile has no hover/arrow affordance)
  const touchStartX = useRef<number | null>(null);
  // When the last swipe ended: the click the browser may send after it belongs to the swipe, it opens nothing.
  const lastSwipeAt = useRef<number | null>(null);
  const handleMediaTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };
  const handleMediaTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    const step = swipeStep(deltaX);
    if (step === 0) return; // a tap or a small drag
    // The event's own clock (the same timeline as performance.now(), which the tap reads).
    lastSwipeAt.current = e.timeStamp;
    if (step > 0) nextMedia();
    else prevMedia();
  };

  const prevMedia = () => {
    if (post.media.length > 1) {
      setMediaMoved(true);
      setCurrentMediaIndex((prev) => (prev - 1 + post.media.length) % post.media.length);
    }
  };

  // ONE way into a post (Dec 18 2026, Tom): in the feed a tap on the photo or on the stats block opens the post
  // window; inside the window a tap on the photo opens it full screen. A draft and the composer's preview open nothing.
  const canOpen = !!onOpen && !preview && !isDraft;
  const tapMedia = (index: number) => {
    if (clickBelongsToSwipe(lastSwipeAt.current, performance.now())) return;
    if (canOpen) onOpen?.(post.id, index);
    else if (mediaViewer) setViewerIndex(index);
  };
  const mediaTappable = canOpen || mediaViewer;
  const mediaSizes = mediaViewer ? POST_WINDOW_MEDIA_SIZES : POST_MEDIA_SIZES;
  // The stats block's tap. Anything with a job of its own inside it keeps that job ("Sets", a link, a name), and a
  // click that React bubbles up from a portal (a viewer opened from inside the block) is not a tap on the block.
  const openFromStats = canOpen
    ? (e: React.MouseEvent<HTMLElement>) => {
        const target = e.target as Element | null;
        if (!target || !e.currentTarget.contains(target)) return;
        const own = target.closest('a, button, input, select, textarea, label, summary, video, [role="button"], [role="dialog"], [data-post-open-skip]');
        if (own && own !== e.currentTarget && e.currentTarget.contains(own)) return;
        // Selecting text is not a tap.
        if (typeof window !== 'undefined' && (window.getSelection()?.toString() ?? '') !== '') return;
        onOpen?.(post.id, currentMediaIndex);
      }
    : undefined;

  // "Not this one": the post is gone from the athlete's lists at once.
  if (coPostAnswer === 'declined') {
    return (
      <div className="ea-surface mb-6 rounded-lg px-4 py-3 text-sm text-secondary" role="status" data-copost-declined="">
        You said not this one. {coPostAuthor} has been told, and nobody else saw it.
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      data-testid="post-card"
      className={`bg-surface rounded-lg shadow-md border-2 border-border-strong overflow-hidden mb-6${isGolfPost ? ' ea-mech ea-post-golf' : ''}${roundGone ? ' hidden' : ''}`}
      data-post-dialect={isGolfPost ? 'mech' : undefined}
    >
      {/* Drafts (253): recorded, not posted. The owner reviews and posts it
          from Drafts; a playing partner sees it on the live page. A round
          still in progress says so — Finish comes first. */}
      {isDraft && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-center gap-2" data-post-draft={roundUnfinished ? 'in-progress' : 'draft'}>
          <FaIcon icon={faPenToSquare} />
          <span className="min-w-0">{roundUnfinished ? COPY.FORMS.DRAFT_IN_PROGRESS_BANNER : COPY.FORMS.DRAFT_BANNER}</span>
          {isOwner && !roundUnfinished && !actingAs && (
            <span className="ml-auto shrink-0 flex items-center gap-3">
              {!inReview && (
                <Link
                  href={draftReviewHref(post.id)}
                  data-post-review-draft=""
                  className="font-semibold text-brand-fg hover:text-brand-fg-strong min-h-[44px] -my-2 px-1 flex items-center"
                >
                  {COPY.FORMS.REVIEW_DRAFT_LABEL}
                </Link>
              )}
              <button
                type="button"
                onClick={() => void handlePostDraft()}
                disabled={postBusy}
                data-post-draft-post=""
                className="font-semibold text-brand-fg hover:text-brand-fg-strong min-h-[44px] -my-2 px-1 disabled:opacity-60"
              >
                {postBusy ? 'Posting…' : COPY.FORMS.POST_DRAFT_LABEL}
              </button>
            </span>
          )}
        </div>
      )}
      {/* Co-posting (324, design screen 12): a guardian wrote this for the
          athlete's profile and it waits for the athlete's answer. Only the
          athlete is ever served the row. */}
      {coPostWaiting && (
        <div className="border-b border-border bg-brand-soft px-4 py-3" data-copost-request="">
          <p className="text-sm font-semibold text-primary">{coPostAuthor} wants to post with you</p>
          <p className="text-xs text-secondary">Goes on your profile. Nobody else sees it until you say OK.</p>
          {currentUserId === post.profile.id && (
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={coPostBusy}
                onClick={() => void answerCoPost(false)}
                className="ea-interactive min-h-[44px] flex-1 rounded-xl border border-border bg-surface px-3 text-sm font-semibold text-secondary disabled:opacity-60"
                data-copost-decline=""
              >
                Not this one
              </button>
              <button
                type="button"
                disabled={coPostBusy}
                onClick={() => void answerCoPost(true)}
                className="ea-interactive min-h-[44px] flex-1 rounded-xl bg-brand px-3 text-sm font-bold text-inverse disabled:opacity-60"
                data-copost-ok=""
              >
                OK, post it
              </button>
            </div>
          )}
        </div>
      )}
      {coPostAnswer === 'ok' && (
        <div className="px-4 py-2 bg-surface-sunken border-b border-border text-xs font-medium text-secondary" role="status" data-copost-posted="">
          Posted. {coPostAuthor} has been told.
        </div>
      )}
      {/* Round D: a held/rejected post is visible to its author — say what
          state it's in instead of letting it look published. */}
      {post.status === 'pending_approval' && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-center gap-2" data-post-waiting="">
          <FaIcon icon={faHourglassHalf} />
          {familyV2
            ? <>Waiting for {guardianWord(myGuardians)}&apos;s OK. Not visible to anyone else yet.</>
            : <>Waiting for a guardian&apos;s OK — not visible to anyone else yet.</>}
        </div>
      )}
      {/* Spec 2 (223): hidden by moderation — the author still sees it, with the reason it is gone for everyone else. */}
      {post.status === 'hidden' && (
        <div className="px-4 py-2 bg-surface-sunken border-b border-border text-xs font-medium text-tertiary flex items-center gap-2" data-post-hidden="">
          <FaIcon icon={faEyeSlash} />
          Hidden while a report is reviewed — not visible to anyone else. Check Settings → Support.
        </div>
      )}
      {isProfileHidden && (
        <div className="px-4 py-2 bg-surface-sunken border-b border-border text-xs font-medium text-tertiary flex items-center gap-2" data-post-profile-hidden="">
          <FaIcon icon={faEyeSlash} />
          <span className="min-w-0">{COPY.FORMS.PROFILE_HIDDEN_BANNER}</span>
          {isOwner && (
            <button
              type="button"
              onClick={() => void handleShowOnProfile()}
              disabled={showBusy}
              data-post-show-again=""
              className="ml-auto shrink-0 font-semibold text-brand-fg hover:text-brand-fg-strong min-h-[44px] -my-2 px-1 disabled:opacity-60"
            >
              {showBusy ? 'Showing…' : COPY.FORMS.SHOW_RESULT_LABEL}
            </button>
          )}
        </div>
      )}
      {/* Whose "no" it was (Dec 8 2026): a guardian's post the ATHLETE turned
          down stays "You said not this one" after a reload; the athlete's own
          post a guardian did not approve names the guardian and offers Delete. */}
      {post.status === 'rejected' && (
        <div className="px-4 py-2 bg-surface-sunken border-b border-border text-xs font-medium text-tertiary flex items-center gap-2" data-post-rejected={isOwner && coPostByGuardian ? 'by-athlete' : 'by-guardian'}>
          <FaIcon icon={faCircleMinus} />
          <span className="min-w-0 flex-1">
            {isOwner && coPostByGuardian
              ? <>You said not this one. Nobody else saw it.</>
              : isOwner && familyV2
                ? <>Not approved by {guardianWord(myGuardians)}. Not visible to anyone else.</>
                : <>Not approved by a guardian — not visible to anyone else.</>}
          </span>
          {isOwner && !coPostByGuardian && onDelete && (
            <button type="button" onClick={handleDeleteClick} data-post-rejected-delete="" className="shrink-0 font-semibold text-brand-fg min-h-[44px] -my-2 px-1">
              Delete
            </button>
          )}
        </div>
      )}
      {/* Send-back (129): the guardian asked for edits — saving an edit IS
          the resubmit, so the CTA is just the existing edit modal. */}
      {post.status === 'changes_requested' && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs font-medium text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <FaIcon icon={faRotateLeft} />
            {familyV2
              ? <>Sent back by {guardianWord(myGuardians)}. Not visible to anyone else.</>
              : <>A guardian asked for changes — not visible to anyone else.</>}
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(post.id)}
                className="ml-auto shrink-0 font-semibold underline min-h-[44px] -my-2 px-1"
              >
                Edit and resend
              </button>
            )}
          </div>
          {post.review_note && (
            <p className="mt-1 font-normal whitespace-pre-wrap">“{post.review_note}”</p>
          )}
        </div>
      )}
      {/* Header. p-4 below sm: 24px padding each side cost a 390px card a
          third of its author-row budget. */}
      <div className="p-4 sm:p-6 flex items-center justify-between gap-2">
        <button
          onClick={() => {
            // Navigate to own profile page if viewing own post, otherwise to athlete's profile
            if (currentUserId === post.profile.id) {
              router.push('/athlete');
            } else {
              router.push(`/athlete/${post.profile.id}`);
            }
          }}
          className="flex items-center gap-3 sm:gap-4 hover:bg-surface-muted p-1 rounded-lg transition-colors flex-1 min-w-0 text-left"
        >
          {/* Profile Avatar */}
          {post.profile.avatar_url ? (
            <LazyImage
              src={post.profile.avatar_url}
              alt={`${displayName} avatar`}
              className="w-10 h-10 rounded-full object-cover flex-shrink-0"
              width={40}
              height={40}
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-gray-200 dark:bg-stone-800 flex items-center justify-center flex-shrink-0">
              <span className="text-sm font-medium text-tertiary">
                {getInitials(displayName)}
              </span>
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex flex-col">
              {/* Name only — the @handle that used to sit beside it is gone
                  (Tom, Sep 8 2026: "just the given name is fine"). The name
                  still links to the profile, so the handle lost nothing but
                  its restatement. min-w-0 + truncate: a long name must
                  shrink, not push the owner edit/delete buttons off a 360px
                  card. */}
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="font-bold text-primary text-base hover:text-brand-fg transition-colors truncate min-w-[3.5rem]">{displayName}</h3>
              </div>
              {/* No flex-wrap: under squeeze this row must degrade by
                  ellipsis like the name row above it, not stack into extra
                  lines (the "author row wraps at 390px" nit). overflow-hidden
                  + truncate on the timestamp are what make that true: a
                  nowrap span wider than its column otherwise keeps drawing
                  rightward UNDER the owner cluster, which read as "the
                  Private badge sits on the name" at 390px. */}
              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                <time dateTime={post.created_at} title={timeFull} className="text-sm text-secondary font-medium whitespace-nowrap truncate" data-post-time="">{timeAgo}</time>
                {post.location && (
                  <>
                    <span className="text-sm text-secondary font-medium">•</span>
                    <span className="text-sm text-secondary font-medium truncate min-w-0 shrink-[4]" data-post-location="">{post.location}</span>
                  </>
                )}
                {chipKey && isGolfPost ? (
                  /* A golf post: a green lamp and the sport, in the label style. */
                  <span className="inline-flex shrink-0 items-center gap-1.5" data-post-sport-lamp="">
                    <span aria-hidden="true" className="inline-block h-[7px] w-[7px] rounded-full" style={{ backgroundColor: 'var(--mech-good)', boxShadow: '0 0 8px var(--mech-good-glow)' }} />
                    <span className="ea-mech-micro">{getSportName(chipKey)}</span>
                  </span>
                ) : chipKey && (
                  <>
                    <span className="text-sm text-secondary font-medium">•</span>
                    <div className="flex items-center gap-1 min-w-0">
                      <SportGlyph sportKey={chipKey} color={sportColor} />
                      <span className="text-sm text-secondary font-semibold truncate">{getSportName(chipKey)}</span>
                    </div>
                  </>
                )}
              </div>
              {/* Attribution (090): a guardian wrote this on the athlete's
                  behalf — say so. The card's identity is the athlete, so the
                  byline names only the human author. */}
              {post.created_by && post.created_by.id !== post.profile.id && (
                <span className="text-xs text-muted flex items-center gap-1 min-w-0">
                  <FaIcon icon={faUserShield} />
                  <span className="truncate" data-post-byline="">
                    {/* Phase 3: family reads "with Jordan"; anyone else keeps "Posted by". */}
                    {familyV2 && post.created_by.family_role
                      ? (post.created_by.family_role === 'guardian' ? coPostByline(firstNameOf(post.created_by, 'a guardian')) : `with ${firstNameOf(post.created_by, 'family')}`)
                      : <>Posted by {formatDisplayName(post.created_by.first_name, null, post.created_by.last_name, post.created_by.full_name)}</>}
                  </span>
                </span>
              )}
            </div>
          </div>
        </button>

        {/* shrink-0 makes the cluster's incompressibility explicit (44px
            buttons never shrank anyway — the author column takes the squeeze
            and truncates). */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Privacy indicator. Below sm it is the app's private glyph (the
              composer's fa-lock) — the ~52px text badge plus three 44px owner
              buttons left a 390px author column ~66px for the name. */}
          {post.visibility === 'private' && (
            <>
              <span
                className="sm:hidden text-muted text-sm px-1"
                role="img"
                aria-label="Private"
                title="Private"
              >
                <FaIcon icon={faLock} />
              </span>
              <div className="hidden sm:block text-xs text-muted bg-surface-sunken px-2 py-1 rounded">
                Private
              </div>
            </>
          )}

          {/* Pin, Edit, Hide and Delete — owner only, ONE "…" menu
              (PostOwnerMenu, portaled) at every width: the sm+ row of up to
              four unlabelled 44px icons was retired in the Oct 9 2026
              appearance round (a stranger's card already had a "…" there;
              on a phone four targets ate the author column). */}
          {/* The one pinned marker (the retired desktop pin button was it). */}
          {isOwner && isPinned && (
            <span className="text-amber-500 dark:text-amber-400 px-1" role="img" aria-label="Pinned to profile" title="Pinned to profile" data-post-pinned="">
              <FaIcon icon={faThumbtack} className="text-sm" />
            </span>
          )}
          {isOwner && !preview && (
            <PostOwnerMenu
              isPinned={isPinned}
              pinBusy={pinBusy}
              onTogglePin={handleTogglePin}
              onEdit={() => onEdit?.(post.id)}
              onEditWorkout={typeof post.stats_data?.workout_session_id === 'string' && post.stats_data.type === 'workout_session' ? () => router.push(`/app/workout/${post.stats_data!.workout_session_id as string}`) : undefined}
              onDelete={onDelete && !isProfileHidden && (!hidesInstead || offersHide) ? handleDeleteClick : undefined}
              deleteLabel={hidesInstead ? COPY.FORMS.HIDE_RESULT_LABEL : undefined}
              onDeleteForGood={onDelete && offersDeleteForGood ? handleDeleteForGoodClick : undefined}
              onShowAgain={isProfileHidden ? () => void handleShowOnProfile() : undefined}
            />
          )}
          {/* Spec 2: every signed-in NON-owner gets a menu — Report opens the
              one report sheet (Block + Mute are offered there after). */}
          {!isOwner && currentUserId && (
            <ActionMenu
              ariaLabel="More options"
              triggerTestAttr="post-viewer-menu"
              items={[
                { key: 'report', label: 'Report post', icon: faFlag, onSelect: () => setReportOpen(true) },
              ]}
            />
          )}
        </div>
      </div>
      {reportOpen && (
        <ReportSheet
          target={{ type: 'post', id: post.id, profileId: post.profile.id, noun: 'post' }}
          onClose={() => setReportOpen(false)}
        />
      )}

      {/* Pin error (e.g. featured-posts cap reached) */}
      {pinError && (
        <div className="px-4 pb-2 text-sm text-red-600 dark:text-red-400 font-medium" role="alert">
          {pinError}
        </div>
      )}

      {/* Media */}
      {post.media && post.media.length > 0 && (
        <div
          // A workout post (Dec 9 2026): the media leads the card inside its padding, 16 by 9, with 12 px corners.
          className={isWorkoutPost ? 'relative mx-4 overflow-hidden rounded-lg bg-surface-sunken sm:mx-6' : 'relative bg-surface-sunken'}
          onTouchStart={handleMediaTouchStart}
          onTouchEnd={handleMediaTouchEnd}
          data-post-media-frame={isWorkoutPost ? 'workout' : undefined}
        >
          {/* A FIXED 4:5 frame, with the media cropped to fill it.
              LazyImage was handed width={600} height={600}, which it turns into
              an inline style="width:600px;height:600px" — inline styles beat
              the `w-full h-auto` classes beside them, so every image was forced
              into a square box regardless of its shape. A 600x400 photo came
              out stretched into a void, which is exactly why a round with
              photos could read as "stats only, no media".

              The frame also gives the stat strip something stable to sit on. */}
          <div className={`relative w-full bg-gray-900 ${isWorkoutPost ? 'aspect-video' : golfHighlights ? 'h-[250px] sm:h-[380px]' : 'aspect-[4/5] sm:aspect-square'}`}>
            {/* The neighbours, held ready (Dec 18 2026): mounted unseen under the shown item, in the SAME size
                the card shows them, so the browser already has the picture when the swipe lands. Photos only: a
                video's bytes are never fetched before its tap. */}
            {(mediaOnScreen ? neighbourIndexes(currentMediaIndex, shownMedia.length, mediaMoved, true) : [])
              .map(i => shownMedia[i])
              .filter(m => m && m.media_type === 'image')
              .map(m => (
                <div key={m.id} className="pointer-events-none absolute inset-0 opacity-0" aria-hidden="true" data-post-media-ready="">
                  <MediaTile src={m.media_url} kind="image" alt="" className="h-full w-full" sizes={mediaSizes} />
                </div>
              ))}
            {shownMedia[currentMediaIndex].media_type === 'image' ? (
              // Keyed by the item: a swipe mounts the new photo's own tile, so its blur placeholder paints at
              // once and the old photo never lingers while the new one arrives.
              <div key={shownMedia[currentMediaIndex].id} className="absolute inset-0" data-post-media-shown={currentMediaIndex}>
                <MediaTile
                  src={shownMedia[currentMediaIndex].media_url}
                  blurHash={shownMedia[currentMediaIndex].blur_hash}
                  kind="image"
                  alt={canOpen ? 'Open post' : mediaViewer ? 'Open photo full screen' : 'Post media'}
                  className="h-full w-full"
                  sizes={mediaSizes}
                  onClick={mediaTappable ? () => tapMedia(currentMediaIndex) : undefined}
                />
              </div>
            ) : (
              // VideoFrame (Oct 13 2026): the poster first — nothing is fetched
              // from the video until the tap mounts it (the feed is an
              // unbounded list; a decoder-backed element per card is what
              // phone memory cannot hold). No poster = the branded
              // placeholder, never a black box.
              <VideoFrame
                src={shownMedia[currentMediaIndex].media_url}
                poster={shownMedia[currentMediaIndex].thumbnail_url}
                blurHash={shownMedia[currentMediaIndex].blur_hash}
                codec={shownMedia[currentMediaIndex].codec}
                state={shownMedia[currentMediaIndex].processing ? 'processing' : 'ready'}
                playable
                controls
                fit="contain"
                alt="Post video"
                className="absolute inset-0 h-full w-full"
                sizes={mediaSizes}
                // Impact (252): 3 s of playback is one play (per person per day).
                onTimeUpdate={e => {
                  if (!playedRef.current && e.currentTarget.currentTime >= 3 && !actingAs && currentUserId !== post.profile.id) {
                    playedRef.current = true;
                    recordView(post.id, 'play');
                  }
                }}
              />
            )}
            {/* A video keeps its tap for play; this is its way into the post window (or, inside it, the viewer). */}
            {mediaTappable && shownMedia[currentMediaIndex].media_type === 'video' && (
              <button
                type="button"
                onClick={() => tapMedia(currentMediaIndex)}
                className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
                aria-label={canOpen ? 'Open post' : 'Open video full screen'}
                data-post-media-expand=""
              >
                <FaIcon icon={faUpRightAndDownLeftFromCenter} className="text-sm" />
              </button>
            )}

            {/* Broadcast-style lower third. Only on the FIRST item — it labels
                the post, not each photo — and only when there is a number worth
                showing. */}
            {golfHighlights
              ? currentMediaIndex === 0 && <GolfMediaPlate highlights={golfHighlights} ownerId={post.profile.id} />
              : postHeadline && currentMediaIndex === 0 && (
                <MediaStatStrip headline={postHeadline} />
              )}
          </div>

          {/* Media Navigation */}
          {post.media.length > 1 && (
            <>
              <button
                onClick={prevMedia}
                className="absolute left-2 top-1/2 transform -translate-y-1/2 bg-black/50 text-white rounded-full w-11 h-11 flex items-center justify-center hover:bg-black/70"
                aria-label="Previous image"
              >
                <FaIcon icon={faChevronLeft} className="text-sm" />
              </button>
              <button
                onClick={nextMedia}
                className="absolute right-2 top-1/2 transform -translate-y-1/2 bg-black/50 text-white rounded-full w-11 h-11 flex items-center justify-center hover:bg-black/70"
                aria-label="Next image"
              >
                <FaIcon icon={faChevronRight} className="text-sm" />
              </button>
              
              {/* Media indicators: dots; on a workout post a counter in the corner ("1 / 2"). */}
              {isWorkoutPost ? (
                <div className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 font-mono text-xs text-white" data-post-media-counter="" aria-label={`Item ${currentMediaIndex + 1} of ${post.media.length}`}>
                  {currentMediaIndex + 1} / {post.media.length}
                </div>
              ) : (
                <div className="absolute bottom-2 left-1/2 transform -translate-x-1/2 flex gap-1">
                  {post.media.map((_, index) => (
                    <div
                      key={index}
                      className={`w-2 h-2 rounded-full ${
                        index === currentMediaIndex ? 'bg-surface' : 'bg-surface/50'
                      }`}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* The attached activity's stat plate (321): below the media, or right
          under the author line when the post has none. */}
      {post.attached_plate && (
        <StatPlate plate={post.attached_plate} className={`px-3.5 ${post.media && post.media.length > 0 ? 'pt-3' : 'pt-1'}`} />
      )}

      {/* Content */}
      <div className="px-4 sm:px-6 py-4">
        {/* Caption. Hidden when it is the composer's own "Golf at <course>"
            template and the card already shows that course — otherwise a golf
            photo post says the course three times (media strip, here, and the
            stat card). Only the template verbatim is dropped; anything the
            athlete typed survives. */}
        {post.caption && !isAutoRoundCaption(post.caption, postHeadline?.moment) && (
          <p className="text-primary text-base font-medium leading-relaxed mb-3 break-words">{post.caption}</p>
        )}

        {/* Calendar-event link (134) — present only when a guardian confirmed
            the batch upload's attach suggestion. starts_at is an absolute
            TIMESTAMPTZ, so local-TZ rendering via new Date() is correct here
            (the parseDateLocal rule is for date-ONLY strings). */}
        {post.event && (
          <p className="flex items-center gap-1.5 text-sm text-muted mb-3 min-w-0">
            <FaIcon icon={faCalendarDay} className="text-xs" />
            <span className="truncate">
              {post.event.title}
              {' · '}
              {format(new Date(post.event.starts_at), 'MMM d')}
            </span>
          </p>
        )}

        {/* Contest link (181) — the round was counted into a league round;
            the chip is the way from the feed to the contest's place. */}
        {post.contest && (
          <p className="flex items-center gap-1.5 text-sm text-muted mb-3 min-w-0">
            <FaIcon icon={faTrophy} className="text-xs" />
            <Link
              href={`/event/${post.contest.id}`}
              className="truncate hover:text-brand-fg"
              data-post-contest-chip={post.contest.id}
              onClick={e => e.stopPropagation()}
            >
              From {contestChipLabel(post.contest)}
            </Link>
          </p>
        )}

        {/* Event link (Events program) — the post is the round of an event;
            the chip is the way from the feed to the event's place. */}
        {post.sport_event && (
          <p className="flex items-center gap-1.5 text-sm text-muted mb-3 min-w-0">
            <FaIcon icon={faFlagCheckered} className="text-xs" />
            <Link
              href={`/events/${post.sport_event.id}`}
              className="truncate hover:text-brand-fg"
              data-post-event-chip={post.sport_event.id}
              onClick={e => e.stopPropagation()}
            >
              From {post.sport_event.name}{post.sport_event.round_count > 1 ? ` · Round ${post.sport_event.sequence}` : ''}
            </Link>
          </p>
        )}

        {/* Quoted original (repost) — the caption above is the reposter's
            commentary; tapping the embed opens the original. */}
        {post.shared_post_id !== undefined && post.shared_post_id !== null && (
          <div className="mb-3">
            <QuotedPostEmbed
              post={post.shared_post ?? null}
              onClick={post.shared_post ? () => router.push(`/feed?post=${post.shared_post!.id}`) : undefined}
            />
          </div>
        )}

        {/* Hashtags */}
        {post.hashtags && post.hashtags.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {post.hashtags.map((hashtag, index) => (
              <span
                key={index}
                className="text-brand-fg hover:text-brand-fg-strong cursor-pointer text-base font-bold"
              >
                {hashtag}
              </span>
            ))}
          </div>
        )}

        {/* Tags - Display tagged users/organizations */}
        {post.tagged_profiles && post.tagged_profiles.length > 0 && !withLineInPanel && (
          <div className="flex flex-wrap gap-2 mb-3 items-center" data-post-with="">
            <span className="text-sm text-tertiary">with</span>
            {post.tagged_profiles.map((taggedProfile) => {
              const taggedDisplayName = formatDisplayName(
                taggedProfile.first_name,
                null,
                taggedProfile.last_name,
                taggedProfile.full_name
              );
              // The chip shows the person's chosen name; the @handle rides
              // the title (Sep 8 2026 — names, not handles, everywhere a
              // person is named in a post).
              const taggedHandle = getHandle(taggedProfile);

              return (
                <button
                  key={taggedProfile.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    // Navigate to own profile if clicking own tag
                    if (currentUserId === taggedProfile.id) {
                      router.push('/athlete');
                    } else {
                      router.push(`/athlete/${taggedProfile.id}`);
                    }
                  }}
                  title={taggedHandle || undefined}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand-soft hover:bg-violet-100 dark:hover:bg-violet-950/60 text-brand-fg-strong text-sm rounded-full font-semibold border border-violet-200 dark:border-violet-800 transition-colors"
                >
                  {taggedProfile.avatar_url ? (
                    <LazyImage
                      src={taggedProfile.avatar_url}
                      alt={taggedDisplayName}
                      className="w-4 h-4 rounded-full object-cover"
                      width={16}
                      height={16}
                    />
                  ) : (
                    <div className="w-4 h-4 rounded-full bg-violet-200 dark:bg-violet-800 flex items-center justify-center">
                      <span className="text-[8px] font-medium text-brand-fg-strong">
                        {getInitials(taggedDisplayName)}
                      </span>
                    </div>
                  )}
                  <span>{taggedDisplayName}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Sport-specific post body (golf scorecard, stats) — dispatched by sport_key */}
        {/* The stats block is a way into the post window (feed only); what has a job of its own inside keeps it. */}
        <div onClick={openFromStats} className={canOpen ? 'cursor-pointer' : undefined} data-post-open-stats={canOpen ? 'sport' : undefined}>
        <SportPostBody
          sportKey={post.sport_key}
          golfRound={post.golf_round}
          statsData={post.stats_data}
          hasMedia={!!post.media && post.media.length > 0}
          groupScorecard={groupScorecard as Record<string, unknown> | null}
          viewerId={currentUserId}
          author={post.profile}
          onExpandScorecard={groupScorecard ? () => setShowFullScorecard(true) : undefined}
          sportEvent={post.sport_event ?? null}
        />
        </div>

        {/* Shared Round Scorecard — LIVE rounds only.
            A finished round is fully described by the card above (course,
            to-par, every player with their score, and a way into the full
            scorecard), so rendering this too said everything twice. A live
            round is different: this carries score entry, the live badge and
            the creator's end-round control, none of which the card
            replicates. */}
        {groupScorecard && isRoundLive(groupScorecard.group_post) && (
          <SharedRoundQuickView
            scorecard={groupScorecard}
            onExpand={() => setShowFullScorecard(true)}
            currentUserId={currentUserId}
            stale={scorecardStale}
            onStatusChange={refreshScorecard}
            // The live card's Delete (Oct 2026): a round still being played
            // can be discarded from the feed, not only from /live.
            onDeleted={() => {
              setRoundGone(true);
              onRemoved?.(post.id);
            }}
          />
        )}

        {/* Body-metrics badge — shown on training posts created from a body-metrics entry */}
        {post.stats_data?.type === 'vitals_entry' && (
          <div className="flex items-center gap-2 px-3 py-2 bg-brand-soft rounded-lg text-sm mb-2">
            <FaIcon icon={faDumbbell} className="text-violet-500 text-xs" />
            <span className="font-semibold text-brand-fg-strong">
              {post.stats_data.metric_label as string}
            </span>
            <span className="text-brand-fg font-medium">
              {post.stats_data.value_display as string}
            </span>
          </div>
        )}

        {/* Workout card — shared Training sessions (compact summary from
            denormalized stats_data; Details lazy-fetches the breakdown) */}
        {post.stats_data?.type === 'workout_session' && (
          <div onClick={openFromStats} className={canOpen ? 'cursor-pointer' : undefined} data-post-open-stats={canOpen ? 'workout' : undefined}>
            <WorkoutPostCard statsData={post.stats_data} hasMedia={!!post.media && post.media.length > 0} />
          </div>
        )}

        {/* Activity card (245) — a shared run / ride / hike, drawn from the
            server-written stats_data; the card itself opens the activity */}
        {post.stats_data?.type === 'activity' && (
          <ActivityPostCard statsData={post.stats_data} onOpenPost={canOpen ? () => onOpen?.(post.id, currentMediaIndex) : undefined} />
        )}

      </div>

      {/* Actions — at the BOTTOM of the card, directly above the comments
          bar (Tom's call, Aug 9: engage after you've seen the whole post).
          border-t here + CommentSection's own border-t sandwich the row in
          hairlines. The row deliberately isn't tied to the media — it closes
          whatever the post contains. */}
      {showActions && !isDraft && (
        // Phone width: the six controls (like, comment, repost, share, the
        // owner's ⚡, save) are spread across the row with the card's inner
        // padding tightened — measured Sep 29 2026: with fixed 24 px gaps the
        // row needed 379 px and Save sat off the card at 375 AND 390 (the
        // card is overflow-hidden). From sm: up the house 24 px gap returns —
        // as `sm:gap-6`, never a `sm:` variant of `gap-base`: the rhythm classes are plain CSS
        // and Tailwind never generates their variants, so the row had NO gap
        // from sm up and the like count touched the comment icon (Tom, Oct 4
        // 2026). `gap-3` is the phone's floor between neighbours. Between md
        // and lg the feed is two columns and the card is ~440 px wide: the gap
        // and the padding step down to 16 px there, or Save dropped to a line
        // of its own under the views count (an upright tablet, Dec 14 2026).
        <div className="ea-post-actions px-3 sm:px-6 md:px-4 lg:px-6 py-micro border-t border-border-subtle">
          <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start sm:gap-6 md:gap-4 lg:gap-6">
            {/* Like is two controls (Dec 18 2026, Tom): the heart likes; the count opens the list of who liked.
                The heart is an OUTLINE until liked, then filled and red. Since the icons round it had been the
                filled glyph in both states (the old `fas` / `far` classes mean nothing to the sprite), so only
                its colour said "liked". */}
            <span className="flex items-center">
              <button
                onClick={handleLike}
                disabled={actingAs}
                title={actingAs ? 'Switch back to your own account to do this' : undefined}
                aria-label={isLiked ? 'Unlike' : 'Like'}
                aria-pressed={isLiked}
                data-post-like={isLiked ? 'on' : 'off'}
                className={`flex items-center justify-center min-w-[44px] text-base font-bold transition-colors min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed ${
                  isLiked ? 'text-red-600 dark:text-red-400' : 'text-primary hover:text-red-600'
                }`}
              >
                <FaIcon icon={isLiked ? faHeart : faHeartRegular} className="text-lg" />
              </button>
              <button
                type="button"
                onClick={() => setLikersOpen(true)}
                disabled={localLikesCount <= 0}
                aria-label={localLikesCount === 1 ? '1 like: see who liked this' : `${localLikesCount} likes: see who liked this`}
                data-post-like-count=""
                className={`-ml-1 flex min-h-[44px] min-w-[28px] items-center justify-center px-1 text-base font-bold transition-colors disabled:cursor-default ${
                  isLiked ? 'text-red-600 dark:text-red-400' : 'text-primary'
                } ${localLikesCount > 0 ? 'hover:underline' : ''}`}
              >
                <span>{localLikesCount}</span>
              </button>
            </span>

            <button
              onClick={handleComment}
              data-post-comment=""
              className="flex items-center justify-center gap-2 min-w-[44px] text-base font-bold text-primary hover:text-brand-fg transition-colors min-h-[44px]"
            >
              <FaIcon icon={faCommentRegular} className="text-lg" />
              <span>{localCommentsCount}</span>
            </button>

            {canRepost && (
              <button
                onClick={() => setShowRepostModal(true)}
                className="flex items-center gap-2 text-base font-bold text-primary hover:text-brand-fg transition-colors min-h-[44px] min-w-[44px] justify-center"
                title="Repost"
                aria-label="Repost"
              >
                <FaIcon icon={faRetweet} className="text-lg" />
                {localRepostsCount > 0 && <span>{localRepostsCount}</span>}
              </button>
            )}

            {/* Play (244): the owner dares a friend to beat this result. */}
            {isOwner && !actingAs && challengePrefill && (
              <button
                onClick={() => setChallengeOpen(true)}
                className="flex items-center justify-center text-base font-bold text-primary hover:text-brand-fg transition-colors min-h-[44px] min-w-[44px]"
                title="Challenge a friend"
                aria-label="Challenge a friend"
                data-post-challenge
              >
                <FaIcon icon={faBolt} className="text-lg" />
              </button>
            )}

            {/* Icon-only actions: min-w so the tap target isn't just the
                ~20px glyph (like/comment get width from their counts).
                Share, then Save beside it as the LAST control of the row (Tom, Dec 18 2026): Save used to
                follow the views count, which on a phone is a line of its own, so Save sat under it. */}
            <button
              onClick={handleShare}
              className="flex items-center justify-center text-base font-bold text-primary hover:text-green-600 transition-colors min-h-[44px] min-w-[44px]"
              title="Share post"
              aria-label="Share post"
              data-post-share=""
            >
              <FaIcon icon={faShareFromSquareRegular} className="text-lg" />
            </button>
            <button
              onClick={handleSave}
              disabled={actingAs}
              className={`flex items-center justify-center text-base font-bold transition-colors min-h-[44px] min-w-[44px] disabled:opacity-50 disabled:cursor-not-allowed ${
                isSaved ? 'text-yellow-600 dark:text-yellow-400' : 'text-primary hover:text-yellow-600'
              }`}
              title={actingAs ? 'Switch back to your own account to do this' : isSaved ? 'Unsave post' : 'Save post'}
              aria-label={isSaved ? 'Unsave post' : 'Save post'}
              aria-pressed={isSaved}
              data-post-save={isSaved ? 'on' : 'off'}
            >
              {/* An outline until saved, then filled (the heart's rule). */}
              <FaIcon icon={isSaved ? faBookmark : faBookmarkRegular} className="text-lg" />
            </button>

            {/* Impact (252): seen by everyone (Tom) — people who saw the post,
                one per person per day, and video plays. A line of its own under the
                controls at every width (Dec 18 2026): the controls own the first line. */}
            {((post.views_count ?? 0) > 0 || (post.plays_count ?? 0) > 0) && (
              <span
                data-post-views=""
                className="basis-full flex items-center gap-1.5 text-sm text-tertiary tabular-nums"
                title="People who saw this post, counted once per person per day"
              >
                <FaIcon icon={faEyeRegular} />
                <span>{countLabel(post.views_count ?? 0, 'view')}</span>
                {(post.plays_count ?? 0) > 0 && <span>· {countLabel(post.plays_count ?? 0, 'play')}</span>}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Comments Section */}
      <div ref={commentSectionRef}>
        <CommentSection
          postId={post.id}
          postOwnerId={post.profile.id}
          initialCommentsCount={post.comments_count}
          isOpen={commentSectionOpen}
          onCommentCountChange={handleCommentCountChange}
        />
      </div>

      {/* Delete Confirmation Modal. For a round's post the delete IS the
          round delete (server cascades group post, scores, mirrors), so the
          copy says so — including partners' scores when they have any. */}
      <ConfirmModal
        isOpen={showDeleteConfirm && deleteForGood}
        title={roundUnfinished ? COPY.FORMS.DELETE_ROUND_TITLE : COPY.FORMS.DELETE_RESULT_TITLE}
        message={(() => {
          const partners = post.group_scorecard
            ? countPartnersWithScores(post.group_scorecard.participants, post.group_scorecard.group_post.creator_id)
            : 0;
          if (roundUnfinished) return partners > 0 ? COPY.FORMS.DISCARD_ROUND_CONFIRM_PARTNERS(partners) : COPY.FORMS.DISCARD_ROUND_CONFIRM;
          return partners > 0 ? COPY.FORMS.DELETE_RESULT_CONFIRM_PARTNERS(partners) : COPY.FORMS.DELETE_RESULT_CONFIRM;
        })()}
        confirmText={roundUnfinished ? COPY.FORMS.DELETE_ROUND_ACTION : COPY.FORMS.DELETE_RESULT_ACTION}
        cancelText="Cancel"
        confirmButtonClass="bg-red-600 hover:bg-red-700"
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
      />
      <ConfirmModal
        isOpen={showDeleteConfirm && !deleteForGood}
        title={hidesInstead ? COPY.FORMS.HIDE_RESULT_TITLE : post.group_scorecard ? COPY.FORMS.DELETE_ROUND_TITLE : 'Delete Post'}
        message={
          post.group_scorecard
            ? (() => {
                const partners = countPartnersWithScores(
                  post.group_scorecard.participants,
                  post.group_scorecard.group_post.creator_id
                );
                if (!hidesInstead) return COPY.FORMS.DELETE_ROUND_CONFIRM;
                return partners > 0 ? COPY.FORMS.HIDE_ROUND_CONFIRM_PARTNERS(partners) : COPY.FORMS.HIDE_RESULT_CONFIRM;
              })()
            : hidesInstead
              ? COPY.FORMS.HIDE_RESULT_CONFIRM
              : 'Are you sure you want to permanently delete this post? This action cannot be undone.'
        }
        confirmText={hidesInstead ? COPY.FORMS.HIDE_RESULT_ACTION : post.group_scorecard ? COPY.FORMS.DELETE_ROUND_ACTION : 'Delete'}
        cancelText="Cancel"
        confirmButtonClass="bg-red-600 hover:bg-red-700"
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
      />

      {/* Shared Round Full Scorecard Modal */}
      {showFullScorecard && groupScorecard && (
        <SharedRoundFullCard
          scorecard={groupScorecard}
          currentUserId={currentUserId}
          onStatusChange={refreshScorecard}
          onMediaChanged={refreshScorecard}
          onClose={() => setShowFullScorecard(false)}
          onAddScores={async (participantId) => {
            // Refetch BEFORE opening score entry so existingScores are
            // current (the cached payload can miss holes saved elsewhere —
            // another device, the keepalive flush, a missed Realtime event).
            // On refresh failure we proceed with cached data: entering scores
            // offline-ish still works, the upsert reconciles.
            await refreshScorecard();
            setScoreEntryHole(null);
            setScoreEntryParticipantId(participantId);
            setShowFullScorecard(false);
            setShowScoreEntry(true);
          }}
        />
      )}

      {/* Score Entry Modal — keyed by participant so switching players
          remounts with that player's card (and their resume position) */}
      {showScoreEntry && groupScorecard && scoreEntryParticipantId && (
        <ScoreEntryModal
          key={`${scoreEntryParticipantId}:${scoreEntryHole ?? 'resume'}`}
          groupPostId={groupScorecard.group_post.id}
          roundStatus={groupScorecard.group_post.status}
          participantId={scoreEntryParticipantId}
          initialHole={scoreEntryHole ?? undefined}
          holesPlayed={groupScorecard.golf_data.holes_played}
          startingHoleNumber={startingHoleNumber(
            groupScorecard.golf_data.hole_data ?? null,
            groupScorecard.golf_data.holes_played
          )}
          holeData={groupScorecard.golf_data.hole_data ?? null}
          courseName={groupScorecard.golf_data.course_name}
          puttingRule={puttingRuleOf(groupScorecard.golf_data)}
          uploaderId={currentUserId}
          players={
            // Creator can switch between players; others score only themselves
            groupScorecard.group_post.creator_id === currentUserId
              ? groupScorecard.participants
                  .filter(p => isActiveParticipant(p.participant.status))
                  .map(p => ({
                    participantId: p.participant.id,
                    name: formatDisplayName(
                      p.participant.profile?.first_name ?? null,
                      null,
                      p.participant.profile?.last_name ?? null,
                      p.participant.profile?.full_name ?? null
                    ),
                    avatarUrl: p.participant.profile?.avatar_url ?? null,
                    holesCompleted: p.scores.holes_completed ?? 0,
                    isSelf: p.participant.profile_id === currentUserId,
                  }))
              : undefined
          }
          onSwitchPlayer={
            groupScorecard.group_post.creator_id === currentUserId
              ? (id, hole) => { setScoreEntryHole(hole); setScoreEntryParticipantId(id); }
              : undefined
          }
          playerName={(() => {
            // Label whose card is open when it isn't the entrant's own
            const p = groupScorecard.participants.find(
              x => x.participant.id === scoreEntryParticipantId
            );
            if (!p || p.participant.profile_id === currentUserId) return undefined;
            return formatDisplayName(
              p.participant.profile?.first_name ?? null,
              null,
              p.participant.profile?.last_name ?? null,
              p.participant.profile?.full_name ?? null
            );
          })()}
          existingScores={
            groupScorecard.participants
              .find(p => p.participant.id === scoreEntryParticipantId)
              ?.scores.hole_scores || []
          }
          onSave={async (scores) => {
            try {
              // The endpoint's [id] is the PARTICIPANT id, not the group_post id.
              const response = await fetch(`/api/golf/scorecards/${scoreEntryParticipantId}/scores`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scores })
              });

              if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || 'Failed to save scores');
              }

              // Update the shared-round state through the single seam. Other
              // players watching this round get the same update live via the
              // hook's Realtime subscription.
              await refreshScorecard();
              setShowScoreEntry(false);
              setScoreEntryParticipantId(null);
              setShowFullScorecard(true);
            } catch (err) {
              throw err;
            }
          }}
          onSaveHole={async (hole) => {
            // LIVE per-hole save. Upserts this one hole; the DB trigger
            // recalculates totals → fires the Realtime event → co-players'
            // useSharedRound refreshes their leaderboard. The entrant's own
            // card refreshes on close (below).
            const response = await fetch(`/api/golf/scorecards/${scoreEntryParticipantId}/scores`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ scores: [hole] })
            });
            if (!response.ok) {
              const data = await response.json();
              throw new Error(data.error || 'Failed to save hole');
            }
          }}
          onClose={async () => {
            await refreshScorecard();
            setShowScoreEntry(false);
            setScoreEntryParticipantId(null);
            setShowFullScorecard(true);
          }}
        />
      )}

      {/* The post window's full-screen viewer. Portalled to the body: a fixed layer inside the window is caught by
          its scroll box, and the body's end sits above the window (both z-[60]; the later one wins). React still
          bubbles the portal's clicks to the card, so they stop at its edge. */}
      {viewerIndex !== null && shownMedia?.[viewerIndex] && typeof document !== 'undefined' && createPortal(
        <div onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()} data-post-media-viewer="">
          <MediaLightbox
            items={shownMedia.map(m => ({ id: m.id, url: m.media_url, kind: m.media_type, thumbnailUrl: m.thumbnail_url, alt: 'Post media' }))}
            index={viewerIndex}
            onIndexChange={setViewerIndex}
            onClose={() => {
              // The card stays on the photo the viewer ended on.
              setCurrentMediaIndex(clampIndex(viewerIndex, shownMedia.length));
              setViewerIndex(null);
            }}
          />
        </div>,
        document.body,
      )}

      {challengeOpen && challengePrefill && (
        <ChallengeComposer sportKey={challengePrefill.sportKey} prefill={challengePrefill.prefill} onClose={() => setChallengeOpen(false)} />
      )}

      {/* Share Post Modal */}
      {likersOpen && <LikersModal postId={post.id} currentUserId={currentUserId} onClose={() => setLikersOpen(false)} />}

      <SharePostModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        postId={post.id}
        postCaption={post.caption}
        postAuthorName={displayName}
        shareUrl={shareUrl}
      />

      {/* Repost Modal */}
      {repostTarget && (
        <RepostModal
          isOpen={showRepostModal}
          onClose={() => setShowRepostModal(false)}
          quotedPost={repostTarget}
          onReposted={(created) => {
            // The count lives on the ORIGINAL — bump locally only when this
            // card IS the original being reposted.
            if (!post.shared_post_id) {
              setLocalRepostsCount(c => c + 1);
            }
            onReposted?.(created);
          }}
        />
      )}
    </div>
  );
}

// Memoized: feed-level state changes (toasts, realtime inserts) re-rendered
// every card including heavy scorecard subtrees.
export default memo(PostCard);
