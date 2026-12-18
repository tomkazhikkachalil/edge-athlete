'use client';

import { HIDDEN_NOTICE } from '@/lib/results/kinds';
import { useBackCloses } from '@/hooks/useBackCloses';
import { rememberLike, rememberLikes } from '@/lib/likes/store';
import { useEffect, useState, useRef, Suspense, useCallback } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { useRouter, useSearchParams } from 'next/navigation';
import PostCard from '@/components/PostCard';
import YourOrgsCard from '@/components/affiliations/YourOrgsCard';
import AppHeader from '@/components/AppHeader';
import RouteLoading from '@/components/RouteLoading';
import ConnectionSuggestions from '@/components/ConnectionSuggestions';
import { useToast } from '@/components/Toast';
import LazyImage from '@/components/LazyImage';
import { getInitials, formatDisplayName } from '@/lib/formatters';
import { resolveSportKey, isComposerSport } from '@/lib/sports/resolve-sport-key';
import { type SportKey } from '@/lib/sports/SportRegistry';
import { getEmptyStateMessage, getActivityEncouragement, COPY } from '@/lib/copy';
import LiveNowStrip from '@/components/LiveNowStrip';
import SportQuickLinks from '@/components/SportQuickLinks';
import GetStartedCard from '@/components/GetStartedCard';
import InstallCard from '@/components/install/InstallCard';
import PushCard from '@/components/push/PushCard';
import { fetchJson, invalidate, peekCached, readCached } from '@/lib/net/query-cache';
import { readDevice, writeDevice } from '@/lib/net/device-store';
import { trimFeedForDevice } from '@/lib/net/hydration-rules';

/** The feed's new-posts poll: once a minute while visible; at most once per 20 s on tab return. */
const NEW_POSTS_POLL_MS = 60_000;
const NEW_POSTS_MIN_GAP_MS = 20_000;
import FeedCalendarWidget from '@/components/calendar/FeedCalendarWidget';
import { shouldPoll } from '@/lib/net/online';
import FaIcon from '@/components/FaIcon';
import { faBinoculars } from '@/lib/icons/fa/binoculars';
import { faCalendarDays } from '@/lib/icons/fa/calendar-days';
import { faChartLine } from '@/lib/icons/fa/chart-line';
import { faImage } from '@/lib/icons/fa/image';
import { faPeopleGroup } from '@/lib/icons/fa/people-group';
import { faPlus } from '@/lib/icons/fa/plus';
import { faTrophy } from '@/lib/icons/fa/trophy';
import { faUserGroup } from '@/lib/icons/fa/user-group';
import { faUsers } from '@/lib/icons/fa/users';
import { sportIcon } from '@/lib/sports/sport-icons';
import ManagedBanner from '@/components/family/ManagedBanner';
import ManagedWithStrip from '@/components/family/ManagedWithStrip';

/** A stable no-op for PostCard's unused onComment (the card is memo'd). */
const noop = () => {};

// Heavy modals (~2100 / ~1090 / ~330 lines) — split into their own chunks,
// loaded only when the user opens them. Cuts First Load JS on /feed.
const CreatePostModal = dynamic(() => import('@/components/CreatePostModal'), { ssr: false });
const EditPostModal = dynamic(() => import('@/components/EditPostModal'), { ssr: false });
const PostDetailModal = dynamic(() => import('@/components/PostDetailModal'), { ssr: false });

interface Post {
  id: string;
  caption: string | null;
  sport_key: string | null;
  stats_data: Record<string, unknown> | null;
  visibility: string;
  /** Approval pipeline (051/129) — present so PostCard can badge the author's
   *  own pending/rejected/sent-back posts (Round D, Wave 2). */
  status?: string;
  review_note?: string | null;
  created_at: string;
  likes_count: number;
  comments_count: number;
  profile: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
    avatar_url: string | null;
  };
  /** Attribution (090): the human author when a guardian posted on behalf. */
  created_by?: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
    handle: string | null;
  } | null;
  media: {
    id: string;
    media_url: string;
    media_type: 'image' | 'video';
    display_order: number;
  }[];
  likes?: { profile_id: string }[];
  tags?: string[];
  hashtags?: string[];
  shared_post_id?: string | null;
  shared_post?: import('@/components/QuotedPostEmbed').QuotedPost | null;
  reposts_count?: number;
  post_category?: string | null;
}

// ?post= reader for search-result deep links. Unlike ?create=1 this must be
// REACTIVE: AdvancedSearchBar (inside AppHeader) pushes /feed?post=<id> while
// the user is already ON /feed, which never remounts the page — a mount-only
// window.location read would miss it. useSearchParams needs a Suspense
// boundary on this statically prerendered page, hence the tiny null child.
function PostParamReader({ onPost }: { onPost: (id: string) => void }) {
  const searchParams = useSearchParams();
  useEffect(() => {
    const p = searchParams.get('post');
    if (p) onPost(p);
  }, [searchParams, onPost]);
  return null;
}

