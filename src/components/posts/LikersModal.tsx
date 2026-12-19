'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { getHandle } from '@/lib/profile-display';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import type { Liker } from '@/lib/likes/likers';
import FaIcon from '@/components/FaIcon';
import { faXmark } from '@/lib/icons/fa/xmark';

/**
 * Who liked a post (Tom, Dec 18 2026): opened by a tap on the like count.
 *
 * Portalled to the body at z-[60]: the card it opens from may sit inside the
 * post window (also z-[60]; the later layer wins) or a transformed feed card
 * (which would catch a fixed layer). React still bubbles a portal's clicks
 * to the card, so they stop at this layer's edge. A row goes to the person's
 * profile. The server decides who may read the list and leaves out anyone
 * with a block between them and the viewer.
 */
export default function LikersModal({ postId, currentUserId, onClose }: { postId: string; currentUserId?: string; onClose: () => void }) {
  useBodyScrollLock(true);
  const router = useRouter();
  const [people, setPeople] = useState<Liker[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'more' | 'failed'>('loading');
  const rootRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (before: string | null) => {
    setState(before ? 'more' : 'loading');
    try {
      const res = await fetch(`/api/posts/${postId}/likes${before ? `?before=${encodeURIComponent(before)}` : ''}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error('failed');
      const body = (await res.json()) as { people?: Liker[]; next?: string | null };
      setPeople(prev => {
        const seen = new Set(before ? prev.map(p => p.id) : []);
        return [...(before ? prev : []), ...(body.people ?? []).filter(p => !seen.has(p.id))];
      });
      setNext(body.next ?? null);
      setState('ready');
    } catch {
      setState('failed');
    }
  }, [postId]);
  useEffect(() => {
    // Deferred a tick: no synchronous setState inside the effect body.
    const t = setTimeout(() => { void load(null); }, 0);
    return () => clearTimeout(t);
  }, [load]);

  // Focus moves into the window on open and back to the opener on close (LargerWindow's way: the dialog itself,
  // never `autoFocus` — this window is a lazy mount, and the zoom guard pins every autoFocus site).
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, []);

  // Escape closes the TOPMOST layer only (the post window's own rule).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      const top = dialogs.length > 0 ? dialogs[dialogs.length - 1] : null;
      if (top && rootRef.current && !rootRef.current.contains(top)) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const open = (id: string) => {
    onClose();
    router.push(id === currentUserId ? '/athlete' : `/athlete/${id}`);
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={rootRef}
      className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center"
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      data-post-likers=""
    >
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="People who liked this post" className="relative flex max-h-modal w-full flex-col overflow-hidden rounded-t-2xl bg-surface-raised shadow-xl sm:max-w-md sm:rounded-2xl modal-sheet-bottom">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-4 py-2 sm:px-6">
          <h2 className="text-lg font-bold text-primary">Likes</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint hover:bg-surface-muted hover:text-tertiary">
            <FaIcon icon={faXmark} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
          {state === 'loading' && (
            <div className="flex justify-center py-10">
              <span className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand" aria-hidden="true" />
            </div>
          )}
          {state === 'failed' && people.length === 0 && (
            <div className="py-8 text-center">
              <p className="text-sm text-secondary" role="alert">The list could not be loaded.</p>
              <button type="button" onClick={() => void load(null)} className="mt-3 inline-flex min-h-[44px] items-center rounded-full border border-border-strong px-4 text-sm font-semibold text-secondary hover:bg-surface-muted">Try again</button>
            </div>
          )}
          {state === 'ready' && people.length === 0 && <p className="py-8 text-center text-sm text-secondary" data-post-likers-empty="">No likes to show.</p>}
          {people.length > 0 && (
            <ul className="space-y-1">
              {people.map(p => {
                const name = formatDisplayName(p.first_name, null, p.last_name, p.full_name) || 'Athlete';
                const handle = getHandle(p);
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => open(p.id)} className="flex min-h-[56px] w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-surface-muted" data-post-liker={p.id}>
                      {p.avatar_url ? (
                        <Image src={p.avatar_url} alt="" width={40} height={40} unoptimized={!isOptimizableImageSrc(p.avatar_url)} className="h-10 w-10 shrink-0 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-purple-600 text-sm font-semibold text-white" aria-hidden="true">{getInitials(name)}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-primary">{name}</span>
                        {handle && <span className="block truncate text-sm text-muted">{handle}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {next && state !== 'loading' && (
            <button type="button" onClick={() => void load(next)} disabled={state === 'more'} className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-full border border-border text-sm font-semibold text-brand-fg-strong disabled:opacity-50" data-post-likers-more="">
              {state === 'more' ? 'Loading…' : state === 'failed' ? 'Try again' : 'Show more'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
