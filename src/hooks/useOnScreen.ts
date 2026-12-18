'use client';

import { useEffect, useState, type RefObject } from 'react';

/**
 * True once the element has come on screen (or within `margin` of it), and
 * it stays true: a one-way latch for work that should wait until a card is
 * actually looked at (a carousel holding its next picture ready). Without
 * IntersectionObserver (below the browser floor) it answers true at once —
 * the work is an improvement, never a gate.
 */
export function useOnScreen(ref: RefObject<HTMLElement | null>, enabled: boolean = true, margin: string = '200px'): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || seen || !el) return;
    if (typeof IntersectionObserver !== 'function') {
      // Deferred a tick: no synchronous setState inside the effect body.
      const t = setTimeout(() => setSeen(true), 0);
      return () => clearTimeout(t);
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: margin }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, enabled, seen, margin]);
  return seen;
}
