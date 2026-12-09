'use client';

// Family console, Phase 6c: the weekly recap, one card per managed athlete
// with anything in their last seven days. Read only; "Open" goes to the
// athlete's own profile. A week with nothing shows no card.

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import { recapStats, type Recap } from '@/lib/family/share-card';
import { CARD, Eyebrow, LoadFailed, loadFailed } from './ui';

export default function WeeklyRecap({ athletes }: { athletes: Array<{ id: string; firstName: string }> }) {
  const [recaps, setRecaps] = useState<Recap[]>([]);
  // A failed load is said, with Retry (Dec 8 2026): before, the section was simply absent.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = athletes.map(a => a.id).join(',');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const out: Recap[] = [];
      let anyFailed = false;
      // One at a time: each is a handful of reads, and there are few athletes.
      for (const id of key ? key.split(',') : []) {
        try {
          const res = await fetch(`/api/guardian/athletes/${id}/recap`, { cache: 'no-store' });
          if (!res.ok) {
            if (loadFailed(res.status)) anyFailed = true;
            continue;
          }
          const json = (await res.json()) as { recap: Recap | null };
          if (json.recap) out.push(json.recap);
        } catch {
          anyFailed = true;
        }
      }
      if (!cancelled) {
        setRecaps(out);
        setFailed(anyFailed);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key, attempt]);

  if (recaps.length === 0) return failed ? <LoadFailed what="The weekly recap" onRetry={() => setAttempt(n => n + 1)} /> : null;
  return (
    <section aria-label="This week's recap" className="flex flex-col gap-3">
      <Eyebrow className="!text-primary">Weekly recap</Eyebrow>
      {recaps.map(r => {
        const name = athletes.find(a => a.id === r.athleteId)?.firstName ?? 'Your athlete';
        return (
          <div key={r.athleteId} className={`${CARD} overflow-hidden`} data-family-recap={r.athleteId}>
            {r.photoUrl && (
              <div className="relative aspect-video w-full bg-surface-sunken">
                <Image src={r.photoUrl} alt={`From ${name}'s week`} fill sizes="(max-width: 640px) 100vw, 576px" className="object-cover" unoptimized={!isOptimizableImageSrc(r.photoUrl)} />
              </div>
            )}
            <div className="flex flex-col gap-3 px-4 py-3">
              <p className="text-sm font-semibold text-primary">{name}&rsquo;s last 7 days</p>
              <dl className="grid grid-cols-3 gap-2 text-center">
                {recapStats(r).map(s => (
                  <div key={s.label} className="rounded-xl border border-border px-1 py-2">
                    <dd className="text-2xl font-bold text-primary" data-family-recap-stat={s.label}>{s.value}</dd>
                    <dt className="text-xs text-muted">{s.label}</dt>
                  </div>
                ))}
              </dl>
              <Link href={`/athlete/${r.athleteId}`} className="ea-surface inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-sm font-semibold text-brand-fg">
                Open {name}&rsquo;s profile
              </Link>
            </div>
          </div>
        );
      })}
    </section>
  );
}
