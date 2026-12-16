'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * "Show weight on lift charts" (Training tab redesign, Task F; training_settings.weight_on_charts,
 * migration 345): the athlete's own setting, read once and written through PATCH /api/settings/training.
 * The switch moves at once and goes back if the write fails. For anyone but the athlete it is off and
 * nothing is asked.
 */
export function useWeightOnCharts(isSelf: boolean): { on: boolean; set: (next: boolean) => void; failed: boolean } {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isSelf) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/settings/training', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { settings?: { weightOnCharts?: boolean } };
        if (!cancelled) setOn(body.settings?.weightOnCharts === true);
      } catch {
        // Off is the safe reading: the charts draw as they always have.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSelf]);

  const set = useCallback((next: boolean) => {
    setOn(next);
    setFailed(false);
    (async () => {
      try {
        const res = await fetch('/api/settings/training', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ weightOnCharts: next }),
        });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setOn(!next);
        setFailed(true);
      }
    })();
  }, []);

  return { on: isSelf && on, set, failed };
}
