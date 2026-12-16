'use client';

import { Plus } from 'lucide-react';
import TrainingCard from './TrainingCard';

/**
 * The Overview before the first workout (Training tab redesign, Task G, Dec 15 2026), for the athlete on
 * their own tab: the Training focus ring drawn dashed with "Fills in after your first workout", the
 * strongest lifts as pale bars, and one card that offers a first routine. No zero, no chart of nothing.
 * A visitor to an athlete with nothing recorded gets one plain line instead (`TrainingNothingYet`).
 */
export default function TrainingNewAthlete({ onBuildRoutine }: { onBuildRoutine: () => void }) {
  return (
    <>
      <TrainingCard heading="Training focus" data-training-new="focus">
        <div className="flex items-center gap-4">
          <svg viewBox="0 0 96 96" className="h-24 w-24 shrink-0" aria-hidden="true">
            <circle cx="48" cy="48" r="36" fill="none" stroke="var(--mech-label)" strokeWidth="10" strokeDasharray="6 8" opacity="0.5" />
          </svg>
          <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>
            Fills in after your first workout
          </p>
        </div>
      </TrainingCard>

      <TrainingCard heading="Strongest lifts" data-training-new="lifts">
        <div className="space-y-3" aria-hidden="true">
          {[100, 78, 60, 44].map(width => (
            <div key={width} className="h-3 rounded-full" style={{ width: `${width}%`, backgroundColor: 'var(--gym-track)' }} />
          ))}
        </div>
        <p className="mt-3 text-sm" style={{ color: 'var(--mech-text-soft)' }}>
          Your heaviest lifts show here once they are logged.
        </p>
      </TrainingCard>

      <TrainingCard heading="Your first routine" data-training-new="routine">
        <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>
          Pick the exercises once, then start the same workout in two taps.
        </p>
        <button type="button" onClick={onBuildRoutine} className="ea-gym-key mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold" data-training-new-routine="">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Build a routine
        </button>
      </TrainingCard>
    </>
  );
}

/** A visitor on an athlete with nothing recorded and nothing hidden: one line, in the reader's words. */
export function TrainingNothingYet({ firstName }: { firstName: string | null }) {
  return (
    <TrainingCard data-training-nothing="">
      <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>
        {firstName ?? 'This athlete'} has no training to show yet.
      </p>
    </TrainingCard>
  );
}
