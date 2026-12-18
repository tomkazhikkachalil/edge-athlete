'use client';

import { useMemo, useState } from 'react';
import Toggle from '@/components/settings/Toggle';
import { useToast } from '@/components/Toast';
import { MINUTES_IN_DAY, QUIET_STEP_MIN, minuteToClock } from '@/lib/push/quiet-hours';

// Quiet hours (348, Dec 18 2026): social phone notifications wait between two
// times on the person's own clock and arrive when the hours end. On for
// everyone, 22:00 to 08:00, until they change it here. The rules are in
// src/lib/push/quiet-hours.ts; the sweep enforces them.

export interface QuietValues {
  quiet_hours_enabled: boolean;
  quiet_start_min: number;
  quiet_end_min: number;
}

const MINUTES = Array.from({ length: MINUTES_IN_DAY / QUIET_STEP_MIN }, (_, i) => i * QUIET_STEP_MIN);

/** "10:00 PM" or "22:00", as this browser writes a time. */
function clockLabel(minute: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2026, 0, 1, Math.floor(minute / 60), minute % 60));
  } catch {
    return minuteToClock(minute);
  }
}

function deviceZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export default function QuietHoursSection({ values, onSaved }: { values: QuietValues; onSaved: (next: QuietValues) => void }) {
  const { showError } = useToast();
  const [saving, setSaving] = useState(false);
  const labels = useMemo(() => MINUTES.map(m => ({ minute: m, label: clockLabel(m) })), []);
  const zone = useMemo(() => deviceZone(), []);

  const save = async (patch: Partial<QuietValues>) => {
    if (saving) return;
    const next = { ...values, ...patch };
    if (next.quiet_start_min === next.quiet_end_min) {
      showError('Pick two different times', 'Quiet hours must start and end at different times.');
      return;
    }
    // Optimistic, then sync.
    onSaved(next);
    setSaving(true);
    try {
      const response = await fetch('/api/notifications/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        onSaved(values);
        showError('Save failed', 'Your quiet hours were not saved. Please try again.');
      }
    } catch (e) {
      console.error('Failed to save quiet hours:', e);
      onSaved(values);
      showError('Save failed', 'Your quiet hours were not saved. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const picker = (label: string, hook: string, value: number, key: 'quiet_start_min' | 'quiet_end_min') => (
    <label className="block min-w-0 flex-1 text-xs text-muted">
      {label}
      <select
        data-quiet-hours={hook}
        value={value}
        disabled={saving}
        onChange={e => void save({ [key]: Number(e.target.value) })}
        className="mt-1 block w-full min-h-[44px] rounded-lg border border-border bg-surface px-3 text-sm text-primary disabled:opacity-50"
      >
        {labels.map(o => (
          <option key={o.minute} value={o.minute}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="mb-8" data-quiet-hours-section="">
      <h3 className="text-sm font-semibold text-secondary uppercase tracking-wide mb-3">Quiet hours</h3>
      <div className="divide-y divide-border-subtle border border-border rounded-lg">
        <div className="flex items-center justify-between gap-4 p-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-primary">Hold social notifications</p>
            <p className="text-xs text-muted">
              Likes, comments, mentions, tags, fans and messages don&apos;t buzz your phone during these hours. They arrive when the hours end, and they are in the app
              the whole time.
            </p>
          </div>
          <Toggle
            on={values.quiet_hours_enabled}
            disabled={saving}
            onChange={() => void save({ quiet_hours_enabled: !values.quiet_hours_enabled })}
            label="Quiet hours"
          />
        </div>
        {values.quiet_hours_enabled && (
          <div className="p-4">
            <div className="flex gap-3">
              {picker('From', 'start', values.quiet_start_min, 'quiet_start_min')}
              {picker('Until', 'end', values.quiet_end_min, 'quiet_end_min')}
            </div>
            <p className="mt-3 text-xs text-muted" data-quiet-hours-note="">
              Reminders, event changes, live rounds, rides and safety alerts still come through at any hour.
              {zone ? ` Times follow your phone's clock (${zone.replace(/_/g, ' ')}).` : ''}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
