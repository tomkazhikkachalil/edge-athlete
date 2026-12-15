'use client';

import { ChevronRight } from 'lucide-react';
import { formatPr } from '@/lib/workouts/prs';
import type { StrongLift } from '@/lib/workouts/exercise-list';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

interface BestsAnswer {
  strongest?: StrongLift[];
  unit?: 'lb' | 'kg';
  hidden?: boolean;
}

/**
 * The Overview's "Strongest lifts" (Training tab redesign, Task A, Dec 14 2026):
 * the four lifts with the heaviest best set, as bars scaled to the heaviest.
 * A lift that rose in the last three months says by how much ("+45 lbs" — the
 * unit is always written). A row opens that lift on Progress.
 *
 * The numbers are the bests route's own (`strongest`), so this card and the
 * lift's page can never disagree. A visitor who may not see bests gets no
 * card at all; an athlete with no weighted lift yet gets none either.
 */
export default function StrongestLifts({ profileId, reloadKey, onOpen }: { profileId: string; reloadKey: number; onOpen: (ref: string) => void }) {
  const { load, retry } = useCardLoad<BestsAnswer>(`/api/profile/${profileId}/training/bests`, reloadKey);
  const { unit: chosen } = useLiftUnit();
  if (load.status === 'loading') return <TrainingCardSkeleton rows={4} />;
  if (load.status === 'error') return <TrainingCardError what="Strongest lifts" onRetry={retry} />;
  const lifts = load.data.strongest ?? [];
  if (load.data.hidden || lifts.length === 0) return null;
  const unit = chosen ?? load.data.unit ?? 'lb';
  const top = Math.max(...lifts.map(l => l.heaviest), 1);
  return (
    <TrainingCard heading="Strongest lifts" data-training-strongest={lifts.length}>
      <ul className="space-y-1">
        {lifts.map(lift => (
          <li key={lift.ref}>
            <button
              type="button"
              onClick={() => onOpen(lift.ref)}
              className="ea-interactive -mx-2 block min-h-[44px] w-[calc(100%+1rem)] rounded-lg px-2 py-1.5 text-left"
              data-strong-lift={lift.ref}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>
                    {lift.name}
                  </span>
                  {lift.gain !== null && (
                    <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold" style={{ color: 'var(--mech-good-text)', boxShadow: 'inset 0 0 0 1.5px var(--mech-good-text)' }} data-strong-lift-gain="">
                      +{formatPr('heaviest', lift.gain, unit)}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="ea-mech-readout text-sm">{formatPr('heaviest', lift.heaviest, unit)}</span>
                  <ChevronRight className="h-4 w-4" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />
                </span>
              </span>
              <span className="mt-1.5 block h-2.5 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }} aria-hidden="true">
                <span className="block h-full rounded-full" style={{ width: `${Math.max(4, (lift.heaviest / top) * 100)}%`, backgroundColor: 'var(--gym-primary)' }} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </TrainingCard>
  );
}
