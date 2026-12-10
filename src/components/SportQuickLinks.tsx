'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getSportAdapter } from '@/lib/sports';
import { resolveSportKey } from '@/lib/sports/resolve-sport-key';
import { getSportDefinition } from '@/lib/sports/SportRegistry';
import FaIcon from '@/components/FaIcon';
import { sportIcon } from '@/lib/sports/sport-icons';

/**
 * Link chips to a sport's dedicated pages (rounds list, trends, …).
 *
 * The routes come from the sport adapter's `getNavLinks()` — the same
 * declaration `MultiSportActivity` used to consume before it was orphaned —
 * so nothing here hardcodes a sport's pages, and a sport without dedicated
 * pages renders nothing. That made these pages reachable only by direct URL;
 * this component is their entry point (own profile + feed sidebar).
 */
interface SportQuickLinksProps {
  /** The athlete's sport, as stored on the profile (display name or key). */
  sport: string | null | undefined;
  /** 'chips' = inline row (profile header); 'card' = sidebar card (feed). */
  variant?: 'chips' | 'card';
  /** The card's owner: with it the card shows the sport's headline number. */
  profileId?: string;
}

export default function SportQuickLinks({ sport, variant = 'chips', profileId }: SportQuickLinksProps) {
  const key = resolveSportKey(sport);
  if (!key) return null;

  let links: { href: string; label: string }[];
  try {
    links = getSportAdapter(key).getNavLinks();
  } catch {
    // 'training' (deliberately adapter-less) and anything unregistered.
    return null;
  }
  if (links.length === 0) return null;

  const chips = (
    <div className="flex flex-wrap gap-2">
      {links.map(link => (
        <Link
          key={link.href}
          href={link.href}
          className="ea-btn-secondary inline-flex items-center text-sm font-medium"
        >
          {link.label}
        </Link>
      ))}
    </div>
  );

  if (variant === 'card') {
    return (
      <div className="bg-surface rounded-lg shadow-sm border border-border p-4">
        <h3 className="font-bold text-primary mb-3">
          <FaIcon icon={sportIcon(key)} className="mr-2 text-brand-fg" />
          Your {getSportDefinition(key).display_name}
        </h3>
        {profileId && <SportHeadline profileId={profileId} sportKey={key} />}
        {chips}
      </div>
    );
  }
  return chips;
}

/**
 * The sport's headline number on the feed's side card (Dec 10 2026, the
 * after-the-round spec — section E): golf's handicap, any sport's own
 * headline. Read from the profile's sport cards, only where the side column
 * is drawn (a phone never asks), and nothing is drawn until there is a number.
 */
function SportHeadline({ profileId, sportKey }: { profileId: string; sportKey: string }) {
  const [headline, setHeadline] = useState<{ value: string; label: string } | null>(null);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(min-width: 768px)').matches) return;
    let cancelled = false;
    fetch(`/api/profile/${profileId}/skill-cards`)
      .then(res => (res.ok ? res.json() : null))
      .then((body: { skillCards?: Array<{ sportKey: string; headline: { value: string; label: string } | null }> } | null) => {
        const card = body?.skillCards?.find(c => c.sportKey === sportKey);
        if (!cancelled && card?.headline) setHeadline({ value: card.headline.value, label: card.headline.label });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [profileId, sportKey]);
  if (!headline) return null;
  return (
    <p className="mb-3 flex items-baseline gap-2" data-sport-card-headline="">
      <span className="font-mono text-2xl font-bold tabular-nums text-primary">{headline.value}</span>
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{headline.label}</span>
    </p>
  );
}
