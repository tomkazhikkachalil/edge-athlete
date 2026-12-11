'use client';

/**
 * /app/workout/routine/[id] — the routine preview (Tom's gym redesign, Task
 * B3, Dec 9 2026). A routine tile on the start screen opens it: the volume of
 * the routine's last six workouts, what each exercise will start with and what
 * it reached last time, an "Update routine" bar when the last workout moved
 * past the saved routine, and "Start with" above the slide.
 *
 * ONE read (`/api/workout-routines/[id]/preview`); everything shown is derived
 * in src/lib/workouts/routine-preview.ts. NOTHING IS WRITTEN BEFORE START —
 * except "Update routine", which is its own button, says what it changes and
 * can be undone here (the routine it replaced is kept on the screen).
 * "Start with" fills this one workout and never changes the saved routine.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { shownVolume, unitWord } from '@/lib/workouts/weight-unit';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronDown, ChevronRight, Pencil, Play } from 'lucide-react';
import SlideToConfirm from '@/components/mech/SlideToConfirm';
import RoutineEditorModal from './RoutineEditorModal';
import ExerciseName from './ExerciseName';
import { backOr } from '@/lib/nav-back';
import { invalidate } from '@/lib/net/query-cache';
import { useHydrated } from '@/hooks/useHydrated';
import { useStartWorkout } from '@/hooks/useStartWorkout';
import { readTimedDefault } from '@/lib/workouts/timer-prefs';
import type { RoutineExercise, WorkoutRoutine } from '@/lib/workouts/routines';
import {
  applyLastToRoutine,
  hasDiff,
  previewRows,
  routineDiff,
  routineDiffText,
  START_WITH_LABELS,
  startWithOptions,
  volumeBars,
  volumeChange,
  volumeChangeText,
  type RoutineSession,
  type StartWith,
} from '@/lib/workouts/routine-preview';

interface PreviewData {
  routine: WorkoutRoutine;
  sessions: RoutineSession[];
  sessionCount: number;
  /** Task D: the athlete's weight suggestions are on ("Suggested" is offered), and their weight step. */
  suggestions?: boolean;
  weightStep?: number | null;
}

type Load = { state: 'loading' } | { state: 'missing' } | { state: 'error' } | { state: 'ready'; data: PreviewData };

const START_FALLBACK = '/app/workout/start';

