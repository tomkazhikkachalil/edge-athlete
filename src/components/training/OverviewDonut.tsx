'use client';

// The Overview's "Training focus" (Training tab redesign, Task C, Dec 15 2026):
// each body area's share of the athlete's hard sets over the last 30 days, as a
// donut with six named keys. The athlete's alone: the read takes no profile id
// (it is the muscle map's), so nobody else can ask for it. A key selects its
// area and the centre shows that share and name; "Body map" opens the muscle
// map on Progress. Nothing is said by colour alone: every area is a key with
// its name and its percent.

import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { MUSCLE_AREAS, areaShares, muscleStats, periodWindow, regionStats, type MuscleSession } from '@/lib/workouts/muscle-history';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

const R = 42;
const STROKE = 14;
const ROUND = 2 * Math.PI * R;

export default function OverviewDonut({ reloadKey, onBodyMap }: { reloadKey: number; onBodyMap: (area: string | null) => void }) {
  const { load, retry } = useCardLoad<{ sessions?: MuscleSession[] }>('/api/workouts/muscles', reloadKey);
  const [now] = useState(() => new Date());
  const [chosen, setChosen] = useState<string | null>(null);

  const shares = useMemo(() => {
    if (load.status !== 'ready') return null;
    const win = periodWindow('1m', now);
    return areaShares(regionStats(muscleStats(load.data.sessions ?? [], win.from, win.to), null));
  }, [load, now]);

  if (load.status === 'loading') return <TrainingCardSkeleton rows={3} />;
  if (load.status === 'error') return <TrainingCardError what="Training focus" onRetry={retry} />;
  // Nothing trained in the last 30 days: no empty ring.
  if (!shares || shares.every(s => s.pct === 0)) return null;

  const rows = MUSCLE_AREAS.map((a, i) => ({ ...a, pct: shares.find(s => s.region === a.region)!.pct, colour: `var(--gym-area-${i + 1})` }));
  const top = [...rows].sort((a, b) => b.pct - a.pct)[0];
  const shown = rows.find(r => r.id === chosen) ?? top;
  const arcs = rows.reduce<Array<{ id: string; colour: string; length: number; offset: number }>>((list, r) => {
    const before = list.reduce((n, a) => n + a.length, 0);
    return r.pct > 0 ? [...list, { id: r.id, colour: r.colour, length: (r.pct / 100) * ROUND, offset: before }] : list;
  }, []);

  return (
    <TrainingCard
      heading="Training focus"
      trailing={
        <button type="button" onClick={() => onBodyMap(chosen)} className="ea-interactive -my-3 inline-flex min-h-[44px] items-center gap-0.5 rounded-lg text-sm font-semibold" style={{ color: 'var(--mech-accent-light, var(--gym-primary))' }} data-training-body-map="">
          Body map
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      }
      data-training-focus={shown.id}
    >
      {/* A phone: the ring above its keys (beside it, "Shoulders" was cut at 375 px). Wider: side by side. */}
      {/* The large screen: the card is in the tab's first column, as narrow as a phone, so the ring is above again. */}
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:gap-4 xl:flex-col xl:gap-3">
        <div className="relative h-[120px] w-[120px] shrink-0">
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label={`Share of hard sets by body area, last 30 days: ${rows.map(r => `${r.label} ${r.pct}%`).join(', ')}`}>
            <circle cx="50" cy="50" r={R} fill="none" stroke="var(--gym-track)" strokeWidth={STROKE} />
            {arcs.map(a => (
              <circle
                key={a.id}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke={a.colour}
                strokeWidth={a.id === shown.id ? STROKE + 3 : STROKE}
                strokeDasharray={`${Math.max(0, a.length - 1)} ${ROUND}`}
                strokeDashoffset={-a.offset}
                data-focus-arc={a.id}
              />
            ))}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center" aria-live="polite" data-focus-centre="">
            <span className="ea-mech-readout text-2xl leading-none">{shown.pct}%</span>
            <span className="mt-1 text-xs font-semibold" style={{ color: 'var(--mech-label)' }}>{shown.label}</span>
          </div>
        </div>
        <div className="grid w-full min-w-0 flex-1 grid-cols-1 gap-2 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-2" role="group" aria-label="Body area">
          {rows.map(r => (
            <button key={r.id} type="button" aria-pressed={shown.id === r.id} onClick={() => setChosen(r.id)} className="ea-gym-key flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl px-2.5 text-left" data-focus-area={r.id}>
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: r.colour }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{r.label}</span>
              <span className="ea-mech-readout shrink-0 text-xs">{r.pct}%</span>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-xs" style={{ color: 'var(--mech-label)' }}>
        Hard sets by body area, last 30 days
      </p>
    </TrainingCard>
  );
}
