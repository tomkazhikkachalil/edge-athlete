'use client';

// Family console, Phase 3 (design screen 12): on a managed athlete's own
// profile and feed, who manages the account with them, the door to their
// Controls, and any post a guardian wants to make with them. Renders nothing
// for anyone else, and nothing with the redesign off.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import FaIcon from '@/components/FaIcon';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { managedWithLine } from '@/lib/family/copost';
import { useMyGuardians } from './useMyGuardians';

interface CoPostRequest { id: string; caption: string | null; from: string }

export default function ManagedWithStrip({ className = '' }: { className?: string }) {
  const guardians = useMyGuardians();
  const line = managedWithLine(guardians);
  const managed = line !== null;
  const [requests, setRequests] = useState<CoPostRequest[]>([]);
  useEffect(() => {
    if (!managed) return;
    let live = true;
    fetch('/api/profile/copost-requests')
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (live && Array.isArray(data?.requests)) setRequests(data.requests as CoPostRequest[]); })
      .catch(() => {});
    return () => { live = false; };
  }, [managed]);
  if (!line) return null;
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      <div className="ea-surface flex min-h-[56px] items-center gap-3 rounded-2xl px-4 py-2" data-managed-with="">
        <p className="min-w-0 flex-1 truncate text-sm text-secondary">{line}</p>
        <Link
          href="/settings?tab=privacy"
          aria-label="Your Controls"
          className="ea-icon-btn inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-brand-fg"
        >
          <FaIcon icon={faShieldHalved} />
        </Link>
      </div>
      {requests.map(r => (
        <Link
          key={r.id}
          href={`/feed?post=${r.id}`}
          className="ea-surface ea-interactive flex min-h-[56px] items-center gap-3 rounded-2xl !border-brand px-4 py-2"
          data-copost-request-link={r.id}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-primary">{r.from} wants to post with you</span>
            <span className="block truncate text-xs text-secondary">{r.caption?.trim() || 'Goes on your profile'}</span>
          </span>
          <span className="shrink-0 text-sm font-bold text-brand-fg">Look</span>
        </Link>
      ))}
    </div>
  );
}
