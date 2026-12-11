'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import type { PrivateProfileFields } from '@/lib/profiles/columns';

/**
 * The private part of the signed-in account's own profile (e-mail, phone,
 * birth date, gender, postal code, nickname, recruiting notes).
 *
 * `useAuth().profile` no longer carries these: a browser cannot read them from
 * the table (migration 341), so a screen that shows or edits them asks
 * GET /api/profile/private through this hook, and WAITS for `ready` before it
 * fills a form from them. A form filled before the answer would hold blanks
 * and could save them over what is stored.
 *
 *   enabled   ask only while the screen is wanted (a closed editor asks nothing).
 *             Each time it turns on, the answer is read AGAIN: an editor that
 *             reopens after a save never fills from what it read before.
 *   → fields  null until this turn's answer; `ready` when it has arrived; `failed`
 *             when the read did not work (the screen says so and offers `reload`)
 */
export function useOwnPrivateProfile(enabled: boolean = true): {
  fields: PrivateProfileFields | null;
  ready: boolean;
  failed: boolean;
  reload: () => void;
} {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  // One "turn" per time the screen is wanted, per account, per retry. An answer belongs to its turn.
  const [turn, setTurn] = useState(0);
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    // Render-phase state sync (the house idiom): turning on starts a new turn.
    setWasEnabled(enabled);
    if (enabled) setTurn(t => t + 1);
  }
  const key = enabled && userId ? `${userId}:${turn}` : null;
  const [state, setState] = useState<{ key: string | null; fields: PrivateProfileFields | null; failed: boolean }>({ key: null, fields: null, failed: false });

  useEffect(() => {
    if (!key) return;
    let current = true;
    const run = async () => {
      try {
        const res = await fetch('/api/profile/private', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { private?: PrivateProfileFields };
        if (current) setState({ key, fields: json.private ?? null, failed: !json.private });
      } catch {
        if (current) setState({ key, fields: null, failed: true });
      }
    };
    void run();
    // A slow answer for one turn must never land on the next one's screen.
    return () => {
      current = false;
    };
  }, [key]);

  const reload = useCallback(() => setTurn(t => t + 1), []);
  const mine = key !== null && state.key === key;
  return { fields: mine ? state.fields : null, ready: mine && state.fields !== null, failed: mine && state.failed, reload };
}
