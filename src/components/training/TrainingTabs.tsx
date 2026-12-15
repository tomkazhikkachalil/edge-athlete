'use client';

import { trainingViewsFor, type TrainingView } from '@/lib/training/views';

/**
 * Training's tabs (Training tab redesign, Task A, Dec 14 2026): Overview,
 * Progress, Calendar and — for the athlete alone — Routines. One line of equal
 * columns at every width (four fit a 320 px phone at 13 px), so nothing
 * scrolls sideways and nothing wraps.
 */
export default function TrainingTabs({ view, onChange, owner = false }: { view: TrainingView; onChange: (view: TrainingView) => void; owner?: boolean }) {
  const views = trainingViewsFor(owner);
  return (
    <div role="tablist" aria-label="Training views" className="grid gap-1" style={{ gridTemplateColumns: `repeat(${views.length}, minmax(0, 1fr))` }} data-training-views={view}>
      {views.map(v => {
        const active = v.id === view;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(v.id)}
            className={`min-h-[44px] min-w-0 truncate rounded-full px-1 text-[13px] font-semibold transition-colors ${active ? '' : 'ea-gym-key'}`}
            style={active ? { backgroundColor: 'var(--gym-primary)', color: '#ffffff' } : undefined}
            data-training-view={v.id}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}