export default function RoutinePreviewScreen({ routineId }: { routineId: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  // The hook's routines list is not read here (false): this screen has its own one read.
  const { starting, start } = useStartWorkout(false);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reload, setReload] = useState(0);
  const [startWith, setStartWith] = useState<StartWith | null>(null);
  const [selectedBar, setSelectedBar] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // "Update routine": the write in flight, and the routine it replaced (what Undo puts back).
  const [updating, setUpdating] = useState(false);
  const [replaced, setReplaced] = useState<RoutineExercise[] | null>(null);
  const [updateError, setUpdateError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/workout-routines/${routineId}/preview`, { credentials: 'include', cache: 'no-store' });
        if (cancelled) return;
        if (response.status === 404 || response.status === 400) return setLoad({ state: 'missing' });
        if (!response.ok) return setLoad({ state: 'error' });
        const data = (await response.json()) as PreviewData;
        if (!cancelled) setLoad({ state: 'ready', data });
      } catch {
        if (!cancelled) setLoad({ state: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routineId, reload]);

  const data = load.state === 'ready' ? load.data : null;
  const routine = data?.routine ?? null;
  const sessions = useMemo(() => data?.sessions ?? [], [data]);
  const options = routine ? startWithOptions(routine.weightsMode, data?.suggestions === true) : [];
  const weightStep = data?.weightStep ?? null;
  const chosen: StartWith = startWith && options.includes(startWith) ? startWith : options[0] ?? 'saved';
  const bars = useMemo(() => volumeBars(sessions), [sessions]);
  const selected = bars.find(b => b.id === selectedBar) ?? bars[bars.length - 1] ?? null;
  // The athlete's lifting unit (340): every weight and the volume on this screen. Null = as logged, volume in pounds.
  const { unit: liftUnit } = useLiftUnit();
  const rows = useMemo(() => (routine ? previewRows(routine, sessions, chosen, weightStep, liftUnit) : []), [routine, sessions, chosen, weightStep, liftUnit]);
  const diff = useMemo(() => (routine ? routineDiff(routine, sessions[0]) : null), [routine, sessions]);

  const writeExercises = useCallback(async (exercises: RoutineExercise[]): Promise<boolean> => {
    if (!routine) return false;
    setUpdating(true);
    setUpdateError('');
    try {
      const response = await fetch(`/api/workout-routines/${routine.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ exercises, weightsMode: routine.weightsMode }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.routine) {
        setUpdateError(body?.error || 'The routine was not changed. Try again.');
        return false;
      }
      invalidate('/api/workout-routines');
      setLoad(prev => (prev.state === 'ready' ? { state: 'ready', data: { ...prev.data, routine: body.routine as WorkoutRoutine } } : prev));
      return true;
    } catch {
      setUpdateError('The routine was not changed. Try again.');
      return false;
    } finally {
      setUpdating(false);
    }
  }, [routine]);

  const updateRoutine = async () => {
    if (!routine || updating) return;
    const before = routine.exercises;
    if (await writeExercises(applyLastToRoutine(routine, sessions[0]))) setReplaced(before);
  };
  const undoUpdate = async () => {
    if (!replaced || updating) return;
    if (await writeExercises(replaced)) setReplaced(null);
  };

  const go = () => {
    if (!routine) return;
    void start(routine.id, { timed: readTimedDefault(), startWith: chosen });
  };

  const header = (title: string, sub: string | null, edit: boolean) => (
    <header className="sticky top-0 z-30 flex items-center gap-3 px-4 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))]" style={{ backgroundColor: 'var(--mech-page)' }}>
      <button type="button" onClick={() => backOr(router, START_FALLBACK)} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Back" data-routine-preview-back="">
        <ArrowLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-bold leading-6">{title}</h1>
        {sub && <p className="ea-mech-micro truncate" data-routine-preview-sub="">{sub}</p>}
      </div>
      {edit && (
        <button type="button" onClick={() => setEditing(true)} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Edit routine" data-routine-preview-edit="">
          <Pencil className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </header>
  );

  if (!routine || !data) {
    return (
      <div className="ea-mech ea-gym min-h-screen" data-routine-preview={load.state}>
        {header('Routine', null, false)}
        <main className="mx-auto max-w-xl px-4 py-6">
          {load.state === 'loading' ? (
            <div className="space-y-3" aria-busy="true" aria-label="Loading the routine">
              <div className="ea-gym-well h-[168px] rounded-[14px]" />
              <div className="ea-gym-panel h-[220px] rounded-[14px]" />
            </div>
          ) : (
            <div className="ea-gym-panel rounded-[14px] p-4 text-sm" role="status">
              <p className="font-semibold">{load.state === 'missing' ? 'This routine no longer exists.' : 'The routine did not load.'}</p>
              <div className="mt-3 flex gap-2">
                {load.state === 'error' && (
                  <button type="button" onClick={() => { setLoad({ state: 'loading' }); setReload(k => k + 1); }} className="ea-gym-cta min-h-[44px] rounded-full px-5 text-sm font-bold" data-routine-preview-retry="">
                    Try again
                  </button>
                )}
                <button type="button" onClick={() => router.replace(START_FALLBACK)} className="ea-gym-key min-h-[44px] rounded-full px-5 text-sm font-semibold">
                  Back to Start
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    );
  }

  const modeLabel = routine.weightsMode === 'weights' ? 'Weights' : 'Empty';
  const change = selected ? volumeChange(bars, selected.id) : null;
  const showUpdate = replaced !== null || (diff !== null && hasDiff(diff));

  return (
    <div className="ea-mech ea-gym min-h-screen pb-44" data-routine-preview="ready">
      {header(routine.name, `${modeLabel} · ${data.sessionCount} ${data.sessionCount === 1 ? 'session' : 'sessions'}`, true)}

      <main className="mx-auto grid max-w-xl gap-4 px-4 py-3 lg:max-w-5xl lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          {/* Progress: the selected session's volume, the change against the one before, six bars. */}
          <section className="ea-gym-well rounded-[14px] p-4" aria-label="Volume" data-routine-volume={selected?.id ?? 'none'}>
            {selected ? (
              <>
                <div className="flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="ea-mech-micro">Volume · {selected.day}</p>
                    <p className="ea-mech-readout text-[28px] leading-9" data-routine-volume-value="">{shownVolume(selected.volumeLbs, liftUnit ?? 'lb')}</p>
                  </div>
                  {change && (
                    <p className="ea-mech-readout shrink-0 pb-1 text-xs" style={{ color: change.kind === 'up' ? 'var(--mech-good-text)' : 'var(--mech-label)' }} data-routine-volume-change={change.kind}>
                      {volumeChangeText(change, liftUnit ?? 'lb')}
                    </p>
                  )}
                </div>
                <div className="mt-3 flex h-[92px] items-end gap-2" role="group" aria-label="The last sessions">
                  {bars.map(bar => {
                    const on = bar.id === selected.id;
                    return (
                      <button
                        key={bar.id}
                        type="button"
                        aria-pressed={on}
                        aria-label={`${bar.day}: ${shownVolume(bar.volumeLbs, liftUnit ?? 'lb')} ${unitWord(liftUnit ?? 'lb')}`}
                        onClick={() => setSelectedBar(bar.id)}
                        className="flex h-full min-w-[44px] flex-1 flex-col items-center justify-end gap-1"
                        data-routine-bar={bar.id}
                      >
                        <span className="ea-gym-vbar w-full rounded-t-md" data-on={on ? '' : undefined} style={{ height: `${Math.max(6, Math.round(bar.frac * 64))}px` }} />
                        <span className="ea-mech-micro ea-gym-corner whitespace-nowrap">{bar.day}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <p className="ea-mech-micro">Volume</p>
                <p className="mt-1 text-sm" style={{ color: 'var(--mech-label)' }} data-routine-volume-empty="">
                  No sessions yet. The workouts you start from this routine show here.
                </p>
              </>
            )}
          </section>

          {/* Update routine: only when the last session differs from what is saved, or just after an update (Undo). */}
          {showUpdate && (
            <section className="ea-gym-panel ea-gym-ring-gold rounded-[14px] p-3" aria-label="Update routine" data-routine-update={replaced ? 'done' : 'offer'}>
              <div className="flex items-center gap-3">
                <span className="ea-gym-lamp" data-tone={replaced ? 'good' : 'gold'} aria-hidden="true" />
                <p className="min-w-0 flex-1 text-sm font-semibold" role="status">{replaced ? 'Routine updated' : diff ? routineDiffText(diff) : ''}</p>
                {replaced ? (
                  <button type="button" onClick={undoUpdate} disabled={updating} className="ea-gym-key min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold" data-routine-undo="">
                    {updating ? 'Undoing…' : 'Undo'}
                  </button>
                ) : (
                  <button type="button" onClick={updateRoutine} disabled={updating} className="ea-gym-gold min-h-[44px] shrink-0 rounded-full px-4 text-sm font-bold" data-routine-update-go="">
                    {updating ? 'Updating…' : 'Update routine'}
                  </button>
                )}
              </div>
              {!replaced && (
                <p className="mt-2 text-xs" style={{ color: 'var(--mech-label)' }}>
                  {routine.weightsMode === 'weights' ? 'Copies your last session’s sets into the routine and adds the new exercises.' : 'Adds the new exercises. This routine keeps its weights blank.'}
                </p>
              )}
              {updateError && <p className="mt-2 text-xs" style={{ color: 'var(--mech-bad-text)' }} role="alert">{updateError}</p>}
            </section>
          )}
        </div>

        {/* The exercises: what each starts with, what it reached last time; a row opens in place. */}
        <section className="ea-gym-panel overflow-hidden rounded-[14px]" aria-label="Exercises" data-routine-rows={rows.length}>
          <div className="ea-mech-micro grid grid-cols-[minmax(0,1fr)_64px_64px_20px] items-center gap-2 px-4 pb-1 pt-3">
            <span>Exercise</span>
            <span className="text-right">Start</span>
            <span className="text-right">Last</span>
            <span />
          </div>
          {rows.map(row => {
            const open = openRow === row.ref;
            return (
              <div key={row.ref} className="ea-gym-line" data-routine-row={row.ref} data-routine-row-open={open ? '' : undefined}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenRow(open ? null : row.ref)}
                  className="grid min-h-[56px] w-full grid-cols-[minmax(0,1fr)_64px_64px_20px] items-center gap-2 px-4 py-2 text-left"
                >
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <ExerciseName name={row.name} className="font-semibold" />
                      {row.isNew && <span className="ea-gym-tag shrink-0" data-tone="gold">NEW</span>}
                    </span>
                    <span className="ea-mech-micro block">{row.scheme}</span>
                  </span>
                  <span className="ea-mech-readout truncate text-right text-sm" data-routine-row-start="">{row.start}</span>
                  <span className="ea-mech-readout truncate text-right text-sm" style={row.lastUp ? { color: 'var(--mech-good-text)' } : undefined} data-routine-row-last={row.lastUp ? 'up' : ''}>
                    {row.last === null ? '—' : `${row.lastUp ? '↑ ' : ''}${row.last}`}
                  </span>
                  {open ? <ChevronDown className="h-4 w-4" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" /> : <ChevronRight className="h-4 w-4" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />}
                </button>
                {open && (
                  <div className="ea-gym-well mx-3 mb-3 rounded-[12px] p-3" data-routine-row-details="">
                    <p className="ea-mech-micro">Last sets</p>
                    {row.lastSets.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {row.lastSets.map((chip, i) => (
                          <span key={i} className="ea-gym-key ea-mech-readout inline-flex h-7 items-center rounded-md px-2 text-xs">{chip}</span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs" style={{ color: 'var(--mech-label)' }}>Not done in the last session.</p>
                    )}
                    {/* Task D: why "Suggested" starts where it does. */}
                    {row.reason && data.suggestions && (
                      <p className="mt-2 text-xs font-semibold" style={{ color: 'var(--mech-gold-text)' }} data-routine-row-reason="">{row.reason}</p>
                    )}
                    {row.history.length > 0 && (
                      <>
                        <p className="ea-mech-micro mt-3">{row.historyLabel}</p>
                        <div className="mt-1 flex h-[58px] items-end gap-2">
                          {row.history.map(point => (
                            <div key={point.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-0.5" title={point.day}>
                              <span className="ea-gym-vbar w-full rounded-t-sm" style={{ height: `${Math.max(4, Math.round(point.frac * 34))}px` }} />
                              <span className="ea-mech-readout max-w-full truncate text-[10px] leading-3">{point.text}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </main>

      {/* Pinned: what the wells start with, and the slide. */}
      <div className="ea-gym-bar fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-xl">
          {/* Four keys (Suggested is one) do not fit beside the label on a phone: "Suggested" was cut at 375 px
              (Dec 11 2026). Below `sm` the label sits over the strip and each key is as wide as its word needs
              (fits from 320 px); from `sm` up, and with three keys or fewer, it is the one line it always was. */}
          <div className={`mb-2 flex gap-3 ${options.length > 3 ? 'flex-col items-stretch gap-1 sm:flex-row sm:items-center sm:gap-3' : 'items-center'}`}>
            <span className="ea-mech-micro shrink-0">Start with</span>
            <div className={`ea-gym-well flex h-11 min-w-0 gap-1 rounded-full p-1 ${options.length > 3 ? 'sm:flex-1' : 'flex-1'}`} role="group" aria-label="Start with">
              {options.map(option => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={chosen === option}
                  onClick={() => setStartWith(option)}
                  className={`ea-gym-seg min-w-0 rounded-full px-2 text-sm font-semibold ${options.length > 3 ? 'flex-auto sm:flex-1' : 'flex-1'}`}
                  data-routine-start-with={option}
                >
                  {START_WITH_LABELS[option]}
                </button>
              ))}
            </div>
          </div>
          <SlideToConfirm
            tone="gym"
            label="Slide to start"
            busyLabel="Starting"
            doneLabel="Starting"
            ariaLabel={`Slide to start ${routine.name}`}
            onConfirm={go}
            disabled={!hydrated}
            busy={starting}
            icon={<Play className="h-4 w-4" aria-hidden="true" />}
            keyProps={{ 'data-routine-start': '', 'data-routine-start-ready': hydrated ? 'yes' : 'no' }}
          />
        </div>
      </div>

      {editing && (
        <RoutineEditorModal
          routine={routine}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setReplaced(null);
            setReload(k => k + 1);
          }}
        />
      )}
    </div>
  );
}
