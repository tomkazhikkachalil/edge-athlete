'use client';

// On a managed athlete's own live game: who can watch, and whether the
// place shows (the closing phase, Dec 8 2026). One short line, any sport.
// Renders nothing for anyone else and nothing when no limit is set. One
// small read, only for a managed athlete.

import { useEffect, useState } from 'react';
import FaIcon from '@/components/FaIcon';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { useAuth } from '@/lib/auth';
import { myLiveLine } from '@/lib/family/athlete-notice';

export default function MyLiveLine({ className = '' }: { className?: string }) {
  const { profile } = useAuth();
  const managedId = profile?.supervision_state === 'supervised' ? profile.id : null;
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    if (!managedId) return;
    let live = true;
    fetch('/api/profile/managed-state', { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (live) setLine(myLiveLine(data?.live ?? null)); })
      .catch(() => {});
    return () => { live = false; };
  }, [managedId]);
  if (!managedId || !line) return null;
  return (
    <p className={`flex items-center gap-2 px-3 py-1 text-xs text-secondary ${className}`} role="status" data-my-live-line="">
      <span className="shrink-0 text-brand-fg" aria-hidden="true"><FaIcon icon={faShieldHalved} /></span>
      <span className="min-w-0 truncate">{line}</span>
    </p>
  );
}
