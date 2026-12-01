'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cheerEmoji, emptyTotals, freshEvents, type CheerFeed, type CheerHistoryItem, type CheerKey } from '@/lib/play/cheers';
import { shouldPoll } from '@/lib/net/online';

const POLL_MS = 10_000;
/** A round that is not live (finished, not started) is read once a minute —
 *  its totals cannot move, but a scheduled round can still go live. */
const QUIET_POLL_MS = 60_000;
const FLOAT_MS = 1_800;
const FLOAT_CAP = 12;

export interface Float { id: string; emoji: string; left: number }

type SendOutcome = 'ok' | 'not_live' | 'slow_down' | 'signed_out' | 'error';

/** Ids older than this are forgotten — the server's recent window is 30 s. */
const SEEN_TTL_MS = 60_000;

/**
 * A live round's cheers (the Play program, 244): the counts, and a float per
 * NEW cheer — polled every 10 s while the tab is visible (the round-stats
 * poll's shape; posture-A tables emit no realtime), quiet while hidden,
 * once on return. `send` floats the viewer's own tap at once (optimistic)
 * and remembers its id so the next poll never floats it twice.
 *
 * The poll carries no `since` (scale round 2, Nov 7 2026): the server
 * answers the last 30 s for every reader alike, so a public round's feed is
 * ONE CDN copy; this hook dedupes by id and forgets ids after a minute.
 *
 * `history` (the live stage's Feed, Dec 2026): the same poll also asks for the
 * round's cheers as a list (`?history=1`: who sent each, where a name may
 * show). `mine` is what THIS page sent, by the id the server gave it: a
 * public round's history is a shared copy up to 10 s old, so the page shows
 * its own cheers from here until the list has them.
 */
export interface SentCheer { id: string; cheer: CheerKey; at: string }

export function useCheers(contextKey: string, enabled = true, options: { history?: boolean } = {}) {
  const wantsHistory = options.history === true;
  const [history, setHistory] = useState<CheerHistoryItem[]>([]);
  const [mine, setMine] = useState<SentCheer[]>([]);
  const [totals, setTotals] = useState<Record<CheerKey, number>>(emptyTotals);
  const [total, setTotal] = useState(0);
  const [live, setLive] = useState(false);
  const [ready, setReady] = useState(false);
  const [floats, setFloats] = useState<Float[]>([]);
  const baselined = useRef(false);
  const seen = useRef(new Map<string, number>());
  const inFlight = useRef(false);
  const liveRef = useRef<boolean | null>(null);
  const lastPoll = useRef(0);

  const float = useCallback((id: string, cheer: CheerKey) => {
    const f: Float = { id, emoji: cheerEmoji(cheer), left: 10 + Math.round(Math.random() * 80) };
    setFloats(prev => [...prev.slice(-(FLOAT_CAP - 1)), f]);
    window.setTimeout(() => setFloats(prev => prev.filter(x => x.id !== id)), FLOAT_MS);
  }, []);

  const poll = useCallback(async () => {
    if (!enabled || inFlight.current) return;
    inFlight.current = true;
    lastPoll.current = Date.now();
    try {
      const q = new URLSearchParams({ context: contextKey });
      if (wantsHistory) q.set('history', '1');
      const res = await fetch(`/api/live/cheers?${q}`, { credentials: 'include' });
      if (!res.ok) return;
      const feed = (await res.json()) as CheerFeed & { live: boolean; history?: CheerHistoryItem[] };
      if (wantsHistory && Array.isArray(feed.history)) setHistory(feed.history);
      setTotals(feed.totals);
      setTotal(feed.total);
      setLive(feed.live);
      liveRef.current = feed.live;
      setReady(true);
      const nowMs = Date.now();
      for (const [id, at] of seen.current) if (nowMs - at > SEEN_TTL_MS) seen.current.delete(id);
      // The first read is the baseline: past cheers are counted, never floated.
      const fresh = freshEvents(feed.recent, seen.current);
      for (const e of fresh) seen.current.set(e.id, nowMs);
      if (baselined.current) for (const e of fresh) float(e.id, e.cheer);
      baselined.current = true;
    } catch {
      /* a missed poll is the next poll's job */
    } finally {
      inFlight.current = false;
    }
  }, [contextKey, enabled, float, wantsHistory]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => { if (!cancelled) void poll(); };
    load();
    const tick = () => {
      if (!shouldPoll()) return;
      // Not live: the quiet cadence (a finished round left open polled 6×/min forever).
      if (liveRef.current === false && Date.now() - lastPoll.current < QUIET_POLL_MS) return;
      load();
    };
    const t = window.setInterval(tick, POLL_MS);
    const onVisible = () => { if (shouldPoll()) load(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => { cancelled = true; window.clearInterval(t); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible); };
  }, [poll, enabled]);

  const send = useCallback(async (cheer: CheerKey): Promise<SendOutcome> => {
    const tempId = `mine-${Date.now()}-${Math.random()}`;
    float(tempId, cheer);
    setTotals(prev => ({ ...prev, [cheer]: prev[cheer] + 1 }));
    setTotal(prev => prev + 1);
    const undo = () => {
      setTotals(prev => ({ ...prev, [cheer]: Math.max(0, prev[cheer] - 1) }));
      setTotal(prev => Math.max(0, prev - 1));
    };
    try {
      const res = await fetch('/api/live/cheers', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: contextKey, cheer }),
      });
      if (res.status === 201) {
        const body = (await res.json()) as { id: string; at?: string; totals: Record<CheerKey, number>; total: number };
        seen.current.set(body.id, Date.now());
        setMine(prev => [...prev.slice(-49), { id: body.id, cheer, at: body.at ?? new Date().toISOString() }]);
        setTotals(body.totals);
        setTotal(body.total);
        return 'ok';
      }
      undo();
      if (res.status === 409) { setLive(false); return 'not_live'; }
      if (res.status === 429) return 'slow_down';
      if (res.status === 401) return 'signed_out';
      return 'error';
    } catch {
      undo();
      return 'error';
    }
  }, [contextKey, float]);

  return { totals, total, live, ready, floats, send, history, mine };
}
