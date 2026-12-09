'use client';

/**
 * /app/workout/start — the Workout's set-up step (Program E2, Oct 2026;
 * Tom: the Workout gets the set-up step too). A title, the routine (an
 * empty workout or a saved one), whether to time it (remembered on this
 * device), what will be recorded, and a banner when one is already in
 * progress. NOTHING IS WRITTEN BEFORE START: no draft, no row — the row and
 * its clock are born at the Start tap (useStartWorkout.start). Every door
 * that used to open the routine picker lands here.
 */

import { useState } from 'react';
import { InfoButton, InfoPanel, useInfoDisclosure } from '@/components/SectionInfo';
import SlideToConfirm from '@/components/mech/SlideToConfirm';
import GoldSwitch from '@/components/workouts/ui/GoldSwitch';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { backOr } from '@/lib/nav-back';
import { useDrafts } from '@/hooks/useDrafts';
import { useHydrated } from '@/hooks/useHydrated';
import { useStartWorkout } from '@/hooks/useStartWorkout';
import { readTimedDefault, writeTimedDefault } from '@/lib/workouts/timer-prefs';
import FaIcon from '@/components/FaIcon';
import { faArrowLeft } from '@/lib/icons/fa/arrow-left';
import { faPlay } from '@/lib/icons/fa/play';
import { faStopwatch } from '@/lib/icons/fa/stopwatch';

export default function WorkoutStartScreen() {
  const router = useRouter();
  const { routines, starting, start } = useStartWorkout(true);
  const drafts = useDrafts(true);
  // Start is disabled until React owns the page: a pre-hydration tap must never be swallowed.
  const hydrated = useHydrated();
  const inProgress = drafts.inProgress.find(d => d.kind === 'workout') ?? null;
  /** Unposted (Training fixes PR 4): a finished workout whose Post or Done was never reached — never "start another" over it unknowingly. */
  const unposted = inProgress ? null : drafts.drafts.find(d => d.kind === 'workout' && d.state === 'draft') ?? null;
  const [title, setTitle] = useState('');
  const [routineId, setRoutineId] = useState<string | null>(null);
  const [timed, setTimed] = useState<boolean>(() => readTimedDefault());
  const chosen = routineId ? routines.find(r => r.id === routineId) ?? null : null;
  const [infoRef, info] = useInfoDisclosure('timing and what will be recorded');

  const go = () => {
    writeTimedDefault(timed);
    void start(routineId, { title, timed });
  };

  const tile = 'ea-gym-key flex w-full items-center gap-3 rounded-[14px] px-4 text-left';

  return (
    <div className="ea-mech ea-gym min-h-screen pb-32" data-workout-start-screen="">
      <header className="sticky top-0 z-30 flex items-center gap-3 px-4 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))]" style={{ backgroundColor: 'var(--mech-page)' }}>
        <button type="button" onClick={() => backOr(router, '/athlete?tab=training')} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Back" data-workout-start-back="">
          <FaIcon icon={faArrowLeft} className="text-base" />
        </button>
        <h1 className="flex-1 truncate text-lg font-bold">Start a workout</h1>
      </header>

      <main className="mx-auto max-w-xl space-y-5 px-4 py-3">
        {unposted && (
          <div className="ea-gym-panel flex items-center gap-3 rounded-[14px] p-3 text-sm" role="status" data-workout-start-unposted={unposted.id}>
            <span className="ea-gym-lamp" data-tone="warn" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <span className="block font-semibold">A finished workout is waiting to be posted</span>
              <span className="block truncate" style={{ color: 'var(--mech-label)' }}>{unposted.title}</span>
            </div>
            <Link href={unposted.href} className="ea-gym-key inline-flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-semibold" data-workout-start-finish-posting="">
              Finish posting
            </Link>
          </div>
        )}
        {inProgress && (
          <div className="ea-gym-panel flex items-center gap-3 rounded-[14px] p-3 text-sm" role="status" data-workout-start-in-progress={inProgress.id}>
            <span className="ea-gym-lamp" data-tone="warn" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">A workout is in progress</span>
              <span className="block truncate" style={{ color: 'var(--mech-label)' }}>{inProgress.title}</span>
            </span>
            <Link href={inProgress.href} className="ea-gym-key inline-flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-sm font-semibold" data-workout-start-resume="">
              Resume
            </Link>
          </div>
        )}

        <label className="block">
          <span className="ea-mech-micro block">Title</span>
          <span className="ea-gym-well mt-2 flex h-[52px] items-center rounded-[14px] px-4">
            <input
              type="text"
              value={title}
              maxLength={120}
              onChange={e => setTitle(e.target.value)}
              placeholder={chosen ? chosen.name : 'My workout'}
              className="ea-mech-slot-input w-full text-base"
              data-workout-start-title=""
            />
          </span>
        </label>

        <div role="radiogroup" aria-label="Start from" className="space-y-5" data-workout-start-routines="">
          <div>
            <span className="ea-mech-micro block">Start from</span>
            <button
              type="button"
              role="radio"
              aria-checked={routineId === null}
              onClick={() => setRoutineId(null)}
              className={`${tile} mt-2 min-h-[56px]`}
              data-workout-start-routine="empty"
            >
              <span className="min-w-0 flex-1 font-semibold">Empty workout</span>
              {routineId === null && <span className="ea-gym-lamp" aria-hidden="true" />}
            </button>
          </div>
          {routines.length > 0 && (
            <div>
              <span className="ea-mech-micro block">Saved routines</span>
              <div className="mt-2 grid grid-cols-2 gap-3">
                {routines.map(r => (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={routineId === r.id}
                    onClick={() => setRoutineId(r.id)}
                    className={`${tile} min-h-[64px] py-2`}
                    data-workout-start-routine={r.id}
                  >
                    <span className="line-clamp-2 min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{r.name}</span>
                    {routineId === r.id && <span className="ea-gym-lamp" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div ref={infoRef} className="ea-gym-panel rounded-[14px] px-4 py-2">
          <div className="flex min-h-[44px] items-center gap-3">
            <FaIcon icon={faStopwatch} className="w-5 text-center ea-mech-icon" />
            <span className="font-semibold">Time this workout</span>
            <InfoButton d={info} dense />
            <span className="flex-1" />
            <GoldSwitch checked={timed} onChange={setTimed} label="Time this workout" hooks={{ 'data-workout-start-timed': timed ? 'on' : 'off' }} />
          </div>
          <InfoPanel d={info} className="pb-2">
            <p>{timed ? 'The clock runs from Start; pauses are excluded.' : 'No clock — the sets and reps are recorded, not the time.'}</p>
            <p className="mt-2 font-semibold">What will be recorded</p>
            <p data-workout-start-records="">sets, reps and weight{timed ? ' · the clock, pauses excluded' : ''} · rest per set · photos · records for every exercise.</p>
          </InfoPanel>
        </div>
      </main>

      <div className="ea-gym-bar fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-xl">
          <SlideToConfirm
            tone="gym"
            label={inProgress ? 'Slide to start another' : 'Slide to start'}
            busyLabel="Starting"
            doneLabel="Starting"
            ariaLabel={inProgress ? 'Slide to start another workout' : 'Slide to start'}
            onConfirm={go}
            disabled={!hydrated}
            busy={starting}
            icon={<FaIcon icon={faPlay} className="text-base" />}
            keyProps={{ 'data-workout-start': '', 'data-workout-start-ready': hydrated ? 'yes' : 'no' }}
          />
        </div>
      </div>
    </div>
  );
}
