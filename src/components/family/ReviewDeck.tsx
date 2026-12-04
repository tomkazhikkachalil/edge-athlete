'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useAuth } from '@/lib/auth';
import VideoFrame from '@/components/media/VideoFrame';
import ConfirmModal from '@/components/ConfirmModal';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import { backOr } from '@/lib/nav-back';
import { formatDisplayName } from '@/lib/formatters';
import { SPORT_REGISTRY, type SportKey } from '@/lib/sports/SportRegistry';
import { buildReviewDeck, indexAfterRemoval, positionLabel, type ReviewEntry } from '@/lib/family/review-order';
import FaIcon from '@/components/FaIcon';
import { faCheck } from '@/lib/icons/fa/check';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faRotateLeft } from '@/lib/icons/fa/rotate-left';
import { faUserTag } from '@/lib/icons/fa/user-tag';
import { faXmark } from '@/lib/icons/fa/xmark';
import HintedText from './HintedText';
import SendBackSheet from './SendBackSheet';
import { decideComment, decidePost, type ReviewAction } from './queue-actions';
import { useFamilyNeeds } from './useFamilyNeeds';
import { BTN_BRAND_OUTLINE, BTN_ICON_DANGER, BTN_PRIMARY, CARD, Eyebrow, Lamp, RingAvatar, Segments } from './ui';

/**
 * Family console, screen 3: review one post (or held comment) at a time,
 * full screen. Same reads and the same PATCHes as the approvals page
 * (app/guardian/approvals/page.tsx); a swipe is a shortcut for the buttons.
 */

interface Person {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  handle: string | null;
  avatar_url?: string | null;
  school?: string | null;
}
interface PendingMedia {
  id: string;
  media_url: string;
  media_type: string;
  thumbnail_url: string | null;
  display_order: number;
}
interface PendingPost {
  id: string;
  profile_id: string;
  caption: string | null;
  sport_key: string | null;
  created_at: string;
  visibility: string | null;
  taggedPeople: Person[];
  post_media: PendingMedia[];
  profiles: Person | null;
}
interface PendingComment {
  id: string;
  post_id: string;
  profile_id: string;
  content: string | null;
  gif_url: string | null;
  created_at: string;
  profile: Person | null;
  post: { id: string; caption: string | null; profile_id: string } | null;
}
type Entry = ReviewEntry<PendingPost | PendingComment>;

const personName = (p: Person | null) => formatDisplayName(p?.first_name, null, p?.last_name, p?.full_name);
const personFirst = (p: Person | null) => p?.first_name || personName(p).split(' ')[0] || 'Your athlete';

