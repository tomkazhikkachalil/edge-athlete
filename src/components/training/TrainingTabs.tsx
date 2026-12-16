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
    // One line of equal columns; on the large screen the row sits in the first column, two keys a line.
    <div role="tablist" aria-label="Training views" className="grid grid-cols-[repeat(var(--tabs),minmax(0,1fr))] gap-1 xl:grid-cols-2" style={{ '--tabs': views.length } as React.CSSProperties} data-training-views={view}>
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
