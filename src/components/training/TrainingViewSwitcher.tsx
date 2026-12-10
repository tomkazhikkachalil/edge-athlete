'use client';

import { useEffect, useRef } from 'react';
import { trainingViewsFor, type TrainingView } from '@/lib/training/views';

/**
 * Training's views (Training redesign PR 3, Nov 11 2026): one row of tabs
 * under the heading. It scrolls sideways before it wraps. The athlete has
 * five (Muscles is theirs alone, Dec 9 2026), which do not all fit a 375 px
 * phone: the row scrolls, and the selected tab is brought into view — by
 * moving the ROW only, never the page.
 */
export default function TrainingViewSwitcher({ view, onChange, owner = false }: { view: TrainingView; onChange: (view: TrainingView) => void; owner?: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    const tab = el?.querySelector<HTMLElement>(`[data-training-view="${view}"]`);
    if (!el || !tab) return;
    const left = tab.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft) el.scrollLeft = Math.max(0, left - 8);
    else if (left + tab.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left + tab.offsetWidth - el.clientWidth + 8;
  }, [view, owner]);
  return (
    <div ref={row} role="tablist" aria-label="Training views" className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" data-training-views={view}>
      {trainingViewsFor(owner).map(v => {
        const active = v.id === view;
        return (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(v.id)}
            className={`tr-pill shrink-0 min-h-[40px] rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
              active ? 'bg-brand text-white' : 'border border-border-strong text-secondary hover:bg-surface-muted hover:text-primary'
            }`}
            data-training-view={v.id}
          >
            {v.label}
          </button>
        );
      })}
    </div>
  );
}
