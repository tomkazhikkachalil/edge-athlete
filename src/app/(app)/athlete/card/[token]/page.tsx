'use client';

// ── /athlete/card/[token] — a recruiting share card (Family console, 330) ───
// What a coach or a scout sees from a link a guardian sent. No account
// needed; the link is the key. It shows the card and nothing else: no way
// to message, follow or open the profile. An ended link says so plainly.

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import BrandBar from '@/components/BrandBar';
import { AvatarImage } from '@/components/OptimizedImage';
import { getInitials } from '@/lib/formatters';
import { SPORT_REGISTRY, type SportKey } from '@/lib/sports/SportRegistry';
import { heightLabel, type ShareCard } from '@/lib/family/share-card';

export default function ShareCardPage() {
  const token = useParams().token as string;
  const [state, setState] = useState<'loading' | 'ended' | 'ready'>('loading');
  const [card, setCard] = useState<ShareCard | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/share-card/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const json = res.ok ? ((await res.json()) as { card: ShareCard }) : null;
        if (cancelled) return;
        setCard(json?.card ?? null);
        setState(json?.card ? 'ready' : 'ended');
      } catch {
        if (!cancelled) setState('ended');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const facts = card
    ? [
        card.sport ? { label: 'Sport', value: SPORT_REGISTRY[card.sport as SportKey]?.display_name ?? card.sport } : null,
        card.school ? { label: 'School', value: card.school } : null,
        card.classOf ? { label: 'Class of', value: String(card.classOf) } : null,
        heightLabel(card.heightCm) ? { label: 'Height', value: heightLabel(card.heightCm) as string } : null,
      ].filter((f): f is { label: string; value: string } => !!f)
    : [];

  return (
    <div className="min-h-screen bg-page">
      <meta name="robots" content="noindex, nofollow" />
      <BrandBar />
      <main className="mx-auto w-full max-w-md px-4 py-8">
        {state === 'loading' && <div className="mx-auto my-12 h-10 w-10 animate-spin rounded-full border-b-2 border-brand"></div>}
        {state === 'ended' && (
          <div className="rounded-2xl border border-border bg-surface p-6 text-center" data-share-card="ended">
            <h1 className="text-lg font-bold text-primary">This link has ended</h1>
            <p className="mt-2 text-sm text-secondary">The family who shared it set it to stop, or turned it off. Ask them for a new one.</p>
            <Link href="/" className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border-strong px-4 text-sm font-semibold text-secondary">Go to Edge Athlete</Link>
          </div>
        )}
        {state === 'ready' && card && (
          <article className="rounded-2xl border border-border bg-surface p-6" data-share-card="ready">
            <div className="flex items-center gap-4">
              <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full bg-surface-sunken">
                <AvatarImage src={card.avatarUrl} alt="" size={80} fallbackInitials={getInitials(card.name)} />
              </div>
              <div className="min-w-0">
                <h1 className="break-words text-2xl font-bold text-primary">{card.name}</h1>
                <p className="text-sm text-muted">Athlete card</p>
              </div>
            </div>
            {facts.length > 0 && (
              <dl className="mt-5 grid grid-cols-2 gap-3">
                {facts.map(f => (
                  <div key={f.label} className="min-w-0">
                    <dt className="text-xs text-muted">{f.label}</dt>
                    <dd className="break-words text-sm font-semibold text-primary">{f.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {card.tiles.length > 0 && (
              <dl className="mt-5 grid grid-cols-3 gap-2 text-center" data-share-card-tiles="">
                {card.tiles.map(t => (
                  <div key={t.label} className="rounded-xl border border-border px-1 py-2">
                    <dd className="text-lg font-bold text-primary">{t.value}</dd>
                    <dt className="text-xs text-muted">{t.label}</dt>
                  </div>
                ))}
              </dl>
            )}
            <p className="mt-5 text-xs text-muted">
              Shared by the athlete&rsquo;s family. This link works until {new Date(card.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}. To get in touch, reply to the person who sent it.
            </p>
          </article>
        )}
      </main>
    </div>
  );
}
