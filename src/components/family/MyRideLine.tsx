'use client';

// On a managed athlete's own event: "Jordan is taking you" (Dec 8 2026).
// Renders nothing for anyone else, and nothing until someone has said they
// will. One small read, only for a managed athlete.

import { useEffect, useState } from 'react';
import FaIcon from '@/components/FaIcon';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { useAuth } from '@/lib/auth';

export default function MyRideLine({ eventId, className = '' }: { eventId: string; className?: string }) {
  const { profile } = useAuth();
  const managedId = profile?.supervision_state === 'supervised' ? profile.id : null;
  const [ride, setRide] = useState<{ eventId: string; name: string } | null>(null);
  useEffect(() => {
    if (!managedId) return;
    let live = true;
    fetch(`/api/profile/rides?eventIds=${eventId}`, { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        const name = data?.rides?.[eventId];
        if (live && typeof name === 'string') setRide({ eventId, name });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [managedId, eventId]);
  if (!managedId || !ride || ride.eventId !== eventId) return null;
  return (
    <p className={`flex items-center gap-2 text-sm text-secondary ${className}`} data-my-ride="">
      <span className="shrink-0 text-brand-fg" aria-hidden="true"><FaIcon icon={faShieldHalved} /></span>
      <span className="min-w-0"><span className="font-semibold text-primary">{ride.name}</span> is taking you</span>
    </p>
  );
}
