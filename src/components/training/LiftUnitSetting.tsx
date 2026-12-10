'use client';

/**
 * The lifting unit (340, Dec 10 2026): lb or kg for every lifted weight in
 * Training, in the Training settings. Saved as it is chosen (its own save,
 * `/api/settings/units`), not by the modal's Save. Neither key is lit until
 * the athlete chooses: until then each weight reads in the unit it was logged
 * in. Nothing already logged is rewritten by choosing.
 */

import { useState } from 'react';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import type { LiftUnit } from '@/lib/workouts/weight-unit';

const UNITS: Array<{ unit: LiftUnit; label: string }> = [
  { unit: 'lb', label: 'lb' },
  { unit: 'kg', label: 'kg' },
];

export default function LiftUnitSetting() {
  const { unit, setUnit } = useLiftUnit();
  const [failed, setFailed] = useState(false);

  const choose = async (next: LiftUnit) => {
    if (next === unit) return;
    setFailed(false);
    const saved = await setUnit(next);
    if (!saved) setFailed(true);
  };

  return (
    <div className="border-t border-border-subtle pt-4" data-lift-unit={unit ?? 'unset'}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-primary">Lifting weights</p>
          <p className="text-xs text-muted" data-lift-unit-line="">
            {unit
              ? `Every weight and volume in Training reads in ${unit}. What you logged is kept as you typed it.`
              : 'Choose one unit for every weight and volume in Training.'}
          </p>
        </div>
        <div className="flex shrink-0 overflow-hidden rounded-lg border border-border-strong" role="group" aria-label="Lifting unit">
          {UNITS.map(u => (
            <button
              key={u.unit}
              type="button"
              aria-pressed={unit === u.unit}
              onClick={() => void choose(u.unit)}
              className={`ea-interactive min-h-[44px] min-w-[52px] px-3 text-sm font-semibold ${unit === u.unit ? 'bg-brand text-white' : 'bg-surface text-secondary'}`}
              data-lift-unit-key={u.unit}
            >
              {u.label}
            </button>
          ))}
        </div>
      </div>
      {failed && <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">Not saved to your account. Check your connection and choose again.</p>}
    </div>
  );
}
