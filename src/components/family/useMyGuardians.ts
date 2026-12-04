'use client';

// Family console, Phase 3: a managed athlete's guardians' first names, for
// "Waiting for Jordan's OK" and "Managed with Jordan". One request per page
// load, shared by every card that asks. Empty for anyone not managed, and
// with the redesign off no request is made at all.

import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { FEATURE_FLAGS } from '@/lib/features';

let cache: { userId: string; names: Promise<string[]> } | null = null;

function load(userId: string): Promise<string[]> {
  if (cache?.userId === userId) return cache.names;
  const names = fetch('/api/profile/controls')
    .then(res => (res.ok ? res.json() : null))
    .then(data => (data?.managed && Array.isArray(data.guardianFirstNames) ? (data.guardianFirstNames as string[]) : []))
    .catch(() => []);
  cache = { userId, names };
  return names;
}

export function useMyGuardians(): string[] {
  const { profile } = useAuth();
  const managedId =
    FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 && FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && profile?.supervision_state === 'supervised'
      ? profile.id
      : null;
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (!managedId) return;
    let live = true;
    void load(managedId).then(list => { if (live) setNames(list); });
    return () => { live = false; };
  }, [managedId]);
  return managedId ? names : [];
}

/** "Jordan" when there is one guardian, else the generic word. */
export function guardianWord(names: string[]): string {
  return names.length === 1 ? names[0] : 'a guardian';
}
