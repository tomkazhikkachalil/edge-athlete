'use client';

import { useId } from 'react';
import { EFFORT_BAR_COUNT, effortBand, effortBarHeight, effortName } from '@/lib/workouts/effort';

/**
 * The gym workout's effort control (Tom's redesign spec, Dec 8 2026, A5): ten
 * bars that rise from 1 to 10 like a rev counter, each with its number under
 * it; the bars up to the chosen value are lit (1–4 green, 5–7 amber, 8–10
 * red). The chosen value and its name read at the right of the heading, so
 * the answer is never the colour alone. The same answer and the same hooks as
 * the shared EffortChips (a radiogroup, `data-effort`, `data-finish-effort`;
 * the chosen bar again clears it), which the activities keep.
 */
export default function EffortBars({ value, onChange, disabled }: { value: number | null; onChange: (v: number | null) => void; disabled?: boolean }) {
  const labelId = useId();
  return (
    <div data-finish-effort={value ?? ''}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="ea-mech-micro" id={labelId}>Effort</p>
        <p className="ea-mech-readout text-sm" data-effort-readout="" aria-live="polite">
          {value ? `${value} · ${effortName(value)}` : <span style={{ color: 'var(--mech-label)' }}>Not set</span>}
        </p>
      </div>
      <div className="mt-2 flex items-end gap-1" role="radiogroup" aria-labelledby={labelId}>
        {Array.from({ length: EFFORT_BAR_COUNT }, (_, i) => i + 1).map(n => (
          <button
            key={n}
            type="button"
            role="radio"
            disabled={disabled}
            aria-checked={value === n}
            aria-label={`${n} — ${effortName(n)}`}
            onClick={() => onChange(value === n ? null : n)}
            className="ea-gym-effort flex min-h-[72px] min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-md"
            data-effort={n}
            data-lit={value !== null && n <= value ? effortBand(n) : undefined}
          >
            <span className="w-full rounded-[4px]" style={{ height: effortBarHeight(n) }} aria-hidden="true" />
            <span className="ea-mech-readout text-[11px] leading-3" aria-hidden="true">{n}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
