'use client';

/**
 * Weight suggestions (the gym redesign, Task D): the switch and the weight
 * step, in the Training settings. Its own read and its own saves
 * (`/api/settings/training`) — a change is saved as it is made and is not part
 * of the modal's Save. The SERVER decides whether the switch may go on: never
 * for a supervised profile, and only after a passed calibration; its refusal
 * is shown here in its own words.
 */

import { useEffect, useState } from 'react';
import SectionInfo from '@/components/SectionInfo';
import { useLiftUnit, useLiftUnitSaves } from '@/hooks/useLiftUnit';
import { CANNOT_ENABLE_TEXT, cannotEnable, WEIGHT_STEPS, type TrainingSettings } from '@/lib/workouts/training-settings';

export default function WeightSuggestionsSetting() {
  const [settings, setSettings] = useState<TrainingSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // The step is a number of the athlete's lifting unit (340); not chosen = of the unit each set is in.
  const { unit: liftUnit } = useLiftUnit();
  // The account took a new lifting unit: the server moved the step to the nearest step of that unit, so read it again.
  const unitSaves = useLiftUnitSaves();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/settings/training', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { settings?: TrainingSettings };
        if (!cancelled && data.settings) setSettings(data.settings);
      } catch {
        /* the section stays hidden: nothing here is needed to use Training */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [unitSaves]);

  if (!settings) return null;

  const save = async (patch: { suggestionsEnabled?: boolean; weightStep?: number | null }) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/settings/training', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(patch) });
      const data = (await res.json().catch(() => null)) as { settings?: TrainingSettings; error?: string } | null;
      if (!res.ok || !data?.settings) setMessage(data?.error || 'Not saved. Try again.');
      else setSettings(data.settings);
    } catch {
      setMessage('Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const blocked = cannotEnable(settings);
  const hint = blocked ? CANNOT_ENABLE_TEXT[blocked] : settings.calibrationError === null ? '' : `Calibrated: your last test was ${settings.calibrationError} ${settings.calibrationError === 1 ? 'rep' : 'reps'} off.`;

  return (
    <div className="border-t border-border-subtle pt-4" data-weight-suggestions={settings.suggestionsEnabled ? 'on' : 'off'}>
      <SectionInfo as="p" heading="Weight suggestions" label="weight suggestions" headingClassName="text-sm font-semibold text-primary" dense className="mb-3">
        <p>
          After a lift set you can tap how many reps you had left. With suggestions on, the next set&rsquo;s weight is
          filled in from that: the same weight inside the target range, 4% up or down for each rep outside it, and 4%
          down for each rep missed. Sets over 12 reps get no suggestion. Start light the first time on an exercise.
        </p>
      </SectionInfo>
      <label className={`flex items-center gap-3 rounded-xl border border-border px-3 py-2.5 ${blocked ? 'opacity-70' : 'cursor-pointer'}`}>
        <input
          type="checkbox"
          checked={settings.suggestionsEnabled}
          disabled={busy || (blocked !== null && !settings.suggestionsEnabled)}
          onChange={() => void save({ suggestionsEnabled: !settings.suggestionsEnabled })}
          className="w-5 h-5 rounded"
          data-weight-suggestions-switch=""
        />
        <span>
          <span className="block text-sm font-semibold text-primary">Suggest weights from reps left</span>
          <span className="block text-xs text-muted" data-weight-suggestions-hint="">{hint || 'The next set and the next session start from your rating.'}</span>
        </span>
      </label>
      {!settings.supervised && (
        <div className="mt-3 flex items-center justify-between gap-3">
          <label htmlFor="weight-step" className="text-sm font-semibold text-secondary">Smallest weight change</label>
          <select
            id="weight-step"
            value={settings.weightStep === null ? '' : String(settings.weightStep)}
            disabled={busy}
            onChange={e => void save({ weightStep: e.target.value === '' ? null : Number(e.target.value) })}
            className="px-3 py-2.5 border border-border-strong rounded-lg text-base bg-surface"
            data-weight-step=""
          >
            <option value="">{liftUnit === 'kg' ? 'Default (2.5 kg)' : liftUnit === 'lb' ? 'Default (5 lb)' : 'Default (5 lb / 2.5 kg)'}</option>
            {WEIGHT_STEPS.map(step => (
              // No lifting unit chosen: the number is read in each set's own unit, and the option says so.
              <option key={step} value={step}>{liftUnit ? `${step} ${liftUnit}` : `${step} lb / ${step} kg`}</option>
            ))}
          </select>
        </div>
      )}
      {message && <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">{message}</p>}
    </div>
  );
}
