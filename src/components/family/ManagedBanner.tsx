'use client';

// The line a managed athlete cannot miss (Tom, Dec 8 2026: tell them,
// plainly): "Locked by Jordan" or "Quiet hours until 7 am", on their feed,
// their profile and Messages. Renders nothing for anyone else, asks nothing
// for an account that is not managed, and does not depend on the redesign's
// switch: a lock holds in every build, so it is said in every build.

import { useEffect, useState } from 'react';
import FaIcon from '@/components/FaIcon';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { useAuth } from '@/lib/auth';
import { managedBanner, type ManagedState } from '@/lib/family/athlete-notice';

export default function ManagedBanner({ className = '' }: { className?: string }) {
  const { profile } = useAuth();
  const managedId = profile?.supervision_state === 'supervised' ? profile.id : null;
  const [state, setState] = useState<ManagedState | null>(null);
  useEffect(() => {
    if (!managedId) return;
    let live = true;
    const read = () => {
      fetch('/api/profile/managed-state', { cache: 'no-store' })
        .then(res => (res.ok ? res.json() : null))
        .then(data => { if (live && data?.managed) setState({ locked: data.locked ?? null, quiet: data.quiet ?? null }); })
        .catch(() => {});
    };
    read();
    // An unlock (or the end of quiet hours) shows when they come back to the tab.
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [managedId]);

  const banner = managedId ? managedBanner(state) : null;
  if (!banner) return null;
  return (
    <div
      role="status"
      data-managed-banner={banner.tone}
      className={`ea-surface flex items-start gap-3 rounded-2xl px-4 py-3 ${banner.tone === 'locked' ? '!border-danger-border' : ''} ${className}`}
    >
      <span className={`mt-0.5 shrink-0 ${banner.tone === 'locked' ? 'text-danger-fg' : 'text-brand-fg'}`} aria-hidden="true">
        <FaIcon icon={faShieldHalved} />
      </span>
      <p className="min-w-0 flex-1 text-sm text-secondary">
        <span className="block font-semibold text-primary">{banner.title}</span>
        {banner.line}
      </p>
    </div>
  );
}
