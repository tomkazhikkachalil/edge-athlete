'use client';

import { useState, useEffect, useRef } from 'react';
import { likedFor, rememberLike } from '@/lib/likes/store';
import { createSupabaseBrowserClient } from '@/lib/supabase';
import PostCard from './PostCard';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import FaIcon from '@/components/FaIcon';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faCircleExclamation } from '@/lib/icons/fa/circle-exclamation';
import { faXmark } from '@/lib/icons/fa/xmark';

// PostDetailModal uses a flexible post type to accommodate the PostCard interface
// which includes additional fields like stats_data and media
interface PostData {
  id: string;
  profile_id: string;
  caption: string | null;
  sport_key: string | null;
  visibility: string;
  created_at: string;
  updated_at: string;
  likes_count: number;
  comments_count: number;
  saves_count: number;
  stats_data: Record<string, unknown> | null;
  profile: {
    id: string;
    full_name: string | null;
    first_name?: string | null;
    last_name?: string | null;
    avatar_url: string | null;
    handle?: string | null;
  };
  media: Array<{
    id: string;
    post_id: string;
    media_url: string;
    media_type: 'image' | 'video';
    caption?: string | null;
    position: number;
  }>;
  likes?: { profile_id: string }[];
  saved_posts?: { profile_id: string }[];
  golf_round?: unknown;
  [key: string]: unknown; // Allow additional properties from API
}

interface PostDetailModalProps {
  postId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onNavigate?: (direction: 'prev' | 'next') => void;
  currentUserId?: string;
  showNavigation?: boolean;
  onEdit?: (postId: string) => void;
  onDelete?: (postId: string, mode?: 'delete') => void;
  /** The feed (Dec 18 2026): the post the list already holds. The window opens on it at once, with no spinner, and
   *  refreshes quietly behind. Only for a host that MOUNTS the window when it opens (the seed is read at mount). */
  initialPost?: unknown;
  /** The photo the window opens on (the one tapped in the feed). */
  initialMediaIndex?: number;
  /** A like or a comment count changed inside the window: the list behind it stays true. */
  onPostChange?: (postId: string, patch: { likes_count?: number; comments_count?: number; likes?: { profile_id: string }[] }) => void;
  /** Open the viewer's own score entry as soon as the shared-round scorecard
   *  is available (the feed's "continue scoring" banner). */
}