function ago(createdAt: string, nowMs: number): string {
  const mins = Math.max(0, Math.floor((nowMs - Date.parse(createdAt)) / 60_000));
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

const SWIPE_PX = 96;

export default function ReviewDeck() {
  const router = useRouter();
  const { user, loading, initialAuthCheckComplete } = useAuth();
  const { removeItem } = useFamilyNeeds();
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const [posts, setPosts] = useState<PendingPost[]>([]);
  const [comments, setComments] = useState<PendingComment[]>([]);
  const [error, setError] = useState('');
  const [acting, setActing] = useState(false);
  const [index, setIndex] = useState(0);
  const [handled, setHandled] = useState(0);
  const [athleteId, setAthleteId] = useState<string | null>(null);
  const [startAt, setStartAt] = useState<string | null>(null);
  const [sendingBack, setSendingBack] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [nowMs] = useState(() => Date.now());
  const touch = useRef<{ x: number; y: number } | null>(null);

  // Mount-only read of ?athlete= and ?item= (the approvals page's pattern:
  // window.location cannot be read during a prerendered render).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAthleteId(q.get('athlete'));
    setStartAt(q.get('item'));
  }, []);

  useEffect(() => {
    if (!loading && initialAuthCheckComplete && !user) router.replace('/');
  }, [loading, initialAuthCheckComplete, user, router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const [postsRes, commentsRes] = await Promise.all([
          fetch('/api/guardian/pending-posts'),
          fetch('/api/guardian/pending-comments'),
        ]);
        const data = await postsRes.json().catch(() => ({}));
        const commentData = await commentsRes.json().catch(() => ({}));
        if (!postsRes.ok) throw new Error(data.error || 'Could not load what is waiting');
        if (cancelled) return;
        setPosts(data.posts ?? []);
        // Additive, as on the approvals page: a failed comment read never hides posts.
        setComments(commentsRes.ok ? (commentData.comments ?? []) : []);
        setError('');
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load what is waiting');
      } finally {
        if (!cancelled) setState('ready');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const deck: Entry[] = useMemo(
    () =>
      buildReviewDeck(
        posts.map(p => ({ kind: 'post' as const, id: p.id, athleteId: p.profile_id, createdAt: p.created_at, item: p })),
        comments.map(c => ({ kind: 'comment' as const, id: c.id, athleteId: c.profile_id, createdAt: c.created_at, item: c })),
        athleteId
      ),
    [posts, comments, athleteId]
  );

  // Open on the item the guardian tapped, once, when the deck first loads.
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || state !== 'ready' || !startAt) return;
    jumped.current = true;
    const at = deck.findIndex(e => e.id === startAt);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (at > 0) setIndex(at);
  }, [state, startAt, deck]);

  const current: Entry | undefined = deck[Math.min(index, deck.length - 1)];
  const at = current ? deck.indexOf(current) : -1;
  const total = deck.length + handled;

  const act = async (action: ReviewAction, note?: string) => {
    if (!current || acting) return;
    setActing(true);
    setError('');
    try {
      if (current.kind === 'post') {
        await decidePost(current.id, action, note);
        setPosts(prev => prev.filter(p => p.id !== current.id));
      } else {
        const c = current.item as PendingComment;
        await decideComment(c.id, c.post_id, action, note);
        setComments(prev => prev.filter(x => x.id !== c.id));
      }
      removeItem(current.id);
      setHandled(h => h + 1);
      setIndex(Math.max(0, indexAfterRemoval(at, deck.length - 1)));
      setSendingBack(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setActing(false);
    }
  };

  if (loading || !initialAuthCheckComplete || !user) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
      </div>
    );
  }

  const close = () => backOr(router, '/app/guardian');
  const post = current?.kind === 'post' ? (current.item as PendingPost) : null;
  const comment = current?.kind === 'comment' ? (current.item as PendingComment) : null;
  const author = post ? post.profiles : comment ? comment.profile : null;
  // 6c: what the caption is checked against (text only; hints.ts).
  const hintFacts = { firstName: author?.first_name, lastName: author?.last_name, school: author?.school };
  const media = post ? [...(post.post_media ?? [])].sort((a, b) => a.display_order - b.display_order) : [];
  const sport = post?.sport_key ? SPORT_REGISTRY[post.sport_key as SportKey]?.display_name ?? null : null;
  const isPublic = post?.visibility === 'public';

  return (
    <div className="flex min-h-screen flex-col bg-canvas" data-family-review="">
      <header className="sticky top-0 z-10 flex items-center gap-3 bg-canvas px-4 pb-3 pt-4">
        <button type="button" onClick={close} aria-label="Close review" className="ea-icon-btn inline-flex shrink-0 items-center justify-center">
          <FaIcon icon={faXmark} />
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Eyebrow>Review{current ? ` · ${positionLabel(handled + at, total)}` : ''}</Eyebrow>
          {total > 0 && <Segments done={handled + (current ? 1 : 0)} total={Math.min(total, 12)} tone="brand" />}
        </div>
        {deck.length > 1 && (
          <div className="flex shrink-0 gap-1">
            <button type="button" aria-label="Previous" disabled={at <= 0} onClick={() => setIndex(at - 1)} className="ea-icon-btn inline-flex items-center justify-center disabled:opacity-40">
              <FaIcon icon={faChevronLeft} className="text-sm" />
            </button>
            <button type="button" aria-label="Next" disabled={at >= deck.length - 1} onClick={() => setIndex(at + 1)} className="ea-icon-btn inline-flex items-center justify-center disabled:opacity-40">
              <FaIcon icon={faChevronRight} className="text-sm" />
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col px-4 pb-32">
        {error && <div role="alert" className={`${CARD} mb-3 px-4 py-3 text-sm text-danger-fg`}>{error}</div>}
        {state === 'loading' ? (
          <div className="mx-auto my-12 h-10 w-10 animate-spin rounded-full border-b-2 border-brand"></div>
        ) : !current ? (
          <div className={`${CARD} mt-6 flex flex-col items-center gap-4 p-8 text-center`}>
            <Lamp tone="ok" />
            <p className="text-sm text-secondary">
              {handled > 0 ? 'All done. Nothing else is waiting.' : 'Nothing is waiting for your review.'}
            </p>
            <Link href="/app/guardian" className={BTN_PRIMARY}>Back to Family console</Link>
          </div>
        ) : (
          <>
            <article
              key={current.id}
              className={`${CARD} overflow-hidden`}
              data-family-review-card={current.kind}
              onTouchStart={e => {
                const t = e.touches[0];
                touch.current = { x: t.clientX, y: t.clientY };
              }}
              onTouchEnd={e => {
                const start = touch.current;
                touch.current = null;
                if (!start || acting) return;
                const t = e.changedTouches[0];
                const dx = t.clientX - start.x;
                const dy = t.clientY - start.y;
                if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 2) return;
                if (dx > 0) void act('approve');
                else setSendingBack(true);
              }}
            >
              <div className="flex items-center gap-2.5 p-3.5">
                <RingAvatar src={author?.avatar_url} name={personName(author)} size={36} ring="none" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-primary">{personName(author)}</p>
                  <p className="text-xs text-muted">
                    {post ? 'Post' : 'Comment'} · {ago(current.createdAt, nowMs)}
                    {sport ? ` · ${sport}` : ''}
                  </p>
                </div>
                {post && (
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-[11px] text-muted">
                    <Lamp tone={isPublic ? 'warn' : 'ok'} />
                    {isPublic ? 'Public: anyone can see this' : 'Fans only'}
                  </span>
                )}
              </div>

              {media.length > 0 && (
                <div className="flex flex-col gap-1 bg-surface-sunken">
                  {media.map(m =>
                    m.media_type === 'video' ? (
                      // Review means WATCHING it: full playback, never a tile.
                      <VideoFrame key={m.id} src={m.media_url} poster={m.thumbnail_url} playable controls fit="contain" alt="Post video" className="aspect-video w-full" />
                    ) : (
                      <div key={m.id} className="relative aspect-[4/5] w-full">
                        <Image
                          src={m.media_url || m.thumbnail_url || ''}
                          alt="Post photo"
                          fill
                          sizes="(min-width: 640px) 576px, 100vw"
                          className="object-contain"
                          unoptimized={!isOptimizableImageSrc(m.media_url || m.thumbnail_url || '')}
                        />
                      </div>
                    )
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2 p-3.5">
                {post?.caption && <HintedText text={post.caption} facts={hintFacts} className="whitespace-pre-wrap text-sm leading-snug text-primary" />}
                {post && !post.caption && media.length === 0 && <p className="text-sm text-muted">This post has no caption or media.</p>}
                {post && (post.taggedPeople ?? []).length > 0 && (
                  <p className="text-xs text-muted">
                    <FaIcon icon={faUserTag} className="mr-1" />
                    Tagged: {post.taggedPeople.map(t => personName(t)).join(', ')}
                  </p>
                )}
                {comment && (
                  <>
                    {comment.content && <HintedText text={comment.content} facts={hintFacts} className="whitespace-pre-wrap text-sm leading-snug text-primary" />}
                    {comment.gif_url && (
                      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-surface-sunken">
                        <Image src={comment.gif_url} alt="GIF in the comment" fill sizes="576px" className="object-contain" unoptimized />
                      </div>
                    )}
                    {comment.post?.caption && (
                      <p className="rounded-xl border border-border px-3 py-2 text-xs text-muted">On the post: {comment.post.caption}</p>
                    )}
                  </>
                )}
              </div>
            </article>
            <p className="mt-3 text-center text-xs text-muted sm:hidden">Swipe right to approve, left to send back</p>
          </>
        )}
      </main>

      {current && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border-subtle bg-canvas/95 backdrop-blur-md safe-x">
          <div className="mx-auto flex max-w-xl gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <button type="button" aria-label="Reject" title="Reject" disabled={acting} onClick={() => setRejecting(true)} className={BTN_ICON_DANGER}>
              <FaIcon icon={faXmark} />
            </button>
            <button type="button" disabled={acting} onClick={() => setSendingBack(true)} className={BTN_BRAND_OUTLINE}>
              <FaIcon icon={faRotateLeft} className="text-xs" />
              Send back
            </button>
            <button type="button" disabled={acting} onClick={() => act('approve')} className={`${BTN_PRIMARY} flex-1`}>
              <FaIcon icon={faCheck} className="text-xs" />
              Approve
            </button>
          </div>
        </div>
      )}

      {sendingBack && current && (
        <SendBackSheet
          key={current.id}
          athleteName={personFirst(author)}
          busy={acting}
          onCancel={() => setSendingBack(false)}
          onSend={note => void act('request_changes', note)}
        />
      )}
      <ConfirmModal
        isOpen={rejecting}
        title={comment ? 'Reject this comment?' : 'Reject this post?'}
        message={
          comment
            ? `Rejecting is permanent: a rejected comment can never be approved later. ${personFirst(author)} will see that it was not approved. To ask for a change instead, use Send back.`
            : `Rejecting is permanent: a rejected post can never be approved later. ${personFirst(author)} keeps it on their own profile, marked as not approved. To ask for a change instead, use Send back.`
        }
        confirmText="Reject"
        cancelText="Keep reviewing"
        onConfirm={() => {
          setRejecting(false);
          void act('reject');
        }}
        onCancel={() => setRejecting(false)}
      />
    </div>
  );
}
