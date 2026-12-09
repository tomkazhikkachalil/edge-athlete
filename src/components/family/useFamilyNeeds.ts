'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/auth';
import { FEATURE_FLAGS } from '@/lib/features';
import { needKey, type QueueItem } from '@/lib/guardian-queue';

/**
 * Family console (docs/specs/family-console.md): the guardian's "needs you"
 * queue, held ONCE at module level. AppHeader mounts per page and the tab
 * bar mounts once; both read this store, so a navigation never refetches.
 * The store is asked only for a guardian with the redesign flag on — for
 * everyone else `enabled` is false and nothing is fetched or rendered.
 */
const STALE_MS = 5 * 60_000;

interface NeedsState {
  userId: string | null;
  items: QueueItem[] | null;
  error: string;
  loadedAt: number;
}

const EMPTY: NeedsState = { userId: null, items: null, error: '', loadedAt: 0 };
let state: NeedsState = EMPTY;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: NeedsState) {
  state = next;
  listeners.forEach(l => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const getSnapshot = () => state;
const getServerSnapshot = () => EMPTY;

/** One forced reload queued behind the request on the wire. */
let queued: Promise<void> | null = null;
let inflightStartedAt = 0;
const FRESH_MS = 1000;

async function load(userId: string, force: boolean): Promise<void> {
  if (state.userId !== userId) set({ ...EMPTY, userId });
  if (inflight) {
    // A request that left within the last second is as fresh as a new one
    // (the page's own mount asks twice at once: the hook, then the screen).
    if (!force || Date.now() - inflightStartedAt < FRESH_MS) return inflight;
    // A refresh asked for NOW must not be answered by a request that left
    // before whatever the caller just did (Dec 8 2026: a card was missing
    // after an action because the older answer won). Wait, then ask again;
    // every forced caller in the meantime shares that one new request.
    if (!queued) {
      queued = inflight.then(() => {
        queued = null;
        return run(userId);
      });
    }
    return queued;
  }
  if (!force && state.items && Date.now() - state.loadedAt < STALE_MS) return;
  return run(userId);
}

function run(userId: string): Promise<void> {
  inflightStartedAt = Date.now();
  inflight = (async () => {
    try {
      const res = await fetch('/api/guardian/queue', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (state.userId !== userId) return;
      if (res.ok) set({ userId, items: data.items ?? [], error: '', loadedAt: Date.now() });
      else set({ ...state, error: data.error || 'Could not load what needs you', loadedAt: Date.now() });
    } catch {
      if (state.userId === userId) set({ ...state, error: 'Could not load what needs you', loadedAt: Date.now() });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export interface FamilyNeeds {
  /** Flag on AND this account is a guardian. False → render nothing. */
  enabled: boolean;
  items: QueueItem[];
  loaded: boolean;
  error: string;
  refresh: () => Promise<void>;
  /** Optimistic removal after an inline action (a post or comment id: unique). */
  removeItem: (id: string) => void;
  /** Optimistic removal of ONE card by its `needKey`. */
  removeNeed: (key: string) => void;
}

export function useFamilyNeeds(): FamilyNeeds {
  const { user, profile, managedProfiles, isFamilyHelper } = useAuth();
  const userId = user?.id ?? null;
  const enabled =
    FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 &&
    !!userId &&
    (managedProfiles.length > 0 || isFamilyHelper || profile?.user_type === 'parent');
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!enabled || !userId) return;
    void load(userId, false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(userId, false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled, userId]);

  const refresh = useCallback(async () => {
    if (enabled && userId) await load(userId, true);
  }, [enabled, userId]);
  const removeItem = useCallback((id: string) => {
    if (!state.items) return;
    set({ ...state, items: state.items.filter(i => i.id !== id) });
  }, []);

  const removeNeed = useCallback((key: string) => {
    if (!state.items) return;
    set({ ...state, items: state.items.filter(i => needKey(i) !== key) });
  }, []);

  const mine = enabled && snap.userId === userId;
  return {
    enabled,
    items: mine && snap.items ? snap.items : [],
    loaded: mine && snap.items !== null,
    error: mine ? snap.error : '',
    refresh,
    removeItem,
    removeNeed,
  };
}
