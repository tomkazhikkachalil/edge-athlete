'use client';

import { useCallback, useEffect, useRef } from 'react';

const KEY = 'eaOverlay';

/**
 * The browser's Back closes an overlay instead of leaving the page under it
 * (the feed's post window, Dec 18 2026). While `open`, ONE history entry is
 * added at the same address; Back pops it and `close` runs. The returned
 * function is the overlay's own close (its X, its backdrop, Escape): it
 * takes that entry back off, so no stray entry is left behind.
 *
 * The entry is pushed once even when the effect runs twice (StrictMode): a
 * state that already carries the mark is not pushed again.
 */
export function useBackCloses(open: boolean, close: () => void): () => void {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const marked = () => !!(window.history.state && typeof window.history.state === 'object' && (window.history.state as Record<string, unknown>)[KEY]);
    if (!marked()) {
      const state = window.history.state && typeof window.history.state === 'object' ? (window.history.state as Record<string, unknown>) : {};
      window.history.pushState({ ...state, [KEY]: true }, '');
    }
    const onPop = () => {
      // Our entry is gone: the person went Back. A pop that lands on a marked entry is not ours to act on.
      if (!marked()) closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [open]);

  return useCallback(() => {
    const state = typeof window !== 'undefined' ? window.history.state : null;
    if (state && typeof state === 'object' && (state as Record<string, unknown>)[KEY]) {
      // Back pops the entry; the listener above closes.
      window.history.back();
    } else {
      closeRef.current();
    }
  }, []);
}