/** `GET /api/posts` — the fields the page reads. */
type FeedPage = { posts?: Post[]; viewer?: string; nextCursor?: string | null; hasMore?: boolean; noOrgs?: boolean; noFollowing?: boolean };
/** The first page's lifetime in the read cache: a back-navigation, not a session. */
const FEED_STALE_MS = 30_000;
/** The scope whose first page the device remembers (Phase 2b): the one every open starts on. */
const DEFAULT_FEED_SCOPE = 'all';

export default function FeedPage() {
  const { user, profile, loading } = useAuth();
  const router = useRouter();
  const [posts, setPosts] = useState<Post[]>([]);
  // The poll reads the newest post without re-subscribing on every render.
  const postsRef = useRef<Post[]>([]);
  postsRef.current = posts;
  const [feedLoading, setFeedLoading] = useState(true);
  const [isCreatePostModalOpen, setIsCreatePostModalOpen] = useState(false);

  // A new post starts as a plain General post (Tom, Oct 10 2026) — never the
  // athlete's own sport. Only an explicit "log a <sport>" door presets one:
  // the deep link /feed?create=1&sport=<key> (onboarding's final CTA, the
  // golf rounds page) and the "log your first round" buttons below. The
  // intent lasts one open: closing the composer clears it.
  // window.location instead of useSearchParams — this page is statically
  // prerendered and must not need a Suspense wrap. The sport must be
  // captured BEFORE replaceState scrubs the URL.
  const [composerSport, setComposerSport] = useState<SportKey | null>(null);
  // Create → Sport (Oct 13 2026): the composer opens with the sport picker
  // already showing — the one explicit door that is not General-first.
  const [composerPickSport, setComposerPickSport] = useState(false);
  const openComposer = (sport: SportKey | null = null, opts: { pickSport?: boolean } = {}) => {
    setComposerSport(sport);
    setComposerPickSport(Boolean(opts.pickSport));
    setIsCreatePostModalOpen(true);
  };
  // Effect-owned deliberately: reads window.location and scrubs it with
  // replaceState — neither is possible during render.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('create') === '1') {
      const sportKey = resolveSportKey(params.get('sport'));
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (isComposerSport(sportKey)) setComposerSport(sportKey);
      if (params.get('pick') === 'sport') setComposerPickSport(true);
      setIsCreatePostModalOpen(true);
      window.history.replaceState(null, '', '/feed');
    }
  }, []);
  const [isEditPostModalOpen, setIsEditPostModalOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [hasMore, setHasMore] = useState(true);

  // Search-result deep link (/feed?post=)
  const [deepLinkPostId, setDeepLinkPostId] = useState<string | null>(null);
  // A post opened from its card (Dec 18 2026): ONE way in for every kind of post — a tap on the photo or on the
  // stats block opens the post window on the photo that was tapped. Stable: PostCard is memoized.
  const [openPost, setOpenPost] = useState<{ id: string; mediaIndex: number } | null>(null);
  const handleOpenPost = useCallback((postId: string, mediaIndex: number) => setOpenPost({ id: postId, mediaIndex }), []);
  const closeOpenPostNow = useCallback(() => setOpenPost(null), []);
  // The browser's Back closes the window; it does not leave the feed.
  const closeOpenPost = useBackCloses(openPost !== null, closeOpenPostNow);
  const loadInFlightRef = useRef(false);
  // Keyset cursor (hardening round): the server's nextCursor is the ONLY
  // pagination state — no more page-counter offset math (offset degraded on
  // deep pages and could skip/duplicate across new-post inserts).
  const nextCursorRef = useRef<string | null>(null);
  const { showError, showNotice } = useToast();

  // "All" vs "My orgs" lens. The lens is a SCOPE over already-public posts
  // (server-enforced) — switching it swaps the whole list. Ref mirror for
  // the realtime closure, kept in sync in the click handler.
  const [feedScope, setFeedScope] = useState<'all' | 'following' | 'orgs'>('all');
  const feedScopeRef = useRef<'all' | 'following' | 'orgs'>('all');
  // noOrgs distinguishes "you belong to nothing yet" from "your orgs are quiet".
  const [noOrgs, setNoOrgs] = useState(false);
  // noFollowing: same distinction for the Following lens.
  const [noFollowing, setNoFollowing] = useState(false);

  const switchScope = (scope: 'all' | 'following' | 'orgs') => {
    if (scope === feedScope) return;
    feedScopeRef.current = scope;
    setFeedScope(scope);
    setPosts([]);
    nextCursorRef.current = null;
    setHasMore(true);
    setNoOrgs(false);
    setNoFollowing(false);
    // The [user, feedScope] effect below refetches with the new scope.
  };

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!loading && !user) {
      router.push('/');
    }
  }, [user, loading, router]);

  // Load feed on mount and on scope switch. Phase 2b (Nov 2026): on the
  // default scope, the device's copy of this account's first page paints
  // BEFORE the read — the installed app reopens to the feed it had, then
  // revalidates; another account's copy, a stale one or none paints nothing.
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (user) {
      // Inlined IIFE (the codebase's shape for a state write inside an effect).
      (async () => {
        if (feedScope === DEFAULT_FEED_SCOPE && !hydratedRef.current && peekCached<FeedPage>(`/api/posts?limit=20&cursor=`) === undefined) {
          const remembered = readDevice<Post[]>(user.id, 'feed');
          if (remembered && remembered.length > 0) {
            hydratedRef.current = true;
            setPosts(remembered);
            setFeedLoading(false);
          }
        }
        await loadFeed();
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, feedScope]);

  // The athlete's own sport drives the empty-state copy and its "log a <sport>"
  // button — never the composer's default (a new post starts General).
  const profileSportKey = resolveSportKey(profile?.sport);
  const profileDefaultSport = isComposerSport(profileSportKey) ? profileSportKey : null;

  // Check for an in-progress round to resume (live-scoring banner).
  // Golf-only feature: only poll for athletes who actually play golf
  // (declared or posted — a live round IS a golf post, so legacy null-sport
  // golfers keep the banner via the posted-sports union). A basketball
  // athlete makes zero golf requests and never sees golf UI.

  // New posts since the top of the list: a poll, not a subscription
  // (Round 3, Sep 2026). The realtime channel this replaced fired for EVERY
  // public post insert platform-wide into every open feed tab, then filtered
  // client-side — a cost that grew with the whole platform's posting rate,
  // not the viewer's. Now: while the tab is VISIBLE, every NEW_POSTS_POLL_MS
  // (and on returning to the tab), ask the API for posts strictly newer
  // than the newest one shown, in this lens's own scope — the server does
  // the privacy gating and returns the feed's exact Post shape. The org
  // lens has no live prepends (the next load has anything new).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let lastPollAt = 0;
    const poll = async () => {
      if (cancelled || !shouldPoll()) return;
      if (feedScopeRef.current === 'orgs') return;
      const top = postsRef.current[0];
      if (!top) return; // an empty feed reloads through loadFeed
      lastPollAt = Date.now();
      const scopeParam = feedScopeRef.current === 'following' ? '&scope=following' : '';
      try {
        const res = await fetch(`/api/posts?limit=10&since=${encodeURIComponent(top.created_at)}${scopeParam}`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const fresh = (data.posts as Post[] | undefined) ?? [];
        if (fresh.length === 0) return;
        let added = 0;
        setPosts(prev => {
          const seen = new Set(prev.map(p => p.id));
          const toAdd = fresh.filter(p => !seen.has(p.id));
          added = toAdd.length;
          return toAdd.length ? [...toAdd, ...prev] : prev;
        });
        if (added > 0) showNotice('New posts', added === 1 ? 'A new post has been added to your feed' : `${added} new posts have been added to your feed`);
      } catch { /* the poll is a nicety — the next load has it */ }
    };
    const timer = setInterval(poll, NEW_POSTS_POLL_MS);
    const onVisible = () => {
      if (shouldPoll() && Date.now() - lastPollAt > NEW_POSTS_MIN_GAP_MS) void poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible);
    };
  }, [user, showNotice]);

  // Note: Removed unfiltered real-time subscription for post updates (likes, comments)
  // to eliminate 850K+ Realtime overhead. Using optimistic UI updates instead for
  // instant feedback like Instagram/Facebook. Feed refreshes via pull-to-refresh.

  // Hoisted function declaration, not a `const` arrow: the mount effect above
  // calls it, and react-hooks/immutability flags a reference to a binding
  // declared later in the body.
  async function loadFeed(loadMore = false) {
    // In-flight guard: a double-tapped "Load More" used to fetch the same
    // offset twice and append duplicate posts (duplicate React keys).
    if (loadMore && loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    try {
      // The spinner only over an EMPTY page: a device copy (hydratedRef) or a
      // cached page already on screen stays while the read revalidates.
      if (!loadMore && !hydratedRef.current) {
        setFeedLoading(true);
      }

      const scopeParam =
        feedScope === 'orgs' ? '&scope=orgs' : feedScope === 'following' ? '&scope=following' : '';
      // Empty cursor on page one opts into keyset mode (the response then
      // carries nextCursor); Load More sends the stored frontier.
      const cursorParam = loadMore
        ? `&cursor=${encodeURIComponent(nextCursorRef.current ?? '')}`
        : '&cursor=';
      // The FIRST page goes through the read cache (performance program,
      // Phase 2 — Nov 2026): coming back to the feed within thirty seconds
      // paints the page the tab already had and revalidates behind it; a
      // post created or deleted here invalidates it. Load More is a fresh
      // read as before (its cursor is the page's own).
      const url = `/api/posts?limit=20${cursorParam}${scopeParam}`;
      const data = loadMore
        ? await fetchJson<FeedPage>(url)
        : await readCached<FeedPage>(url, () => fetchJson<FeedPage>(url), { staleMs: FEED_STALE_MS });
      const newPosts = data.posts || [];
      // The liked flags are recorded only from a read that resolved THIS
      // viewer (src/lib/likes/store.ts) — never from one that resolved nobody.
      if (user?.id && data.viewer === user.id) {
        rememberLikes((newPosts as Post[]).map(p => ({ id: p.id, liked: !!p.likes?.some(l => l.profile_id === user.id) })));
      }
      if (!loadMore) {
        setNoOrgs(Boolean(data.noOrgs));
        setNoFollowing(Boolean(data.noFollowing));
      }
      
      if (loadMore) {
        // Dedupe on append as a second line of defense
        setPosts(prev => {
          const seen = new Set(prev.map(p => p.id));
          return [...prev, ...newPosts.filter((p: { id: string }) => !seen.has(p.id))];
        });
      } else {
        setPosts(newPosts);
        hydratedRef.current = newPosts.length > 0;
        if (feedScope === DEFAULT_FEED_SCOPE && user?.id) writeDevice(user.id, 'feed', trimFeedForDevice(newPosts as Post[]));
      }
      // Advance the frontier from the response; a legacy response (no
      // nextCursor — first page carries none either when it's the last)
      // clears it, which correctly ends pagination alongside hasMore.
      nextCursorRef.current = typeof data.nextCursor === 'string' ? data.nextCursor : null;
      
      // Prefer the API's hasMore (computed from the RAW pre-privacy-filter
      // page) — a filtered page can legitimately contain <20 visible posts
      // while older visible posts still exist.
      setHasMore(typeof data.hasMore === 'boolean' ? data.hasMore : newPosts.length >= 20);

    } catch (e) {
      console.error('Failed to load feed:', e);
      showError('Error', 'Failed to load feed');
    } finally {
      loadInFlightRef.current = false;
      setFeedLoading(false);
    }
  }

  const handleLike = useCallback(async (postId: string) => {
    if (!user) {
      showError('Authentication Required', 'Please log in to like posts');
      return;
    }


    try {
      const response = await fetch('/api/posts/like', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId, profileId: user.id })
      });

      if (!response.ok) {
        throw new Error('Failed to like post');
      }

      const data = await response.json();
      const isLiking = data.action === 'liked';
      rememberLike(postId, isLiking);


      // Update local state with actual count from database
      setPosts(prevPosts =>
        prevPosts.map(post => {
          if (post.id === postId) {
            return {
              ...post,
              likes_count: data.likesCount,
              likes: isLiking
                ? [...(post.likes || []), { profile_id: user.id }]
                : post.likes?.filter(like => like.profile_id !== user.id)
            };
          }
          return post;
        })
      );
    } catch (e) {
      console.error('Failed to like post:', e);
      showError('Error', 'Failed to like post');
    }
  }, [user, showError]);

  // Comments are handled within CommentSection component
  // const handleComment = (postId: string) => {
  //   // Reserved for future use
  // };

  // Speed round 2: PostCard is memo'd, but every callback here used to be a
  // new function each render, so any feed state change (a like, a toast)
  // re-rendered every card. Stable now — deps are the real ones.
  const handleReposted = useCallback((created: unknown) => {
    const repost = created as Post;
    setPosts(prev => (prev.some(p => p.id === repost.id) ? prev : [repost, ...prev]));
  }, []);
  const handleCommentCountChange = useCallback((postId: string, newCount: number) => {
    // Update the local state with new comment count
    setPosts(prevPosts =>
      prevPosts.map(post =>
        post.id === postId
          ? { ...post, comments_count: newCount }
          : post
      )
    );
  }, []);

  const handlePostCreated = async (newPost: unknown) => {
    invalidate('/api/posts');

    // For group posts (shared rounds), we need to fetch the complete data with scorecard
    // For regular posts, add immediately to feed
    if (newPost && typeof newPost === 'object' && 'id' in newPost) {
      // Check if it's a group post
      const postData = newPost as { id: string; type?: string; status?: string; post_id?: string | null };

      if (postData.type === 'golf_round') {
        // Group post - refetch to get complete scorecard data. Navigation into
        // the round is the composer's job now (round-route), so this handler
        // only refreshes. The composer already showed a round-specific toast;
        // a second generic one on top of it was just noise.
        await loadFeed();
        setIsCreatePostModalOpen(false);
        return;
      }
      // Regular post - add immediately to top of feed
      setPosts(prevPosts => [newPost as Post, ...prevPosts]);
    } else {
      // Fallback: refetch feed
      await loadFeed();
    }

    setIsCreatePostModalOpen(false);
  };

  const handleEdit = useCallback((postId: string) => {
    const post = postsRef.current.find(p => p.id === postId);
    if (post) {
      setEditingPost(post);
      setIsEditPostModalOpen(true);
    }
  }, []);

  const handlePostUpdated = () => {
    // Refresh the feed when a post is updated. The first page is read through the cache (Nov 7 2026): without this
    // an edit reloaded the page the cache already held — a post switched off the feed stayed on it, an edited caption
    // kept its old words, for up to thirty seconds. Create and delete always invalidated; an edit did not.
    invalidate('/api/posts');
    loadFeed();
    setIsEditPostModalOpen(false);
    setEditingPost(null);
  };

  const handleDelete = useCallback(async (postId: string, mode?: 'delete') => {
    invalidate('/api/posts');
    // Optimistic (Oct 2026): the card leaves at the tap. It used to stay
    // until the server answered — seconds on a slow connection, which read
    // as "nothing happened". A refusal or a failure puts it back in place.
    const before = postsRef.current;
    const index = before.findIndex(post => post.id === postId);
    const removed = index >= 0 ? before[index] : null;
    setPosts(prevPosts => prevPosts.filter(post => post.id !== postId));
    try {
      const response = await fetch(`/api/posts?postId=${postId}${mode === 'delete' ? '&mode=delete' : ''}`, {
        method: 'DELETE',
        credentials: 'include'
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to delete post');
      }

      // Results-kept (241): a bare delete of a result comes back hidden; a
      // delete asked for by name (Oct 2026) is gone for good.
      const body = await response.json().catch(() => ({}));
      if (body.hidden) showNotice('Hidden from your profile', HIDDEN_NOTICE);
      else if (body.deleted) showNotice(COPY.FORMS.DELETED_RESULT_TITLE, COPY.FORMS.DELETED_RESULT_BODY);
    } catch (e) {
      if (removed) {
        setPosts(prevPosts => {
          if (prevPosts.some(post => post.id === postId)) return prevPosts;
          const next = [...prevPosts];
          next.splice(Math.min(index, next.length), 0, removed);
          return next;
        });
      }
      console.error('Failed to delete post:', e);
      // The server's own words when it has some (a refusal names its reason).
      showError('Error', e instanceof Error && e.message ? e.message : 'Failed to delete post');
    }
  }, [showError, showNotice]);

  // Show loading state
  if (loading || !user) {
    // The same view as feed/loading.tsx — one hand-off (PR I, Nov 4 2026).
    return <RouteLoading message="Loading your feed..." detail="Getting everything ready" size="lg" />;
  }

  return (
    <div className="min-h-screen bg-canvas">
      {/* Unified Header */}
      <AppHeader
        showSearch={true}
        onCreatePost={() => openComposer()}
        onCreateSport={() => openComposer(null, { pickSport: true })}
      />

      {/* Main Layout */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 sm:py-6">
        {/* md: two columns from 768px — the whole tablet band used to stack
            the sidebar (suggestions, calendar, club) BELOW the entire
            paginated feed, where nobody ever saw it. */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6">
          {/* Main Content */}
          <div className="md:col-span-7 lg:col-span-8">
            {/* Post Creation Form */}
            <div className="ea-surface rounded-xl p-3 sm:p-4 mb-4 sm:mb-6">
              <div className="flex items-center gap-2 sm:gap-3">
                {/* User Avatar */}
                {profile?.avatar_url ? (
                  <LazyImage
                    src={profile.avatar_url}
                    alt="Your profile"
                    className="w-10 h-10 rounded-full object-cover"
                    width={40}
                    height={40}
                  />
                ) : (
                  <div className="w-10 h-10 bg-gradient-to-br from-violet-500 to-purple-600 rounded-full flex items-center justify-center">
                    <span className="text-white text-sm font-semibold">
                      {getInitials(formatDisplayName(profile?.first_name, null, profile?.last_name, profile?.full_name))}
                    </span>
                  </div>
                )}
                <button
                  onClick={() => openComposer()}
                  className="ea-interactive flex-1 bg-surface-sunken rounded-lg px-3 sm:px-4 py-2.5 text-left text-muted text-sm sm:text-base"
                >
                  Create a post
                </button>
              </div>
              {/* `py-3.5 -my-3.5` grows these from 16px tall to a 44px touch
                  target (Stats and Achievement are icon-only on phones, so they
                  were 20x16). The negative margin cancels the padding for
                  layout, so the row's height and spacing are unchanged — this
                  buys hit area, not visual weight. */}
              <div className="flex items-center justify-between mt-3 pt-3 border-t border-border-subtle">
                <div className="flex items-center gap-2 sm:gap-4">
                  <button onClick={() => openComposer()} className="ea-interactive group flex items-center gap-1.5 sm:gap-2 rounded-lg px-2.5 py-3.5 -my-1 text-tertiary hover:text-primary">
                    <FaIcon icon={faImage} className="text-decor transition-colors duration-[150ms] group-hover:text-green-600 dark:group-hover:text-green-400" />
                    <span className="text-xs sm:text-sm">Photo/Video</span>
                  </button>
                  <button onClick={() => openComposer()} aria-label="Add stats to a post" className="ea-interactive group flex items-center gap-1.5 sm:gap-2 rounded-lg px-2.5 py-3.5 -my-1 text-tertiary hover:text-primary">
                    <FaIcon icon={faChartLine} className="text-decor transition-colors duration-[150ms] group-hover:text-brand-fg" />
                    <span className="text-xs sm:text-sm hidden sm:inline">Stats</span>
                  </button>
                  <button onClick={() => openComposer()} aria-label="Add an achievement to a post" className="ea-interactive group flex items-center gap-1.5 sm:gap-2 rounded-lg px-2.5 py-3.5 -my-1 text-tertiary hover:text-primary">
                    <FaIcon icon={faTrophy} className="text-decor transition-colors duration-[150ms] group-hover:text-amber-500" />
                    <span className="text-xs sm:text-sm hidden sm:inline">Achievement</span>
                  </button>
                </div>
              </div>
            </div>


            {/* Feed scope lenses: All (global), Following (accepted follows
                ∪ self — private posts included where the follow grants them),
                My orgs (public posts from org peers) */}
            {/* A managed athlete (Dec 8 2026): locked or in quiet hours is
                said here, and who manages the account with them (screen 12).
                Both render nothing for anyone else. Kept ABOVE the card
                below, which needs its next sibling. */}
            <ManagedBanner className="mb-4" />
            <ManagedWithStrip className="mb-4" />
            {/* First-run checklist for new accounts — the day-one golfer's
                guidance (self-hiding: age gate, dismissal, all-steps-done). */}
            <GetStartedCard onLogRound={() => openComposer(profileDefaultSport)} />
            {/* "Download the app" — phones and tablets, once. Kept the NEXT
                SIBLING of the card above: globals.css hides it while that
                card shows, so a new account never gets two cards at once. */}
            <InstallCard />
            {/* Phone notifications (248) — only in the installed app, where
                the install card never shows; also waits behind Get Started. */}
            <PushCard />

            {/* Live Now — live rounds from people you follow (sports-app
                ticker; opens the round via the existing deep-link modal).
                BELOW the cards since Oct 28 2026 (Tom): it mounts when its
                poll answers, after first paint, and reserves no space — above
                the cards it pushed Get Started down by its height (a measured
                layout shift whenever a round was live). Here the cards hold
                their place; only the posts below can move, once, while a
                round is live. */}
            <LiveNowStrip />

            <div className="flex gap-2 mb-4 sm:mb-6" role="tablist" aria-label="Feed scope">
              {([['all', 'All'], ['following', 'Following'], ['orgs', 'My orgs']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={feedScope === value}
                  onClick={() => switchScope(value)}
                  className={`px-4 py-2 min-h-[44px] rounded-full text-sm font-medium transition-colors ${
                    feedScope === value
                      ? 'bg-brand text-white'
                      : 'bg-surface text-tertiary border border-border-strong hover:bg-surface-sunken'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Posts Feed */}
            {/* No background or border of its own: each PostCard already draws
                    border-2 border-border-strong, and wrapping them in a box with
                    the SAME fill and the SAME border meant every card edge sat on
                    an identical edge — so nothing read as a card. Letting them sit
                    on the page canvas is what makes the border visible, and it
                    applies to every post equally. */}
            <div className="space-y-4 sm:space-y-6">
              {feedLoading ? (
                <div className="space-y-6">
                  {[1, 2, 3].map(i => (
                    <div key={i} className="bg-surface rounded-lg shadow-md border-2 border-border-strong p-4 animate-pulse mb-6">
                      <div className="flex items-center gap-3 mb-4">
                        <div className="w-10 h-10 bg-gray-200 dark:bg-stone-800 rounded-full"></div>
                        <div className="flex-1">
                          <div className="h-4 bg-gray-200 dark:bg-stone-800 rounded w-24 mb-1"></div>
                          <div className="h-3 bg-gray-200 dark:bg-stone-800 rounded w-16"></div>
                        </div>
                      </div>
                      <div className="aspect-video bg-gray-200 dark:bg-stone-800 rounded-lg mb-4"></div>
                      <div className="h-4 bg-gray-200 dark:bg-stone-800 rounded w-3/4"></div>
                    </div>
                  ))}
                </div>
              ) : posts.length === 0 && feedScope === 'following' ? (
                <div className="bg-surface rounded-lg shadow-md border-2 border-border-strong p-8 text-center">
                  <div className="mb-4 text-violet-500">
                    <FaIcon icon={faUserGroup} className="text-4xl" />
                  </div>
                  <h3 className="text-lg font-medium text-primary mb-2">
                    {noFollowing ? 'Follow some athletes' : 'Your feed is quiet'}
                  </h3>
                  <p className="text-tertiary mb-6">
                    {noFollowing
                      ? 'Posts from athletes you follow show up here once you follow someone.'
                      : 'No posts yet from the athletes you follow.'}
                  </p>
                  {noFollowing && (
                    <Link
                      href="/sports/explore"
                      className="inline-block bg-surface-sunken text-secondary px-6 py-3 rounded-lg hover:bg-gray-200 dark:hover:bg-stone-800 transition-colors font-medium"
                    >
                      <FaIcon icon={faBinoculars} className="mr-2" />
                      Find athletes
                    </Link>
                  )}
                </div>
              ) : posts.length === 0 && feedScope === 'orgs' ? (
                <div className="bg-surface rounded-lg shadow-md border-2 border-border-strong p-8 text-center">
                  <div className="mb-4 text-violet-500">
                    <FaIcon icon={faPeopleGroup} className="text-4xl" />
                  </div>
                  <h3 className="text-lg font-medium text-primary mb-2">
                    {noOrgs ? 'Join a league or club' : 'Your orgs are quiet'}
                  </h3>
                  <p className="text-tertiary mb-6">
                    {noOrgs
                      ? 'Posts from your leagues and clubs show up here once you join one.'
                      : 'No public posts from your leagues and clubs yet.'}
                  </p>
                  {noOrgs && (
                    <Link
                      href="/sports/explore"
                      className="inline-block bg-surface-sunken text-secondary px-6 py-3 rounded-lg hover:bg-gray-200 dark:hover:bg-stone-800 transition-colors font-medium"
                    >
                      <FaIcon icon={faBinoculars} className="mr-2" />
                      Find leagues &amp; clubs
                    </Link>
                  )}
                </div>
              ) : posts.length === 0 ? (
                <div className="bg-surface rounded-lg shadow-md border-2 border-border-strong p-8 text-center">
                  {/* Empty state follows the athlete's declared sport; fully
                      neutral when none is set */}
                  <div className={`mb-4 ${profileDefaultSport ? 'text-green-500' : 'text-violet-500'}`}>
                    <FaIcon icon={profileDefaultSport ? sportIcon(profileDefaultSport) : faUsers} className="text-4xl" />
                  </div>
                  <h3 className="text-lg font-medium text-primary mb-2">
                    {profileDefaultSport
                      ? getEmptyStateMessage(profileDefaultSport)
                      : 'Your feed starts with your first post'}
                  </h3>
                  <p className="text-tertiary mb-6">
                    {profileDefaultSport
                      ? getActivityEncouragement(profileDefaultSport)
                      : 'Share what you’re working on.'}{' '}
                    Following other athletes fills this feed up too.
                  </p>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                    <button
                      onClick={() => openComposer(profileDefaultSport)}
                      className="w-full sm:w-auto bg-green-600 text-white px-6 py-3 rounded-lg hover:bg-green-700 transition-colors font-medium"
                    >
                      {profileDefaultSport ? (
                        <>
                          <FaIcon icon={sportIcon(profileDefaultSport)} className="mr-2" />
                          {COPY.SPORT_ACTIONS.PRIMARY_ACTION(profileDefaultSport)}
                        </>
                      ) : (
                        <>
                          <FaIcon icon={faPlus} className="mr-2" />
                          Create your first post
                        </>
                      )}
                    </button>
                    {/* Was a second create button doing the exact same thing
                        as the primary — now the follow half of the copy gets
                        its CTA (suggestions live below the fold on mobile). */}
                    <Link
                      href="/sports/explore"
                      className="w-full sm:w-auto bg-surface-sunken text-secondary px-6 py-3 rounded-lg hover:bg-gray-200 dark:hover:bg-stone-800 transition-colors font-medium"
                    >
                      <FaIcon icon={faBinoculars} className="mr-2" />
                      Find athletes
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  {posts.map(post => (
                    <PostCard
                      key={post.id}
                      post={post}
                      currentUserId={user.id}
                      onLike={handleLike}
                      onComment={noop}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      onCommentCountChange={handleCommentCountChange}
                      showActions={true}
                      onReposted={handleReposted}
                      onOpen={handleOpenPost}
                    />
                  ))}
                  
                  {hasMore && (
                    <div className="text-center py-4">
                      <button
                        onClick={() => loadFeed(true)}
                        className="bg-surface text-brand-fg border border-brand px-6 py-2 min-h-[44px] rounded-lg hover:bg-brand-soft transition-colors font-medium"
                      >
                        Load More
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <div className="md:col-span-5 lg:col-span-4 space-y-6">
            {/* Quick links to the athlete's sport pages (rounds, trends) —
                adapter-declared; renders nothing for sports without them. */}
            {profile?.sport && (
              <SportQuickLinks sport={profile.sport} variant="card" profileId={user?.id} />
            )}

            {/* Connection Suggestions */}
            {user && (
              <ConnectionSuggestions profileId={user.id} limit={5} compact={true} />
            )}

            {/* Upcoming Events — real calendar widget when the flag is on;
                the coming-soon shell otherwise (prod unchanged). */}
            {user ? (
              <FeedCalendarWidget />
            ) : (
              <div className="bg-surface rounded-lg shadow-sm border border-border p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-bold text-primary">Upcoming Events</h3>
                </div>
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <div className="w-10 h-10 bg-brand-soft rounded-full flex items-center justify-center mb-3">
                    <FaIcon icon={faCalendarDays} className="text-violet-400 text-lg" />
                  </div>
                  <p className="text-sm font-medium text-secondary mb-1">No upcoming events</p>
                  <p className="text-xs text-faint">Tournament and event scheduling is coming soon.</p>
                </div>
              </div>
            )}

            {/* Your clubs & leagues (org connections round) — the long-lived
                "coming soon" placeholder finally replaced with real data. */}
            <YourOrgsCard />
          </div>
        </div>
      </div>

      {/* Create Post Modal */}
      <CreatePostModal
        isOpen={isCreatePostModalOpen}
        onClose={() => {
          setIsCreatePostModalOpen(false);
          setComposerSport(null);
          setComposerPickSport(false);
        }}
        userId={user?.id || ''}
        onPostCreated={handlePostCreated}
        defaultSportKey={composerSport ?? 'general'}
        openSportPicker={composerPickSport}
      />

      {/* Edit Post Modal */}
      {editingPost && (
        <EditPostModal
          isOpen={isEditPostModalOpen}
          onClose={() => {
            setIsEditPostModalOpen(false);
            setEditingPost(null);
          }}
          post={editingPost}
          onPostUpdated={handlePostUpdated}
        />
      )}

      {/* A post opened from its card: the window opens at once on the post the list holds, then refreshes quietly.
          Mounted only while open (the window reads its seed at mount). */}
      {openPost && (
        <PostDetailModal
          key={openPost.id}
          postId={openPost.id}
          isOpen={true}
          onClose={closeOpenPost}
          currentUserId={user?.id}
          initialPost={posts.find(p => p.id === openPost.id)}
          initialMediaIndex={openPost.mediaIndex}
          // A like or a comment inside the window: the card behind it says the same.
          onPostChange={(postId, patch) => setPosts(prev => prev.map(p => (p.id === postId ? { ...p, ...patch } : p)))}
          onDelete={(postId, mode) => {
            handleDelete(postId, mode);
            closeOpenPost();
          }}
          // Close first: EditPostModal must not sit under the window's z-[60] overlay.
          onEdit={(postId) => {
            closeOpenPost();
            handleEdit(postId);
          }}
        />
      )}

      {/* Search-result deep link (/feed?post=) */}
      <Suspense fallback={null}>
        <PostParamReader onPost={setDeepLinkPostId} />
      </Suspense>
      {deepLinkPostId && (
        <PostDetailModal
          postId={deepLinkPostId}
          isOpen={true}
          onClose={() => {
            setDeepLinkPostId(null);
            window.history.replaceState(null, '', '/feed');
          }}
          currentUserId={user?.id}
          // End Round lands here (/feed?post=). Without onDelete the trash
          // used to render and silently no-op — the "delete after end round
          // won't let me" bug. Reuses the list's handler, then closes.
          onDelete={(postId, mode) => {
            handleDelete(postId, mode);
            setDeepLinkPostId(null);
            window.history.replaceState(null, '', '/feed');
          }}
          // Same silent-no-op class for the pencil (Wave 2): the send-back
          // notification deep-links here, and "Edit and resend" IS the edit
          // modal — without onEdit the banner CTA vanished and the pencil
          // no-opped. Close the detail modal first so EditPostModal isn't
          // stacked under its z-[60] overlay.
          onEdit={(postId) => {
            setDeepLinkPostId(null);
            window.history.replaceState(null, '', '/feed');
            handleEdit(postId);
          }}
        />
      )}


      {/* Toast Container */}
    </div>
  );
}