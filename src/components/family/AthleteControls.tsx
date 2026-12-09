'use client';

import { useCallback, useEffect, useState } from 'react';
import { clockWord, quietLine, type QuietHours } from '@/lib/family/safety';
import { useAuth } from '@/lib/auth';
import { FEATURE_FLAGS } from '@/lib/features';
import { useToast } from '@/components/Toast';
import {
  CONTROL_ROWS,
  ROW_LABEL,
  athleteLine,
  canAsk,
  presetLabel,
  type ControlPreset,
  type ControlRow,
  type Controls,
} from '@/lib/family/controls';
import { LEVEL_TONE, Legend } from './ControlsPanel';
import { CARD, Eyebrow, Lamp, LoadFailed, loadFailed } from './ui';

/**
 * Family console, screen 9: a managed athlete's own Controls. Read only:
 * what each row means from their side, who set it, and an Ask button for
 * one step more freedom. Renders nothing unless the redesign is on and the
 * signed-in account is a managed athlete.
 */

interface Payload {
  /** 328 */
  quiet?: QuietHours | null;
  locked?: boolean;
  managed: boolean;
  controls?: Controls;
  preset?: ControlPreset | null;
  updatedAt?: string | null;
  setByFirstName?: string;
  asked?: ControlRow[];
}

export default function AthleteControls() {
  const { profile } = useAuth();
  const { showError, showNotice } = useToast();
  const on = FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 && profile?.supervision_state === 'supervised';
  const [data, setData] = useState<Payload | null>(null);
  const [asking, setAsking] = useState<ControlRow | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/profile/controls', { cache: 'no-store' });
      if (res.ok) setData((await res.json()) as Payload);
      setFailed(!res.ok && loadFailed(res.status));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state lands after the await
    if (on) void load();
  }, [on, load]);
  // A guardian's change (or an answer to an Ask) shows when they come back to the tab.
  useEffect(() => {
    if (!on) return;
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [on, load]);

  if (on && !data && failed) return <LoadFailed what="Your settings from your guardian" onRetry={() => void load()} />;
  if (!on || !data?.managed || !data.controls) return null;
  const controls = data.controls;
  const guardian = data.setByFirstName || 'Your guardian';
  const asked = new Set(data.asked ?? []);

  const ask = async (row: ControlRow) => {
    if (asking) return;
    setAsking(row);
    try {
      const res = await fetch('/api/profile/controls/asks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ row }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 409) throw new Error(json.error || 'Could not send your ask');
      setData(d => (d ? { ...d, asked: [...(d.asked ?? []), row] } : d));
      if (res.ok) showNotice('Asked', `${guardian} gets it right away.`);
    } catch (e) {
      showError('Not sent', e instanceof Error ? e.message : 'Please try again');
    } finally {
      setAsking(null);
    }
  };

  return (
    <section className="mb-6 flex flex-col gap-3" data-family-athlete-controls="">
      <div>
        <Eyebrow>Your account</Eyebrow>
        <h2 className="text-lg font-bold text-primary">Controls</h2>
      </div>
      <div className={`${CARD} px-4 py-3`}>
        <p className="text-sm font-bold text-primary">Set by {guardian}</p>
        <p className="text-xs text-muted">
          {presetLabel(data.preset ?? null)}
          {data.updatedAt ? ` · updated ${new Date(data.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}
        </p>
      </div>
      {data.locked && (
        <div className={`${CARD} !border-danger-border px-4 py-3`} data-family-athlete-locked="">
          <p className="text-sm font-bold text-primary">Your account is locked</p>
          <p className="text-xs text-muted">Your profile is hidden, and messages and posting are paused until a guardian unlocks it.</p>
        </div>
      )}
      {data.quiet && (
        <div className={`${CARD} px-4 py-3`} data-family-athlete-quiet="">
          <p className="text-sm font-bold text-primary">{quietLine(data.quiet, true)}</p>
          <p className="text-xs text-muted">New messages wait until {clockWord(data.quiet.end)}. Messages from your guardians always arrive.</p>
        </div>
      )}
      <Legend own="Your own" />
      {CONTROL_ROWS.map(row => {
        const level = controls[row];
        const isAsked = asked.has(row);
        return (
          <div key={row} className={`${CARD} flex items-center gap-3 px-4 py-3`} data-family-athlete-row={row} data-level={level}>
            <Lamp tone={LEVEL_TONE[level]} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-primary">{ROW_LABEL[row]}</p>
              <p className="text-xs text-muted">{athleteLine(row, level, guardian)}</p>
            </div>
            {isAsked ? (
              <span className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-surface-sunken px-3 text-sm font-semibold text-secondary" data-family-asked="">
                <Lamp tone="warn" />
                Asked
              </span>
            ) : canAsk(row, level) ? (
              <button
                type="button"
                disabled={asking !== null}
                onClick={() => void ask(row)}
                className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl border border-brand/50 px-4 text-sm font-semibold text-brand-fg hover:bg-brand-soft disabled:opacity-50"
              >
                {asking === row ? 'Asking…' : 'Ask'}
              </button>
            ) : null}
          </div>
        );
      })}
      <p className="text-center text-xs text-muted">Tap Ask to request more freedom. {guardian} gets it right away.</p>
    </section>
  );
}
