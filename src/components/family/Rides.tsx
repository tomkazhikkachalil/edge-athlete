'use client';

// Family console, Phase 6b (docs/specs/family-console.md): "who's taking
// them" under each event on a managed athlete's schedule. One read for the
// listed events; I will / Ask [name] / Not me through
// /api/guardian/athletes/[id]/rides, the one writer.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@/components/Toast';
import { LoadFailed, loadFailed } from './ui';
import { askTarget, rideLine, rideState, type RidePerson } from '@/lib/family/rides';

interface RidesData {
  rides: Record<string, { takerId: string | null; askedId: string | null }>;
  people: RidePerson[];
  viewerId: string;
}

export function useRides(athleteId: string, eventIds: string[], on: boolean) {
  const { showError } = useToast();
  const [data, setData] = useState<RidesData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // A failed load is said, with a way to try again (Dec 8 2026): before, the lines were simply absent.
  const [failed, setFailed] = useState(false);
  const key = useMemo(() => [...eventIds].sort().join(','), [eventIds]);

  const load = useCallback(async () => {
    if (!on || !key) return;
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/rides?eventIds=${key}`, { cache: 'no-store' });
      if (res.ok) {
        setData((await res.json()) as RidesData);
        setFailed(false);
      } else {
        setFailed(loadFailed(res.status));
      }
    } catch {
      // The schedule stands without it; the screen says so.
      setFailed(true);
    }
  }, [athleteId, key, on]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state lands after the await
    void load();
  }, [load]);

  const act = async (eventId: string, action: 'take' | 'ask' | 'clear', askedId?: string) => {
    if (busy) return;
    setBusy(eventId);
    try {
      const res = await fetch(`/api/guardian/athletes/${athleteId}/rides`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, action, askedId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save the change');
      await load();
    } catch (e) {
      showError(e instanceof Error ? e.message : 'Could not save the change');
    } finally {
      setBusy(null);
    }
  };
  return { data, busy, act, failed: failed && !data, reload: load };
}

/** One line above the schedule when "who's taking them" did not load. */
export function RidesLoadFailed({ rides }: { rides: ReturnType<typeof useRides> }) {
  return rides.failed ? <LoadFailed what="Who's taking them" onRetry={() => void rides.reload()} /> : null;
}

const BTN = 'inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-sm font-semibold transition-colors disabled:opacity-50';

export function RideLine({ rides, eventId, firstName }: { rides: ReturnType<typeof useRides>; eventId: string; firstName: string }) {
  const { data, busy, act } = rides;
  if (!data) return null;
  const row = data.rides[eventId];
  const state = rideState(row ? { event_id: eventId, profile_id: '', taker_id: row.takerId, asked_id: row.askedId } : null);
  const nameOf = (id: string) => data.people.find(p => p.id === id)?.firstName ?? 'Someone';
  const mine = state.kind === 'taken' && state.takerId === data.viewerId;
  const target = askTarget(data.people, data.viewerId, state);
  const disabled = busy === eventId;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2" data-family-ride={state.kind} data-ride-event={eventId}>
      <p className={`min-w-0 flex-1 basis-40 text-xs font-semibold ${state.kind === 'taken' ? 'text-secondary' : 'text-warning-fg'}`} data-family-ride-line="">
        {rideLine(state, firstName, data.viewerId, nameOf)}
      </p>
      {mine ? (
        <button type="button" disabled={disabled} onClick={() => void act(eventId, 'clear')} className={`${BTN} border-border-strong text-secondary`}>Not me</button>
      ) : (
        <>
          {state.kind !== 'taken' && target && (
            <button type="button" disabled={disabled} onClick={() => void act(eventId, 'ask', target.id)} className={`${BTN} border-border-strong text-secondary`}>
              Ask {target.firstName}
            </button>
          )}
          <button type="button" disabled={disabled} onClick={() => void act(eventId, 'take')} className={`${BTN} border-brand/50 text-brand-fg`}>I will</button>
        </>
      )}
    </div>
  );
}
