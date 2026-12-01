'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { countWatchers, watchChannel, watcherId } from '@/lib/play/watchers';

/** A page hidden this long stops counting as watching. */
const HIDDEN_LEAVE_MS = 30_000;
/** The count moves at most this often on screen. */
const SETTLE_MS = 1_000;

/**
 * How many people have this round's page open now (the live stage's watching
 * count, Dec 1 2026). Each open page joins a Realtime presence channel for
 * the round under ONE key per browser: a random id kept on the device, never
 * the account id, so nothing about WHO is watching goes on the wire, and a
 * signed-out visitor to a public round counts like anyone. Two tabs of one
 * browser are one watcher.
 *
 * A page hidden for 30 s leaves and comes back on return, so a phone in a
 * pocket is not "watching". The number is the players' too.
 *
 * null until the channel has answered, and whenever it cannot connect: the
 * stage then shows no count at all rather than a wrong one. The number is
 * what the browsers report; it is a courtesy, never a gate.
 */
export function useRoundWatchers(groupPostId: string, enabled: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled || !groupPostId) return;
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { /* a device that cannot store keeps its id for this page */ }
    const key = watcherId(storage, () => crypto.getRandomValues(new Uint8Array(16)));
    const channel = supabase.channel(watchChannel(groupPostId), { config: { presence: { key } } });
    let subscribed = false;
    let tracked = false;
    let hideTimer: number | null = null;
    let settle: number | null = null;

    const sync = () => {
      if (settle !== null) return;
      settle = window.setTimeout(() => {
        settle = null;
        setCount(subscribed ? countWatchers(channel.presenceState()) : null);
      }, SETTLE_MS);
    };
    const track = () => {
      if (!subscribed || tracked || document.visibilityState !== 'visible') return;
      tracked = true;
      void channel.track({ at: Date.now() }).catch(() => { tracked = false; });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (hideTimer !== null) { window.clearTimeout(hideTimer); hideTimer = null; }
        track();
      } else if (hideTimer === null) {
        hideTimer = window.setTimeout(() => {
          hideTimer = null;
          if (tracked) { tracked = false; void channel.untrack().catch(() => undefined); }
        }, HIDDEN_LEAVE_MS);
      }
    };

    channel
      .on('presence', { event: 'sync' }, sync)
      .on('presence', { event: 'join' }, sync)
      .on('presence', { event: 'leave' }, sync)
      .subscribe((status: string) => {
        subscribed = status === 'SUBSCRIBED';
        if (subscribed) track();
        else { tracked = false; setCount(null); }
      });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (hideTimer !== null) window.clearTimeout(hideTimer);
      if (settle !== null) window.clearTimeout(settle);
      void supabase.removeChannel(channel);
      setCount(null);
    };
  }, [groupPostId, enabled]);

  return enabled ? count : null;
}
