'use client';

import { ACCOUNT_LOCKED } from '@/lib/family/safety';
import { useState, useEffect, useCallback, useRef, useMemo, useReducer } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Comment } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import ConfirmModal from '@/components/ConfirmModal';
import ActionMenu from '@/components/ActionMenu';
import ReportSheet from '@/components/tickets/ReportSheet';
import EmojiPickerButton from '@/components/EmojiPickerButton';
import GifPickerModal from '@/components/GifPickerModal';
import {
  CHEVRON_PX,
  COMPOSER_MIN_HEIGHT,
  COMPOSER_MAX_HEIGHT,
  LEADING_OPEN_PX,
  composerLeadingReducer,
  composerTextareaHeight,
  initialLeadingOpen,
} from '@/components/messages/composer-layout';
import { flattenReplies, collectDescendantIds, commentAuthorHref } from '@/lib/comment-thread';
import MentionText, { type MentionResolvedProfile } from '@/components/MentionText';
import MentionSuggestions from '@/components/MentionSuggestions';
import { useMentionTypeahead, type MentionCandidate } from '@/hooks/useMentionTypeahead';
import FaIcon from '@/components/FaIcon';
import { faBan } from '@/lib/icons/fa/ban';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faClock } from '@/lib/icons/fa/clock';
import { faComment } from '@/lib/icons/fa/comment';
import { faHeart } from '@/lib/icons/fa/heart';
import { faHeartRegular } from '@/lib/icons/fa/heart-regular';
import { faPaperPlane } from '@/lib/icons/fa/paper-plane';
import { faRotateLeft } from '@/lib/icons/fa/rotate-left';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faThumbtack } from '@/lib/icons/fa/thumbtack';
import { faTrash } from '@/lib/icons/fa/trash';
import { faUserShield } from '@/lib/icons/fa/user-shield';
import { faXmark } from '@/lib/icons/fa/xmark';
import { faFlag } from '@/lib/icons/fa/flag';

