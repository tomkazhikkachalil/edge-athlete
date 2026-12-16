'use client';

import { useSyncExternalStore } from 'react';

/**
 * The large screen (Training tab redesign, Task G, Dec 15 2026): 1280 px and up, where the tab is three
 * columns. The layout itself is CSS (`xl:`); this hook is only for what must not be MOUNTED on a narrower
 * screen (the Overview's middle column reads its own data). The server and the first paint read as narrow.
 */
export const WIDE_SCREEN_QUERY = '(min-width: 1280px)';

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE_SCREEN_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

export function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_SCREEN_QUERY).matches,
    () => false
  );
}