export default function PostDetailModal({
  postId,
  isOpen,
  onClose,
  onNavigate,
  currentUserId,
  showNavigation = false,
  onEdit,
  onDelete,
  initialPost,
  initialMediaIndex,
  onPostChange,
}: PostDetailModalProps) {
  const seed = initialPost && typeof initialPost === 'object' && (initialPost as { id?: unknown }).id === postId ? (initialPost as PostData) : null;
  const [post, setPost] = useState<PostData | null>(seed);
  // The post on screen: when it is already the one asked for (the feed's seed), the fetch refreshes quietly, with
  // no spinner and no error screen. Declared before the fetch effect on purpose: it has run by the first fetch.
  const shownIdRef = useRef<string | null>(null);
  useEffect(() => {
    shownIdRef.current = post?.id ?? null;
  }, [post]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch post data

  // Loader defined inside the effect and published on a ref: the edit and
  // delete handlers `await fetchPost()` before continuing, and the error
  // state has a retry button. The close branch still resets synchronously.
  const fetchPostRef = useRef<() => Promise<void>>(async () => {});
  const retriedAnonRef = useRef(false);
  useEffect(() => {
    const run = async () => {
        if (!postId) {
          return;
        }

        const quiet = shownIdRef.current === postId;
        if (!quiet) setLoading(true);
        setError(null);

        try {
          // Use API endpoint which handles RLS with admin client
          const response = await fetch(`/api/posts?postId=${postId}`);

          if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to fetch post');
          }

          const { post: data, viewer } = (await response.json()) as { post: PostData | null; viewer?: string | null };

          if (!data) {
            throw new Error('Post not found');
          }

          // The liked flag is trusted only from a read that resolved THIS
          // viewer; a read that resolved nobody while we are signed in is the
          // intermittent auth miss behind the empty heart — ask once more.
          if (viewer && viewer === currentUserId) {
            rememberLike(data.id, !!data.likes?.some(l => l.profile_id === currentUserId));
          } else if (!viewer && currentUserId && !retriedAnonRef.current) {
            retriedAnonRef.current = true;
            setTimeout(() => { void fetchPostRef.current(); }, 400);
          }

          // Fetch saved_posts status for current user
          const supabase = createSupabaseBrowserClient();
          const { data: savedPosts } = await supabase
            .from('saved_posts')
            .select('profile_id')
            .eq('post_id', postId);

          // Transform data to match PostCard interface (API already formats most of it)
          const transformedPost: PostData = {
            ...data,
            stats_data: data.stats_data ?? null,
            media: data.media || [],
            // Add saved_posts if user is logged in
            saved_posts: savedPosts || []
          };

          setPost(transformedPost);
        } catch (err: unknown) {
          console.error('Error fetching post:', err);
          // A quiet refresh that failed leaves the post that is on screen; only a first load shows the error.
          if (!quiet) setError(err instanceof Error ? err.message : 'Failed to load post');
        } finally {
          setLoading(false);
        }
    };
    fetchPostRef.current = run;
    if (isOpen && postId) run();
    // currentUserId is a dependency on purpose: a modal opened before auth
    // boot finished refetches once the viewer is known (the liked flag is
    // trusted only from a read that resolved them).
  }, [isOpen, postId, currentUserId]);

  // Clearing on close is state SYNCHRONISATION, not a side effect, so it runs
  // during render (the EventDetailModal pattern) — the previous post never
  // paints for a frame on reopen, and it keeps the effect free of a
  // synchronous setState.
  const [syncedOpen, setSyncedOpen] = useState(isOpen);
  if (syncedOpen !== isOpen) {
    setSyncedOpen(isOpen);
    if (!isOpen) {
      setPost(null);
      setLoading(false);
      setError(null);
    }
  }

  // Body scroll lock while open — refcounted hook, NOT raw body.style:
  // several always-mounted instances coexist per page (media grid, Featured
  // row, deep link), and a closed instance's raw-style cleanup used to unlock
  // scroll while another instance was open.
  useBodyScrollLock(isOpen);

  // Handle ESC key to close — the TOPMOST layer only (LargerWindow's rule).
  // A dialog opened over this modal (the challenge composer, a confirm)
  // owns the key while it is up: it sits after this root in the document.
  // Closing here anyway unmounted the composer mid-message, skipping its
  // discard confirm (the Play review, Sep 29 2026).
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isOpen) return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      const top = dialogs.length > 0 ? dialogs[dialogs.length - 1] : null;
      if (top && rootRef.current && rootRef.current.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_FOLLOWING) return;
      onClose();
    };

    if (isOpen) {
      window.addEventListener('keydown', handleEsc);
    }

    return () => {
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen, onClose]);

  // Handle arrow keys for navigation
  useEffect(() => {
    if (!isOpen || !showNavigation || !onNavigate) return;

    const handleKeyNav = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        onNavigate('prev');
      } else if (e.key === 'ArrowRight') {
        onNavigate('next');
      }
    };

    window.addEventListener('keydown', handleKeyNav);
    return () => window.removeEventListener('keydown', handleKeyNav);
  }, [isOpen, showNavigation, onNavigate]);

  // Handle like update
  const handleLike = async (postId: string, nextLiked?: boolean) => {
    if (!post || !currentUserId) return;

    // The card already flipped its heart (and the tab's memory); take its
    // intent rather than re-deriving — re-deriving from the store the card
    // just wrote inverted the toggle (Oct 4 2026).
    const liking = typeof nextLiked === 'boolean' ? nextLiked : !likedFor(post.id, post.likes, currentUserId);
    const newLikesCount = Math.max(0, post.likes_count + (liking ? 1 : -1));

    // Optimistic update
    setPost({
      ...post,
      likes_count: newLikesCount,
      likes: liking
        ? [...(post.likes || []).filter((like) => like.profile_id !== currentUserId), { profile_id: currentUserId }]
        : post.likes?.filter((like) => like.profile_id !== currentUserId)
    });

    // Call API
    try {
      const response = await fetch('/api/posts/like', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId, profileId: currentUserId })
      });

      if (!response.ok) {
        // Revert on error
        await fetchPostRef.current();
      } else {
        const data = await response.json();
        // The server's answer is the truth the tab remembers.
        const liked = data.action === 'liked';
        rememberLike(postId, liked);
        setPost((prev) => prev ? ({
          ...prev,
          likes_count: data.likesCount,
          likes: liked ? [{ profile_id: currentUserId }] : []
        }) : null);
        onPostChange?.(postId, { likes_count: data.likesCount, likes: liked ? [{ profile_id: currentUserId }] : [] });
      }
    } catch (err) {
      console.error('Error toggling like:', err);
      await fetchPostRef.current();
    }
  };

  const handleCommentCountChange = (postId: string, newCount: number) => {
    setPost((prev) => prev ? ({
      ...prev,
      comments_count: newCount
    }) : null);
    onPostChange?.(postId, { comments_count: newCount });
  };

  if (!isOpen) return null;

  return (
    <div ref={rootRef} data-post-detail className="fixed inset-0 z-[60] flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/75"
        onClick={onClose}
      />

      {/* Modal Content */}
      <div className="relative w-full max-w-4xl max-h-modal bg-surface-raised rounded-lg shadow-xl overflow-hidden mx-4">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-2 right-2 z-10 w-11 h-11 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
          aria-label="Close"
        >
          <FaIcon icon={faXmark} className="text-sm" />
        </button>

        {/* Navigation Buttons */}
        {showNavigation && onNavigate && (
          <>
            <button
              onClick={() => onNavigate('prev')}
              className="absolute left-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
              aria-label="Previous post"
            >
              <FaIcon icon={faChevronLeft} />
            </button>
            <button
              onClick={() => onNavigate('next')}
              className="absolute right-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 bg-black/50 hover:bg-black/70 text-white rounded-full flex items-center justify-center transition-colors"
              aria-label="Next post"
            >
              <FaIcon icon={faChevronRight} />
            </button>
          </>
        )}

        {/* Content. pt-14 clears the floating close button — it used to sit
            directly on top of the PostCard's own pin/edit/delete cluster, so
            closing the modal could delete a post instead. */}
        {/* p-2 below sm: the modal's padding was the whole 32px delta that
            made PostCard's author row wrap at 390px when the feed didn't. */}
        <div className="overflow-y-auto max-h-modal p-2 pt-14 sm:p-6 sm:pt-14">
          {loading && (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
            </div>
          )}

          {error && (
            <div className="text-center py-12">
              <div className="text-red-500 mb-4">
                <FaIcon icon={faCircleExclamation} className="text-4xl" />
              </div>
              <p className="text-secondary">{error}</p>
              <button
                onClick={() => fetchPostRef.current()}
                className="mt-4 px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover"
              >
                Try Again
              </button>
            </div>
          )}

          {!loading && !error && post && (
            <PostCard
              post={post as never}
              currentUserId={currentUserId}
              onLike={handleLike}
              onEdit={onEdit}
              onDelete={onDelete}
              // The live card's own Delete removed the round: nothing left to show.
              onRemoved={onClose}
              onCommentCountChange={handleCommentCountChange}
              showActions={true}
              // Inside the window a tap on the photo opens it full screen (Dec 18 2026).
              mediaViewer
              initialMediaIndex={initialMediaIndex}
            />
          )}
        </div>
      </div>
    </div>
  );
}