/** Comments' typeahead source: public ∪ my accepted follows (server-gated). */
async function searchMentionCandidates(query: string): Promise<MentionCandidate[]> {
  if (query.length < 1) return [];
  try {
    const res = await fetch(`/api/mentions/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.profiles ?? []) as MentionCandidate[];
  } catch {
    return [];
  }
}

interface CommentSectionProps {
  postId: string;
  postOwnerId?: string;
  initialCommentsCount?: number;
  isOpen?: boolean;
  onCommentCountChange?: (newCount: number) => void;
}

export default function CommentSection({
  postId,
  postOwnerId,
  initialCommentsCount = 0,
  isOpen,
  onCommentCountChange
}: CommentSectionProps) {
  const { user, activeProfile, managedProfiles } = useAuth();
  const [comments, setComments] = useState<Comment[]>([]);
  // The next page of threads (Nov 6 2026): the list is thirty roots at a time.
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [commentsCount, setCommentsCount] = useState(initialCommentsCount);
  const [newComment, setNewComment] = useState('');
  const [gifUrl, setGifUrl] = useState<string | null>(null);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [error, setError] = useState('');
  const [likingComments, setLikingComments] = useState<Set<string>>(new Set());
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyGifUrl, setReplyGifUrl] = useState<string | null>(null);
  const [showReplyGifPicker, setShowReplyGifPicker] = useState(false);
  const commentInputRef = useRef<HTMLTextAreaElement>(null);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  // Anchors for the portaled mention dropdown (spans the composer row).
  const mainRowRef = useRef<HTMLDivElement>(null);
  const replyRowRef = useRef<HTMLDivElement>(null);
  // handle → {id, handle, name} for every mention hydrated from the API;
  // grows as new comments post. MentionText renders only tokens found here,
  // and shows `name` (the person's chosen name) in place of the @handle.
  const [mentionMap, setMentionMap] = useState<Record<string, MentionResolvedProfile>>({});
  // iMessage-style leading cluster (emoji + GIF), one per composer: typing
  // collapses it to a chevron; the chevron brings it back; posting reopens.
  // Same tested reducer as MessageInput — never fork the latch rules.
  const [{ leadingOpen: mainLeadingOpen }, dispatchMainLeading] = useReducer(
    composerLeadingReducer,
    undefined,
    initialLeadingOpen
  );
  const [{ leadingOpen: replyLeadingOpen }, dispatchReplyLeading] = useReducer(
    composerLeadingReducer,
    undefined,
    initialLeadingOpen
  );

  const mergeMentionProfiles = useCallback(
    (profiles?: MentionResolvedProfile[]) => {
      if (!profiles || profiles.length === 0) return;
      setMentionMap(prev => {
        const next = { ...prev };
        for (const p of profiles) next[p.handle.toLowerCase()] = p;
        return next;
      });
    },
    []
  );

  const resolveMention = useCallback(
    (handle: string) => mentionMap[handle] ?? null,
    [mentionMap]
  );

  const mentionTypeahead = useMentionTypeahead({
    value: newComment,
    setValue: setNewComment,
    textareaRef: commentInputRef,
    getCandidates: searchMentionCandidates,
  });

  const replyMentionTypeahead = useMentionTypeahead({
    value: replyText,
    setValue: setReplyText,
    textareaRef: replyInputRef,
    getCandidates: searchMentionCandidates,
  });

  // Organize comments into threads
  const { rootComments, repliesByParent } = useMemo(() => {
    const roots: Comment[] = [];
    const replies: Record<string, Comment[]> = {};

    comments.forEach(comment => {
      if (comment.parent_comment_id) {
        if (!replies[comment.parent_comment_id]) {
          replies[comment.parent_comment_id] = [];
        }
        replies[comment.parent_comment_id].push(comment);
      } else {
        roots.push(comment);
      }
    });

    // Sort roots: pinned first, then by likes (desc), then chronological
    roots.sort((a, b) => {
      if (a.is_pinned && !b.is_pinned) return -1;
      if (!a.is_pinned && b.is_pinned) return 1;
      const likeDiff = (b.likes_count || 0) - (a.likes_count || 0);
      if (likeDiff !== 0) return likeDiff;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });

    // Sort replies chronologically within each parent
    Object.values(replies).forEach(arr => {
      arr.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    });

    return { rootComments: roots, repliesByParent: replies };
  }, [comments]);


  // Inlined cancellable IIFE (the rule flags the call site of a setState-ing
  // function invoked from an effect).
  useEffect(() => {
    if (!showComments) return;
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setError('');
      try {
        const response = await fetch(`/api/comments?postId=${postId}`);
        if (!response.ok) throw new Error('Failed to fetch comments');

        const data = await response.json();
        if (cancelled) return;
        setComments(data.comments || []);
        setHasMore(!!data.hasMore);
        setNextOffset(typeof data.nextOffset === 'number' ? data.nextOffset : 0);
        mergeMentionProfiles(data.mentionProfiles);
      } catch (e) {
        console.error('Failed to load comments:', e);
        if (!cancelled) setError('Failed to load comments');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showComments, postId, mergeMentionProfiles]);

  // The next page of threads, merged by id (a reply posted meanwhile, or a
  // root that moved between pages as its likes changed, never doubles).
  const loadMoreComments = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const response = await fetch(`/api/comments?postId=${postId}&offset=${nextOffset}`);
      if (!response.ok) throw new Error('Failed to fetch comments');
      const data = await response.json();
      setComments(prev => {
        const seen = new Set(prev.map(c => c.id));
        return [...prev, ...((data.comments || []) as Comment[]).filter(c => !seen.has(c.id))];
      });
      setHasMore(!!data.hasMore);
      setNextOffset(typeof data.nextOffset === 'number' ? data.nextOffset : nextOffset);
      mergeMentionProfiles(data.mentionProfiles);
    } catch (e) {
      console.error('Failed to load more comments:', e);
    } finally {
      setLoadingMore(false);
    }
  };

  // Both mirror props — synchronise during render so neither is a frame late.
  const [syncedProps, setSyncedProps] = useState({ isOpen, initialCommentsCount });
  if (
    syncedProps.isOpen !== isOpen ||
    syncedProps.initialCommentsCount !== initialCommentsCount
  ) {
    setSyncedProps({ isOpen, initialCommentsCount });
    if (isOpen) setShowComments(true);
    setCommentsCount(initialCommentsCount);
  }

  // Auto-grow: measure with height reset to auto so shrinking works too.
  // Bounds come from composer-layout so comments and messages can't drift.
  const resizeTextarea = (ta: HTMLTextAreaElement | null) => {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = composerTextareaHeight(ta.scrollHeight) + 'px';
  };

  // Height is derived from the COMMITTED value, not from event timing: the
  // post-submit clear happens in an async continuation, and a rAF-scheduled
  // re-measure raced React's commit and froze the box at its grown height.
  // An effect keyed on the value always measures what's actually rendered.
  useEffect(() => {
    resizeTextarea(commentInputRef.current);
  }, [newComment]);

  useEffect(() => {
    if (replyingTo) resizeTextarea(replyInputRef.current);
  }, [replyText, replyingTo]);

  const handleEmojiSelect = (emoji: string) => {
    const input = commentInputRef.current;
    const pos = input?.selectionStart ?? newComment.length;
    const next = newComment.slice(0, pos) + emoji + newComment.slice(pos);
    setNewComment(next);
    requestAnimationFrame(() => {
      if (input) {
        input.focus();
        input.setSelectionRange(pos + emoji.length, pos + emoji.length);
      }
    });
  };

  const handleReplyEmojiSelect = (emoji: string) => {
    const input = replyInputRef.current;
    const pos = input?.selectionStart ?? replyText.length;
    const next = replyText.slice(0, pos) + emoji + replyText.slice(pos);
    setReplyText(next);
    requestAnimationFrame(() => {
      if (input) {
        input.focus();
        input.setSelectionRange(pos + emoji.length, pos + emoji.length);
      }
    });
  };

  const handleGifSelect = (url: string) => {
    setGifUrl(url);
    setShowGifPicker(false);
  };

  const handleReplyGifSelect = (url: string) => {
    setReplyGifUrl(url);
    setShowReplyGifPicker(false);
  };

  const handleSubmitComment = async (e?: React.FormEvent) => {
    e?.preventDefault();
    // Read the LIVE value, not the render closure: an Enter that lands in
    // the same frame as the last input event sees stale state — the guard
    // below would silently no-op (or post one keystroke short).
    const text = commentInputRef.current?.value ?? newComment;
    if (!text.trim() && !gifUrl) return;
    if (!user) return;

    setIsSubmitting(true);
    setError('');
    try {
      const response = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId,
          content: text.trim() || null,
          gif_url: gifUrl || null,
          // Guardian "Posting as" — same contract as the post composer.
          ...(activeProfile ? { targetProfileId: activeProfile.id } : {}),
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Failed to post comment');
      setComments(prev => [...prev, data.comment]);
      mergeMentionProfiles(data.mentionProfiles);
      setNewComment('');
      setGifUrl(null);
      dispatchMainLeading({ type: 'SENT' });

      const newCount = data.commentsCount ?? comments.length + 1;
      setCommentsCount(newCount);
      onCommentCountChange?.(newCount);
    } catch (e) {
      console.error('Failed to post comment:', e);
      setError(e instanceof Error ? e.message : 'Failed to post comment');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitReply = async (parentCommentId: string) => {
    // Live value for the same stale-closure reason as handleSubmitComment.
    const text = replyInputRef.current?.value ?? replyText;
    if (!text.trim() && !replyGifUrl) return;
    if (!user) return;

    setIsSubmitting(true);
    setError('');
    try {
      const response = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId,
          content: text.trim() || null,
          gif_url: replyGifUrl || null,
          parentCommentId,
          // Guardian "Posting as" — same contract as the post composer.
          ...(activeProfile ? { targetProfileId: activeProfile.id } : {}),
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Failed to post reply');
      setComments(prev => [...prev, data.comment]);
      mergeMentionProfiles(data.mentionProfiles);
      setReplyText('');
      setReplyGifUrl(null);
      setReplyingTo(null);

      const newCount = data.commentsCount ?? comments.length + 1;
      setCommentsCount(newCount);
      onCommentCountChange?.(newCount);
    } catch (e) {
      console.error('Failed to post reply:', e);
      setError(e instanceof Error ? e.message : 'Failed to post reply');
    } finally {
      setIsSubmitting(false);
    }
  };

  // C3 (Sep 2026): ConfirmModal, not the legacy native confirm.
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<string | null>(null);
  const handleDeleteComment = async (commentId: string) => {
    try {
      const response = await fetch(`/api/comments?commentId=${commentId}`, {
        method: 'DELETE'
      });

      if (!response.ok) throw new Error('Failed to delete comment');

      const data = await response.json();
      // Remove the comment and any replies to it
      // Drop the whole subtree locally — the DB cascade already deleted it;
      // a one-level filter left grandchildren lingering until refetch.
      const descendants = collectDescendantIds(commentId, repliesByParent);
      setComments(prev => prev.filter(c => c.id !== commentId && !descendants.has(c.id)));

      const newCount = data.commentsCount ?? Math.max(0, comments.length - 1);
      setCommentsCount(newCount);
      onCommentCountChange?.(newCount);
    } catch (e) {
      console.error('Failed to delete comment:', e);
      setError('Failed to delete comment');
    }
  };

  // Send-back resubmit (129): the author of a sent-back comment fixes the
  // text inline; the scoped 'edit' PATCH flips it back to pending_approval.
  const [sendBackEdit, setSendBackEdit] = useState<{ id: string; text: string } | null>(null);
  const [resending, setResending] = useState(false);

  const resendComment = async (comment: Comment) => {
    if (!sendBackEdit || resending) return;
    setResending(true);
    setError('');
    try {
      const response = await fetch('/api/comments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commentId: comment.id,
          postId: comment.post_id,
          action: 'edit',
          content: sendBackEdit.text,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not resend the comment');
      setComments(prev =>
        prev.map(c =>
          c.id === comment.id
            ? { ...c, content: sendBackEdit.text.trim() || null, status: 'pending_approval', review_note: null }
            : c
        )
      );
      setSendBackEdit(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not resend the comment');
    } finally {
      setResending(false);
    }
  };

  const handleLikeComment = async (commentId: string) => {
    if (!user || likingComments.has(commentId)) return;

    setLikingComments(prev => new Set(prev).add(commentId));

    try {
      const response = await fetch('/api/comments/like', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commentId })
      });

      if (!response.ok) throw new Error('Failed to like comment');

      const data = await response.json();

      setComments(prevComments =>
        prevComments.map(comment =>
          comment.id === commentId
            ? {
                ...comment,
                likes_count: data.likes_count,
                comment_likes: data.isLiked
                  ? [...(comment.comment_likes || []), { profile_id: user.id }]
                  : (comment.comment_likes || []).filter(like => like.profile_id !== user.id)
              }
            : comment
        )
      );
    } catch (e) {
      console.error('Failed to like comment:', e);
      setError('Failed to like comment');
    } finally {
      setLikingComments(prev => {
        const newSet = new Set(prev);
        newSet.delete(commentId);
        return newSet;
      });
    }
  };

  const handlePinComment = async (commentId: string, isPinned: boolean) => {
    try {
      const response = await fetch('/api/comments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commentId,
          postId,
          action: isPinned ? 'unpin' : 'pin'
        })
      });

      if (!response.ok) throw new Error('Failed to pin comment');

      // Update local state
      setComments(prev =>
        prev.map(c => ({
          ...c,
          is_pinned: c.id === commentId ? !isPinned : (isPinned ? c.is_pinned : false)
        }))
      );
    } catch (e) {
      console.error('Failed to pin comment:', e);
      setError('Failed to pin comment');
    }
  };

  const formatTimeAgo = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    const weeks = Math.floor(days / 7);
    if (weeks < 4) return `${weeks}w ago`;
    return date.toLocaleDateString();
  };

  const isPostOwner = user?.id === postOwnerId;
  const [reportCommentId, setReportCommentId] = useState<string | null>(null);
  const [reportTargetProfileId, setReportTargetProfileId] = useState<string | null>(null);

  // Render a single comment at a visual depth (0 root, 1 reply, 2 = the
  // flattened cap — see src/lib/comment-thread.ts for the policy).
  const renderComment = (comment: Comment, depth: number = 0) => {
    const isReply = depth > 0;
    const avatarSize = isReply ? 24 : 32;
    const avatarClass = isReply
      ? 'w-6 h-6 rounded-full'
      : 'w-8 h-8 rounded-full';
    const displayName = formatDisplayName(
      comment.profile?.first_name,
      null,
      comment.profile?.last_name,
      comment.profile?.full_name
    );
    // The commenter's picture and name lead to their profile (they were plain
    // text until Oct 2026 — only @mentions linked). One rule, in comment-thread.
    const authorHref = commentAuthorHref(
      comment.profile ? { id: comment.profile_id, handle: comment.profile.handle } : null,
      user?.id
    );
    const avatar = comment.profile?.avatar_url ? (
      <Image
        src={comment.profile.avatar_url}
        alt={displayName}
        width={avatarSize}
        height={avatarSize}
        className={`${avatarClass} object-cover`}
      />
    ) : (
      <div className={`${avatarClass} bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-white font-semibold ${isReply ? 'text-[10px]' : 'text-xs'}`}>
        {getInitials(displayName)}
      </div>
    );
    const isLiked = comment.comment_likes?.some(like => like.profile_id === user?.id) ?? false;
    const replyCount = repliesByParent[comment.id]?.length || 0;

    return (
      <div key={comment.id} data-depth={depth} className="flex gap-3">
        {/* Avatar */}
        <div className="flex-shrink-0">
          {authorHref ? (
            // The name beside it is the link a keyboard or screen reader
            // meets; this one is the same destination for a finger. Padding
            // with a matching negative margin: a 44px target, nothing moves.
            <Link
              href={authorHref}
              data-comment-author="avatar"
              aria-hidden="true"
              tabIndex={-1}
              className={`block rounded-full ${isReply ? 'p-2.5 -m-2.5' : 'p-1.5 -m-1.5'}`}
            >
              {avatar}
            </Link>
          ) : (
            avatar
          )}
        </div>

        {/* Comment content */}
        <div className="flex-1 min-w-0">
          <div className="bg-surface-muted rounded-lg px-3 py-2">
            <div className="flex items-center justify-between gap-2 mb-1">
              {/* min-w-0 + truncate: a long name shrinks rather than push
                  Pin / Delete / the menu off a 375px card. */}
              <div className="flex items-center gap-2 min-w-0">
                {authorHref ? (
                  <Link
                    href={authorHref}
                    data-comment-author="name"
                    className="font-semibold text-sm text-primary hover:text-brand-fg transition-colors truncate py-2 -my-2"
                  >
                    {displayName}
                  </Link>
                ) : (
                  <span className="font-semibold text-sm text-primary truncate">
                    {displayName}
                  </span>
                )}
                {comment.is_pinned && (
                  <span className="flex items-center gap-1 flex-shrink-0 text-xs text-amber-600 dark:text-amber-400 font-medium">
                    <FaIcon icon={faThumbtack} className="text-[10px]" />
                    Pinned
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {/* Pin/Unpin button (post owner only, root comments only) */}
                {isPostOwner && depth === 0 && (
                  <button
                    onClick={() => handlePinComment(comment.id, !!comment.is_pinned)}
                    className={`text-xs transition-colors min-w-[44px] min-h-[44px] -m-3 inline-flex items-center justify-center ${
                      comment.is_pinned
                        ? 'text-amber-600 dark:text-amber-400 hover:text-amber-700'
                        : 'text-faint hover:text-amber-600'
                    }`}
                    title={comment.is_pinned ? 'Unpin comment' : 'Pin comment'}
                  >
                    <FaIcon icon={faThumbtack} />
                  </button>
                )}
                {/* Delete button — own comments, plus a guardian moderating
                    their managed athlete's (incl. ones written acting-as). */}
                {(user?.id === comment.profile_id ||
                  managedProfiles.some(mp => mp.id === comment.profile_id)) && (
                  <button
                    onClick={() => setConfirmDeleteCommentId(comment.id)}
                    className="text-xs text-red-600 dark:text-red-400 hover:text-red-700 min-w-[44px] min-h-[44px] -m-3 inline-flex items-center justify-center"
                    title="Delete comment"
                  >
                    <FaIcon icon={faTrash} />
                  </button>
                )}
                {/* Spec 2: a comment that is not yours (nor a managed athlete's) can be reported. */}
                {user && user.id !== comment.profile_id && !managedProfiles.some(mp => mp.id === comment.profile_id) && (
                  <ActionMenu
                    ariaLabel="Comment options"
                    triggerTestAttr="comment-menu"
                    triggerClassName="-m-3"
                    items={[{ key: 'report', label: 'Report comment', icon: faFlag, onSelect: () => { setReportTargetProfileId(comment.profile_id); setReportCommentId(comment.id); } }]}
                  />
                )}
              </div>
            </div>
            {sendBackEdit?.id === comment.id ? (
              <div className="mt-1">
                <textarea
                  value={sendBackEdit.text}
                  onChange={e => setSendBackEdit({ id: comment.id, text: e.target.value })}
                  rows={3}
                  className="w-full border border-border-strong rounded-lg px-3 py-2 text-sm text-primary bg-surface resize-none"
                  aria-label="Edit your comment"
                />
                <div className="flex gap-2 mt-1">
                  <button
                    type="button"
                    disabled={resending}
                    onClick={() => void resendComment(comment)}
                    className="px-3 py-2 min-h-[44px] bg-brand hover:bg-brand-hover text-white rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {resending ? 'Sending…' : 'Send for review'}
                  </button>
                  <button
                    type="button"
                    disabled={resending}
                    onClick={() => setSendBackEdit(null)}
                    className="px-3 py-2 min-h-[44px] border border-border-strong rounded-lg text-xs font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              comment.content && (
                <p className="text-sm text-primary whitespace-pre-wrap break-words">
                  <MentionText text={comment.content} resolve={resolveMention} />
                </p>
              )
            )}
            {comment.gif_url && (
              // Raw <img>: animated Giphy GIF. The optimizer streams animated
              // sources through unchanged (zero bytes saved, one billable
              // transformation), and max-h-40/max-w-xs means the intrinsic
              // size is genuinely unknown — there is no honest width/height.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={comment.gif_url}
                alt="GIF"
                className="mt-1 rounded-lg max-h-40 max-w-xs"
                loading="lazy"
              />
            )}
          </div>

          {/* Guardian send-back note (129) — its own wrapping line; only the
              author ever receives changes_requested rows. */}
          {comment.status === 'changes_requested' && comment.review_note && (
            <p className="mt-1 px-3 text-xs text-amber-700 dark:text-amber-300 whitespace-pre-wrap break-words">
              Your guardian: “{comment.review_note}”
            </p>
          )}

          {/* Action bar */}
          <div className="mt-1 px-3 flex items-center gap-3 text-xs text-muted">
            <span>{formatTimeAgo(comment.created_at)}</span>

            {/* Moderation (095): only the author ever receives non-published
                rows, so these chips are self-view only by construction. */}
            {comment.status === 'pending_approval' && (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <FaIcon icon={faClock} />
                Held for your guardian&apos;s review
              </span>
            )}
            {comment.status === 'rejected' && (
              <span className="inline-flex items-center gap-1 text-red-500 dark:text-red-400">
                <FaIcon icon={faBan} />
                Not approved
              </span>
            )}
            {/* Send-back (129): author-only by construction, same as above.
                The note itself renders on its own line above this bar — a
                truncated span in this non-wrapping row collapsed to zero
                width at 375px (phone-parity catch). */}
            {comment.status === 'changes_requested' && (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 shrink-0">
                <FaIcon icon={faRotateLeft} />
                Sent back
                {user?.id === comment.profile_id && sendBackEdit?.id !== comment.id && (
                  <button
                    type="button"
                    onClick={() => setSendBackEdit({ id: comment.id, text: comment.content ?? '' })}
                    className="font-semibold underline shrink-0 min-h-[44px] -my-3 px-1"
                  >
                    Edit and resend
                  </button>
                )}
              </span>
            )}

            {/* Attribution (093): a guardian wrote this on the athlete's
                behalf — say so, quietly. */}
            {comment.created_by && comment.created_by.id !== comment.profile_id && (
              <span className="inline-flex items-center gap-1 min-w-0">
                <FaIcon icon={faUserShield} />
                <span className="truncate">
                  via {formatDisplayName(comment.created_by.first_name, null, comment.created_by.last_name, comment.created_by.full_name)}
                </span>
              </span>
            )}

            {/* Like button */}
            {user && (
              <button
                onClick={() => handleLikeComment(comment.id)}
                disabled={likingComments.has(comment.id)}
                className={`flex items-center gap-1 transition-colors py-2 px-2 -mx-1 ${
                  isLiked
                    ? 'text-red-600 dark:text-red-400 hover:text-red-700'
                    : 'text-muted hover:text-red-600'
                } disabled:opacity-50`}
                title="Like comment"
              >
                <FaIcon icon={isLiked ? faHeart : faHeartRegular} />
                {comment.likes_count ? (
                  <span className="font-medium">{comment.likes_count}</span>
                ) : null}
              </button>
            )}

            {/* Reply — on every comment, any depth. Answering a reply
                prefills @handle so the flattened thread reads as directed
                (visual depth caps at 2; data keeps the true parent). */}
            {user && (
              <button
                onClick={() => {
                  const closing = replyingTo === comment.id;
                  const prefill =
                    !closing && depth >= 1 && comment.profile?.handle
                      ? `@${comment.profile.handle} `
                      : '';
                  setReplyingTo(closing ? null : comment.id);
                  setReplyText(prefill);
                  setReplyGifUrl(null);
                  // Fresh reply form always mounts with the cluster
                  // collapsed — on a phone the open cluster + send/cancel
                  // squeezed the box to ~140px; emoji/GIF are one chevron
                  // tap away (Messages' own tradeoff).
                  dispatchReplyLeading({ type: 'TEXT_CHANGED', text: 'collapse' });
                  requestAnimationFrame(() => replyInputRef.current?.focus());
                }}
                className="text-muted hover:text-brand-fg transition-colors font-medium py-2 px-2 -mx-1"
              >
                Reply{replyCount > 0 ? ` (${replyCount})` : ''}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Render the reply input form. Rendered at the LIST level, directly under
  // the target comment's row but OUTSIDE every indent wrapper — on a phone
  // the accumulated indents left the box ~half the card wide (Tom's report);
  // a composer earns full width, the drop-under position is what ties it to
  // its target.
  const renderReplyForm = (parentCommentId: string) => (
    <div className="mt-2">
      {/* Reply GIF preview */}
      {replyGifUrl && (
        <div className="relative inline-block mb-2">
          {/* Raw <img>: animated Giphy GIF, fixed height + auto width — no
              honest intrinsic dimensions to hand <Image>. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={replyGifUrl} alt="GIF" className="h-16 rounded-lg border border-border object-cover" />
          {/* Padding grows the 20px circle to a ~40px hit area; the visual
              circle lives on the inner span so the design doesn't change. */}
          <button
            type="button"
            onClick={() => setReplyGifUrl(null)}
            aria-label="Remove GIF"
            className="absolute -top-4 -right-4 p-3 group"
          >
            <span className="w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center group-hover:bg-red-600">
              <FaIcon icon={faXmark} className="text-xs" />
            </span>
          </button>
        </div>
      )}
      <div ref={replyRowRef} className="relative flex items-end gap-1">
        {/* Portaled dropdown spans this row (full composer width). */}
        <MentionSuggestions
          open={replyMentionTypeahead.open}
          candidates={replyMentionTypeahead.candidates}
          activeIndex={replyMentionTypeahead.activeIndex}
          anchorRef={replyRowRef}
          onHover={replyMentionTypeahead.setActiveIndex}
          onSelect={replyMentionTypeahead.select}
          onClose={replyMentionTypeahead.close}
        />
        {/* Leading cluster (emoji + GIF): collapses to a chevron while
            typing so the text box keeps the width (MessageInput's latch). */}
        <div className="shrink-0 flex items-end">
          <div
            className="overflow-hidden transition-[width,opacity] duration-200 ease-out"
            style={{ width: replyLeadingOpen ? 0 : CHEVRON_PX, opacity: replyLeadingOpen ? 0 : 1 }}
            inert={replyLeadingOpen}
            aria-hidden={replyLeadingOpen}
          >
            <button
              type="button"
              onClick={() => dispatchReplyLeading({ type: 'TOGGLE' })}
              disabled={isSubmitting}
              className="w-10 h-10 flex items-center justify-center text-faint hover:text-violet-500 active:text-violet-500 transition-colors disabled:opacity-40"
              aria-label="Show emoji and GIF buttons"
              title="More options"
              aria-expanded={replyLeadingOpen}
            >
              <FaIcon icon={faChevronRight} className="text-sm" />
            </button>
          </div>
          <div
            className="overflow-hidden transition-[width,opacity] duration-200 ease-out flex items-end"
            style={{ width: replyLeadingOpen ? LEADING_OPEN_PX : 0, opacity: replyLeadingOpen ? 1 : 0 }}
            inert={!replyLeadingOpen}
            aria-hidden={!replyLeadingOpen}
          >
            <div className="w-10 shrink-0 flex justify-center">
              <EmojiPickerButton onEmojiSelect={handleReplyEmojiSelect} portal />
            </div>
            <button
              type="button"
              onClick={() => setShowReplyGifPicker(prev => !prev)}
              disabled={isSubmitting}
              className="w-10 h-10 shrink-0 flex items-center justify-center text-faint hover:text-violet-500 active:text-violet-500 transition-colors disabled:opacity-40 text-xs font-bold"
              title="Add a GIF"
            >
              GIF
            </button>
          </div>
        </div>
        {showReplyGifPicker && (
          <GifPickerModal
            title="Add a GIF"
            onGifSelect={handleReplyGifSelect}
            onClose={() => setShowReplyGifPicker(false)}
          />
        )}
        <div className="relative flex-1 min-w-0">
          <textarea
            ref={replyInputRef}
            rows={1}
            value={replyText}
            onChange={(e) => {
              setReplyText(e.target.value);
              dispatchReplyLeading({ type: 'TEXT_CHANGED', text: e.target.value });
            }}
            onKeyDown={(e) => {
              // The mention dropdown owns arrows/Enter/Tab/Escape while open.
              if (replyMentionTypeahead.onKeyDown(e)) return;
              // isComposing guard: Enter that COMMITS an IME composition must
              // not send the half-composed text (MessageInput's rule).
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmitReply(parentCommentId);
              }
            }}
            placeholder="Write a reply..."
            className="w-full pl-3 pr-10 sm:pr-3 py-1.5 border border-border-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm resize-none overflow-y-auto block"
            style={{ minHeight: COMPOSER_MIN_HEIGHT, maxHeight: COMPOSER_MAX_HEIGHT }}
            disabled={isSubmitting}
          />
          {/* In-field send (phones only): beside the field it cost ~48px of
              text box; the pr-10 gutter above keeps text clear of it. */}
          <button
            type="button"
            onClick={() => handleSubmitReply(parentCommentId)}
            disabled={(!replyText.trim() && !replyGifUrl) || isSubmitting}
            aria-label="Post reply"
            title="Post reply"
            className="sm:hidden absolute right-1 bottom-1 w-8 h-8 flex items-center justify-center bg-brand text-white rounded-full hover:bg-brand-hover disabled:opacity-50 transition-colors"
          >
            <FaIcon icon={isSubmitting ? faSpinner : faPaperPlane} spin={isSubmitting ? true : false} className="text-xs" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => handleSubmitReply(parentCommentId)}
          disabled={(!replyText.trim() && !replyGifUrl) || isSubmitting}
          aria-label="Post reply"
          title="Post reply"
          className="hidden w-10 h-10 shrink-0 sm:flex items-center justify-center bg-brand text-white rounded-full hover:bg-brand-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <FaIcon icon={isSubmitting ? faSpinner : faPaperPlane} spin={isSubmitting ? true : false} className="text-sm" />
        </button>
        <button
          type="button"
          onClick={() => { setReplyingTo(null); setReplyText(''); setReplyGifUrl(null); }}
          className="relative after:absolute after:content-[''] after:-inset-y-2 after:inset-x-0 p-1.5 text-faint hover:text-tertiary active:text-tertiary transition-colors shrink-0"
          title="Cancel"
        >
          <FaIcon icon={faXmark} className="text-sm" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="border-t border-border">
      {/* Comment toggle button */}
      <button
        onClick={() => setShowComments(!showComments)}
        className="w-full px-4 py-3 text-left text-sm font-medium text-tertiary hover:bg-surface-muted transition-colors"
      >
        <FaIcon icon={faComment} className={`mr-2 ${showComments ? 'text-brand-fg' : ''}`} />
        {showComments ? 'Hide' : 'View'} Comments ({commentsCount})
      </button>

      {/* Comments section */}
      {showComments && (
        <div className="px-4 pb-4">
          {/* Comment input */}
          {user && (
            <form onSubmit={handleSubmitComment} className="mb-4">
              {/* GIF preview */}
              {gifUrl && (
                <div className="relative inline-block mb-2">
                  {/* Raw <img>: animated Giphy GIF, fixed height + auto width
                      — same reasoning as the reply composer above. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={gifUrl} alt="GIF" className="h-20 rounded-lg border border-border object-cover" />
                  {/* Same hit-area trick as the reply GIF preview above. */}
                  <button
                    type="button"
                    onClick={() => setGifUrl(null)}
                    aria-label="Remove GIF"
                    className="absolute -top-4 -right-4 p-3 group"
                  >
                    <span className="w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center group-hover:bg-red-600">
                      <FaIcon icon={faXmark} className="text-xs" />
                    </span>
                  </button>
                </div>
              )}
              <div ref={mainRowRef} className="relative flex items-end gap-1">
                {/* Portaled dropdown spans this row (full composer width). */}
                <MentionSuggestions
                  open={mentionTypeahead.open}
                  candidates={mentionTypeahead.candidates}
                  activeIndex={mentionTypeahead.activeIndex}
                  anchorRef={mainRowRef}
                  onHover={mentionTypeahead.setActiveIndex}
                  onSelect={mentionTypeahead.select}
                  onClose={mentionTypeahead.close}
                />
                {/* Leading cluster (emoji + GIF): collapses to a chevron
                    while typing (MessageInput's latch — typing collapses,
                    chevron reopens, posting resets). */}
                <div className="shrink-0 flex items-end">
                  <div
                    className="overflow-hidden transition-[width,opacity] duration-200 ease-out"
                    style={{ width: mainLeadingOpen ? 0 : CHEVRON_PX, opacity: mainLeadingOpen ? 0 : 1 }}
                    inert={mainLeadingOpen}
                    aria-hidden={mainLeadingOpen}
                  >
                    <button
                      type="button"
                      onClick={() => dispatchMainLeading({ type: 'TOGGLE' })}
                      disabled={isSubmitting}
                      className="w-10 h-10 flex items-center justify-center text-faint hover:text-violet-500 active:text-violet-500 transition-colors disabled:opacity-40"
                      aria-label="Show emoji and GIF buttons"
                      title="More options"
                      aria-expanded={mainLeadingOpen}
                    >
                      <FaIcon icon={faChevronRight} className="text-sm" />
                    </button>
                  </div>
                  <div
                    className="overflow-hidden transition-[width,opacity] duration-200 ease-out flex items-end"
                    style={{ width: mainLeadingOpen ? LEADING_OPEN_PX : 0, opacity: mainLeadingOpen ? 1 : 0 }}
                    inert={!mainLeadingOpen}
                    aria-hidden={!mainLeadingOpen}
                  >
                    <div className="w-10 shrink-0 flex justify-center">
                      <EmojiPickerButton onEmojiSelect={handleEmojiSelect} portal />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowGifPicker(prev => !prev)}
                      disabled={isSubmitting}
                      className="w-10 h-10 shrink-0 flex items-center justify-center text-faint hover:text-violet-500 active:text-violet-500 transition-colors disabled:opacity-40 text-xs font-bold"
                      title="Add a GIF"
                    >
                      GIF
                    </button>
                  </div>
                </div>
                {showGifPicker && (
                  <GifPickerModal
                    title="Add a GIF"
                    onGifSelect={handleGifSelect}
                    onClose={() => setShowGifPicker(false)}
                  />
                )}
                {/* min-w-0: a text field's intrinsic min-width is ~177px, so
                    without this the flex row refuses to shrink and overflows
                    the card sideways on phones (same trap as the hashtag
                    composer in CreatePostModal). The relative wrapper is the
                    mention dropdown's anchor — it tracks the growing field. */}
                <div className="relative flex-1 min-w-0">
                  <textarea
                    ref={commentInputRef}
                    rows={1}
                    value={newComment}
                    onChange={(e) => {
                      setNewComment(e.target.value);
                      dispatchMainLeading({ type: 'TEXT_CHANGED', text: e.target.value });
                    }}
                    onKeyDown={(e) => {
                      // The mention dropdown owns arrows/Enter/Tab/Escape
                      // while open.
                      if (mentionTypeahead.onKeyDown(e)) return;
                      // A textarea doesn't implicitly submit its form the way
                      // the old single-line input did — Enter must be wired
                      // explicitly (Shift+Enter = newline; isComposing per
                      // MessageInput's IME rule).
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSubmitComment();
                      }
                    }}
                    placeholder="Write a comment..."
                    className="w-full pl-3 pr-10 sm:pr-3 py-2 border border-border-strong rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500 text-sm resize-none overflow-y-auto block"
                    style={{ minHeight: COMPOSER_MIN_HEIGHT, maxHeight: COMPOSER_MAX_HEIGHT }}
                    disabled={isSubmitting}
                  />
                  {/* In-field send (phones only) — the "Post" pill beside
                      the field cost ~70px of text box there. */}
                  <button
                    type="button"
                    onClick={() => handleSubmitComment()}
                    disabled={(!newComment.trim() && !gifUrl) || isSubmitting}
                    aria-label="Post comment"
                    title="Post comment"
                    className="sm:hidden absolute right-1 bottom-1.5 w-8 h-8 flex items-center justify-center bg-brand text-white rounded-full hover:bg-brand-hover disabled:opacity-50 transition-colors"
                  >
                    <FaIcon icon={isSubmitting ? faSpinner : faPaperPlane} spin={isSubmitting ? true : false} className="text-xs" />
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={(!newComment.trim() && !gifUrl) || isSubmitting}
                  className="hidden sm:block px-4 py-2 bg-brand text-white rounded-lg text-sm font-medium hover:bg-brand-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
                >
                  {isSubmitting ? 'Posting...' : 'Post'}
                </button>
              </div>
            </form>
          )}

          {/* Error message */}
          {/* A locked account is not an error (Dec 8 2026): said calmly, the way the banner says it. */}
          {error && error === ACCOUNT_LOCKED.error && (
            <div className="ea-surface mb-3 rounded-2xl px-3 py-2 text-sm text-secondary" role="status" data-comment-locked="">
              <p className="font-semibold text-primary">Comments are paused</p>
              <p>This account is locked by a guardian. Nothing was deleted, and comments work again once it is unlocked.</p>
            </div>
          )}
          {error && error !== ACCOUNT_LOCKED.error && (
            <div className="mb-3 p-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded text-red-600 dark:text-red-400 text-sm">
              {error}
            </div>
          )}

          {/* Loading state */}
          {isLoading && (
            <div className="text-center py-4 text-muted text-sm">
              Loading comments...
            </div>
          )}

          {/* Comments list */}
          {!isLoading && comments.length === 0 && (
            <div className="text-center py-4 text-muted text-sm">
              No comments yet. Be the first to comment!
            </div>
          )}

          {!isLoading && rootComments.length > 0 && (
            <div className="space-y-4">
              {rootComments.map((comment) => (
                <div key={comment.id}>
                  {/* Root comment */}
                  {renderComment(comment, 0)}
                  {replyingTo === comment.id && renderReplyForm(comment.id)}

                  {/* Replies: flattened walk, capped at depth 2. PER-ROW
                      indent wrappers (not one band) so the reply form can
                      sit between rows at FULL width; depth-2 rows step one
                      further in. The thread line is per-row segments by
                      design. */}
                  {repliesByParent[comment.id] && repliesByParent[comment.id].length > 0 && (
                    <div className="mt-2 space-y-2">
                      {flattenReplies(comment.id, repliesByParent).map(({ comment: reply, depth }) => (
                        <div key={reply.id}>
                          <div
                            className={`${depth >= 2 ? 'ml-14' : 'ml-10'} pl-3 border-l-2 border-border`}
                          >
                            {renderComment(reply, depth)}
                          </div>
                          {replyingTo === reply.id && renderReplyForm(reply.id)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {!isLoading && hasMore && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => void loadMoreComments()}
                disabled={loadingMore}
                data-comments-more=""
                className="ea-interactive inline-flex min-h-[44px] items-center text-sm font-medium text-brand-fg hover:underline disabled:opacity-50"
              >
                {loadingMore ? 'Loading…' : 'Show more comments'}
              </button>
            </div>
          )}
        </div>
      )}

      {reportCommentId && (
        <ReportSheet
          target={{ type: 'comment', id: reportCommentId, profileId: reportTargetProfileId, noun: 'comment' }}
          onClose={() => setReportCommentId(null)}
        />
      )}
      <ConfirmModal
        isOpen={confirmDeleteCommentId !== null}
        title="Delete this comment?"
        message="Its replies are removed with it. This can't be undone."
        confirmText="Delete"
        cancelText="Keep it"
        onConfirm={() => {
          if (confirmDeleteCommentId) void handleDeleteComment(confirmDeleteCommentId);
          setConfirmDeleteCommentId(null);
        }}
        onCancel={() => setConfirmDeleteCommentId(null)}
      />
    </div>
  );
}
