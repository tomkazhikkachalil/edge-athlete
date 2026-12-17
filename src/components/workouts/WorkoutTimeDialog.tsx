'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { parseWorkoutTime } from '@/lib/workouts/check-in';
import { formatDuration } from '@/lib/workouts/summary';

// ── The workout's two time questions (Dec 17 2026; rules in workouts/check-in.ts) ──
// CheckInDialog: "Still working out?" on a workout gone quiet, and "When did
// you finish?" on a Finish after a quiet stretch. EditTimeDialog: the time of
// a finished workout, corrected. Both answer through a button, never a tap
// outside: a guess here is a wrong number on the athlete's profile.

const KEY = 'min-h-[44px] w-full rounded-lg border border-border-strong px-4 py-2 text-left font-medium text-secondary transition-colors hover:bg-surface-muted disabled:opacity-50';
const PRIMARY = 'min-h-[44px] w-full rounded-lg bg-brand px-4 py-2 text-left font-medium text-white hover:bg-brand-hover disabled:opacity-50';

function Shell({ title, hook, children }: { title: string; hook: string; children: ReactNode }) {
  useBodyScrollLock(true);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boxRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" data-workout-time-dialog={hook}>
      <div ref={boxRef} tabIndex={-1} className="max-h-modal w-full max-w-md overflow-y-auto rounded-lg bg-surface-raised p-4 shadow-xl sm:p-6" role="dialog" aria-modal="true" aria-labelledby="workout-time-title">
        <h2 id="workout-time-title" className="text-xl font-bold text-primary">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** Hours and minutes, and the button that takes them. */
function TimeForm({ initialSeconds, maxSeconds, busy, submitLabel, onSubmit }: { initialSeconds: number | null; maxSeconds?: number; busy: boolean; submitLabel: string; onSubmit: (seconds: number) => void }) {
  const startMinutes = initialSeconds === null ? null : Math.round(initialSeconds / 60);
  const [hours, setHours] = useState(startMinutes === null ? '' : String(Math.floor(startMinutes / 60)));
  const [minutes, setMinutes] = useState(startMinutes === null ? '' : String(startMinutes % 60));
  const [error, setError] = useState('');
  const field = 'h-11 w-20 rounded-lg border border-border-strong bg-surface px-2 text-center text-base text-primary';
  return (
    <form
      className="mt-3"
      onSubmit={e => {
        e.preventDefault();
        const seconds = parseWorkoutTime(hours, minutes);
        if (seconds === null) return setError('Enter a time from 1 minute to 32 hours.');
        // A workout cannot have ended in the future: longer than it has been open is a typing slip.
        if (maxSeconds !== undefined && seconds > maxSeconds) return setError(`That is longer than this workout has been open (${formatDuration(maxSeconds)}).`);
        setError('');
        onSubmit(seconds);
      }}
    >
      <div className="flex flex-wrap items-center gap-2 text-secondary">
        <input type="text" inputMode="numeric" maxLength={2} value={hours} onChange={e => setHours(e.target.value)} placeholder="0" aria-label="Hours" className={field} data-workout-time-hours="" />
        <span>h</span>
        <input type="text" inputMode="numeric" maxLength={4} value={minutes} onChange={e => setMinutes(e.target.value)} placeholder="0" aria-label="Minutes" className={field} data-workout-time-minutes="" />
        <span>min</span>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400" data-workout-time-error="">{error}</p>}
      <button type="submit" disabled={busy} className={`${PRIMARY} mt-3 text-center`} data-workout-time-save="">{busy ? 'Saving…' : submitLabel}</button>
    </form>
  );
}

export interface CheckInDialogProps {
  /** open = the workout was opened (or came back on screen) after a quiet stretch; finish = Finish was tapped after one. */
  reason: 'open' | 'finish';
  /** "6:40 PM", or "Sat 6:40 PM" on another day. */
  lastLoggedLabel: string;
  /** The workout's time if it ended at the last thing logged; null when nothing was logged (a race, a run). */
  lastSeconds: number | null;
  /** The workout's time if it ended now; null past the 32-hour ceiling. */
  nowSeconds: number | null;
  /** The longest time that can be typed: what is on the clock. */
  maxSeconds: number;
  busy: boolean;
  onKeepGoing: () => void;
  onFinishLast: () => void;
  onFinishNow: () => void;
  onFinishAfter: (seconds: number) => void;
}

export function CheckInDialog({ reason, lastLoggedLabel, lastSeconds, nowSeconds, maxSeconds, busy, onKeepGoing, onFinishLast, onFinishNow, onFinishAfter }: CheckInDialogProps) {
  const [other, setOther] = useState(false);
  const keepGoing = (
    <button type="button" onClick={onKeepGoing} disabled={busy} className={reason === 'open' ? PRIMARY : KEY} data-check-in-keep="">
      {reason === 'open' ? 'Yes, keep going' : 'Not finished, keep going'}
    </button>
  );
  return (
    <Shell title={reason === 'open' ? 'Still working out?' : 'When did you finish?'} hook={`check-in-${reason}`}>
      <p className="mt-2 text-secondary">
        {lastSeconds === null ? 'Nothing has been logged in this workout yet, and the clock is still running.' : `You last logged something at ${lastLoggedLabel}, and the clock is still running.`}
        {nowSeconds === null && ' It has passed 32 hours, the most one workout can record.'}
      </p>
      <div className="mt-4 space-y-2">
        {reason === 'open' && keepGoing}
        {lastSeconds !== null && (
          <button type="button" onClick={onFinishLast} disabled={busy} className={reason === 'finish' ? PRIMARY : KEY} data-check-in-last="">
            {reason === 'open' ? 'No, I finished' : 'I finished'} at {lastLoggedLabel} · {formatDuration(lastSeconds)}
          </button>
        )}
        {nowSeconds !== null && (
          <button type="button" onClick={onFinishNow} disabled={busy} className={KEY} data-check-in-now="">
            I finished just now · {formatDuration(nowSeconds)}
          </button>
        )}
        {!other && (
          <button type="button" onClick={() => setOther(true)} disabled={busy} className={KEY} data-check-in-other="">Enter how long it took</button>
        )}
        {other && <TimeForm initialSeconds={null} maxSeconds={maxSeconds} busy={busy} submitLabel="Finish with this time" onSubmit={onFinishAfter} />}
        {reason === 'finish' && keepGoing}
      </div>
    </Shell>
  );
}

export function EditTimeDialog({ seconds, busy, onSave, onCancel }: { seconds: number; busy: boolean; onSave: (seconds: number) => void; onCancel: () => void }) {
  return (
    <Shell title="Edit the workout time" hook="edit">
      <p className="mt-2 text-secondary">How long did this workout take? Your Training totals and its post follow.</p>
      <TimeForm initialSeconds={seconds} busy={busy} submitLabel="Save time" onSubmit={onSave} />
      <button type="button" onClick={onCancel} disabled={busy} className={`${KEY} mt-2 text-center`} data-workout-time-cancel="">Cancel</button>
    </Shell>
  );
}
