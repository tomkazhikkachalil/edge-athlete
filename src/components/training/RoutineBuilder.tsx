'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, GripVertical, Minus, Plus, Trash2, X } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import AddExerciseSheet from '@/components/workouts/AddExerciseSheet';
import ExerciseName from '@/components/workouts/ExerciseName';
import GoldSwitch from '@/components/workouts/ui/GoldSwitch';
import { useDirtyClose } from '@/hooks/useDirtyClose';
import { COPY } from '@/lib/copy';
import { invalidate } from '@/lib/net/query-cache';
import { EXERCISE_MAP, exerciseRefOf } from '@/lib/workout-config';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import {
  MAX_ROUTINE_EXERCISES,
  MAX_ROUTINE_NAME,
  entriesToRoutineExercises,
  type RoutineExercise,
  type WorkoutRoutine,
} from '@/lib/workouts/routines';
import {
  BUILDER_REPS,
  BUILDER_SETS,
  builderExercise,
  exerciseReps,
  hasWeights,
  moveRow,
  quickAdds,
  routineCounts,
  withReps,
  withSetCount,
  withoutWeights,
  type QuickAdd,
} from '@/lib/workouts/routine-list';
import TrainingCard from './TrainingCard';

/**
 * New routine and Edit routine (Training tab redesign, Task E, Dec 15 2026):
 * one screen inside the Routines tab, a centred column. A name; where it
 * starts from (blank, one of the athlete's past workouts, one of their
 * routines: the last two copy exercises and sets); the exercises, reordered
 * by dragging the handle (or with the arrow keys on it), each with steppers
 * for sets (1 to 10) and reps (1 to 50); the exercise picker and a quick-add
 * row of the athlete's most used exercises; "Remember my weights" when there
 * are weights to remember (the existing "with weights or empty" choice).
 * Edit is the same screen with Delete, which asks first.
 *
 * Every close goes through useDirtyClose: unsaved input is never dropped
 * without a question. The rules are routine-list.ts's.
 */

type Source = 'blank' | 'past' | 'routine';

interface Row {
  id: number;
  exercise: RoutineExercise;
}

/** A row's key on the screen: it only has to differ from every other row's, so one counter serves every builder. */
let lastRowId = 0;
const newRowId = () => ++lastRowId;

/** Counted in reps (a lift, a bodyweight move, anything the athlete typed in)? A hold, a run and a stretch are not. */
function countsReps(exerciseKey: string | null): boolean {
  const mode = exerciseKey ? EXERCISE_MAP[exerciseKey]?.inputMode : undefined;
  return mode === undefined || mode === 'reps_weight' || mode === 'reps_only';
}

interface RoutineBuilderProps {
  /** null = a new routine. */
  routine: WorkoutRoutine | null;
  /** A new routine opened with exercises already in it ("Build a routine for these"). */
  seed?: RoutineExercise[];
  profileId: string;
  onClose: () => void;
  onSaved: () => void;
}

export default function RoutineBuilder({ routine, seed, profileId, onClose, onSaved }: RoutineBuilderProps) {
  const toRows = (list: RoutineExercise[]): Row[] => list.map(exercise => ({ id: newRowId(), exercise }));
  const [name, setName] = useState(routine?.name ?? '');
  const [rows, setRows] = useState<Row[]>(() => toRows(routine?.exercises ?? seed ?? []));
  const [source, setSource] = useState<Source>('blank');
  const [remember, setRemember] = useState(routine ? routine.weightsMode === 'weights' : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // What the screen opened with: the measure of "is there anything unsaved".
  const opened = useRef(JSON.stringify({ name: routine?.name ?? '', exercises: routine?.exercises ?? seed ?? [] }));
  const exercises = useMemo(() => rows.map(r => r.exercise), [rows]);
  const isDirty = () => JSON.stringify({ name, exercises }) !== opened.current;
  const { requestClose, confirmOpen, confirmDiscard, cancelDiscard } = useDirtyClose(isDirty, onClose);

  // ── Start from: the athlete's own past workouts and routines ──
  const [past, setPast] = useState<ServerWorkoutSession[] | null>(null);
  const [mine, setMine] = useState<WorkoutRoutine[] | null>(null);
  const [sourceFailed, setSourceFailed] = useState(false);
  useEffect(() => {
    if (source === 'blank' || (source === 'past' && past) || (source === 'routine' && mine)) return;
    let cancelled = false;
    (async () => {
      try {
        const url = source === 'past' ? `/api/workouts?profileId=${profileId}&limit=20` : '/api/workout-routines';
        const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        if (cancelled) return;
        if (source === 'past') setPast(((body.sessions ?? []) as ServerWorkoutSession[]).filter(s => s.status === 'completed' && (s.exercises ?? []).length > 0));
        else setMine(((body.routines ?? []) as WorkoutRoutine[]).filter(r => r.id !== routine?.id));
        setSourceFailed(false);
      } catch {
        if (!cancelled) setSourceFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [source, past, mine, profileId, routine?.id]);

  /** A past workout or a routine copied in: its exercises and sets replace what the builder holds. */
  const copyIn = (list: RoutineExercise[], suggestedName: string) => {
    setRows(toRows(list.slice(0, MAX_ROUTINE_EXERCISES)));
    if (!name.trim()) setName(suggestedName.slice(0, MAX_ROUTINE_NAME));
    setRemember(true);
    setError('');
  };

  // ── The quick-add row: the most used exercises that are not in the routine yet ──
  const [mostUsed, setMostUsed] = useState<QuickAdd[]>([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/profile/${profileId}/training/bests`, { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { exercises?: Array<{ ref: string; name: string; sessions: number }> };
        if (cancelled) return;
        const list = [...(body.exercises ?? [])].sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
        setMostUsed(list.map(e => {
          const known = EXERCISE_MAP[e.ref];
          return { ref: e.ref, name: e.name, exerciseKey: known ? e.ref : null, category: known ? known.category : 'strength' };
        }));
      } catch {
        // The row is a shortcut: without it the picker still adds anything.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileId]);
  const quick = useMemo(() => quickAdds(mostUsed, exercises.map(e => ({ ref: exerciseRefOf(e.exerciseKey, e.name) }))), [mostUsed, exercises]);

  const full = rows.length >= MAX_ROUTINE_EXERCISES;
  const add = (picked: Pick<RoutineExercise, 'name' | 'exerciseKey' | 'category' | 'notes'>) => {
    setRows(prev => (prev.length >= MAX_ROUTINE_EXERCISES ? prev : [...prev, { id: newRowId(), exercise: builderExercise(picked, countsReps(picked.exerciseKey)) }]));
    setError('');
  };
  const change = (id: number, next: (e: RoutineExercise) => RoutineExercise) => setRows(prev => prev.map(r => (r.id === id ? { ...r, exercise: next(r.exercise) } : r)));

  // ── Reorder: drag the handle (pointer), or the arrow keys on it ──
  const startDrag = (index: number, event: React.PointerEvent) => {
    event.preventDefault();
    let at = index;
    setDragging(index);
    const move = (e: PointerEvent) => {
      const items = Array.from(listRef.current?.children ?? []) as HTMLElement[];
      const over = items.findIndex(li => {
        const box = li.getBoundingClientRect();
        return e.clientY >= box.top && e.clientY <= box.bottom;
      });
      if (over === -1 || over === at) return;
      const from = at;
      at = over;
      setRows(prev => moveRow(prev, from, over));
      setDragging(over);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setDragging(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const keyMove = (index: number, event: React.KeyboardEvent) => {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : null;
    if (to === null) return;
    event.preventDefault();
    setRows(prev => moveRow(prev, index, to));
    // The handle that moved keeps the focus, so the key can be pressed again.
    requestAnimationFrame(() => (listRef.current?.children[Math.min(Math.max(to, 0), rows.length - 1)]?.querySelector('[data-routine-drag]') as HTMLElement | null)?.focus());
  };

  const weightsHere = hasWeights(exercises);
  const save = async () => {
    if (name.trim().length === 0) return setError('Give your routine a name');
    if (rows.length === 0) return setError('Add at least one exercise');
    setSaving(true);
    setError('');
    try {
      const keep = weightsHere && remember;
      const res = await fetch(routine ? `/api/workout-routines/${routine.id}` : '/api/workout-routines', {
        method: routine ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: name.trim(), weightsMode: keep ? 'weights' : 'empty', exercises: keep ? exercises : withoutWeights(exercises) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setError(body.error || 'The routine could not be saved. Try again.');
      invalidate('/api/workout-routines');
      onSaved();
    } catch {
      setError('The routine could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!routine) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/workout-routines/${routine.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error(String(res.status));
      invalidate('/api/workout-routines');
      onSaved();
    } catch {
      setError('The routine could not be deleted. Try again.');
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const key = 'ea-gym-key inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-sm font-semibold';
  const step = 'ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40';

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3" data-routine-builder={routine ? routine.id : 'new'}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={requestClose} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Back to routines" data-routine-builder-back="">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <h3 className="min-w-0 flex-1 truncate text-lg font-bold" style={{ color: 'var(--mech-text)' }} data-routine-builder-title="">
          {routine ? 'Edit routine' : 'New routine'}
        </h3>
      </div>

      <TrainingCard>
        <label className="block">
          <span className="ea-mech-micro block">Name</span>
          <span className="ea-gym-well mt-2 flex h-[52px] items-center rounded-[14px] px-4">
            <input
              type="text"
              value={name}
              maxLength={MAX_ROUTINE_NAME}
              onChange={e => { setName(e.target.value); setError(''); }}
              placeholder="Push day"
              className="ea-mech-slot-input w-full text-base"
              data-routine-name=""
            />
          </span>
        </label>
      </TrainingCard>

      {!routine && (
        <TrainingCard heading="Start from" data-routine-source={source}>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="Start from">
            {([['blank', 'Blank'], ['past', 'Past workout'], ['routine', 'My routine']] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setSource(id)} aria-pressed={source === id} className="ea-gym-key min-h-[44px] rounded-full px-2 text-sm font-semibold" data-routine-source-key={id}>
                {label}
              </button>
            ))}
          </div>
          {source !== 'blank' && (
            <div className="mt-3" data-routine-source-list={source}>
              {sourceFailed ? (
                <p className="text-sm" style={{ color: 'var(--mech-danger-text)' }} role="alert">
                  {source === 'past' ? 'Your workouts' : 'Your routines'} could not be loaded.
                </p>
              ) : (source === 'past' ? past : mine) === null ? (
                <p className="text-sm" style={{ color: 'var(--mech-label)' }} role="status">Loading…</p>
              ) : (source === 'past' ? past! : mine!).length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--mech-label)' }}>
                  {source === 'past' ? 'No finished workout yet' : 'No other routine yet'}
                </p>
              ) : source === 'past' ? (
                <ul>
                  {past!.map(s => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => copyIn(entriesToRoutineExercises(serverToEntries(s), 'weights'), s.title || 'Workout')}
                        className="ea-gym-line ea-interactive flex min-h-[48px] w-full items-center justify-between gap-3 py-2 text-left"
                        data-routine-copy-workout={s.id}
                      >
                        <span className="min-w-0 truncate text-sm font-semibold">{s.title || 'Workout'}</span>
                        <span className="shrink-0 text-xs" style={{ color: 'var(--mech-label)' }}>
                          {new Date(s.started_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul>
                  {mine!.map(r => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => copyIn(r.exercises, '')}
                        className="ea-gym-line ea-interactive flex min-h-[48px] w-full items-center justify-between gap-3 py-2 text-left"
                        data-routine-copy-routine={r.id}
                      >
                        <span className="min-w-0 truncate text-sm font-semibold">{r.name}</span>
                        <span className="shrink-0 text-xs" style={{ color: 'var(--mech-label)' }}>{routineCounts(r.exercises)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </TrainingCard>
      )}

      <TrainingCard heading="Exercises" trailing={<span className="text-xs" style={{ color: 'var(--mech-label)' }} data-routine-counts="">{rows.length > 0 ? routineCounts(exercises) : ''}</span>}>
        {rows.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--mech-label)' }} data-routine-empty="">No exercises yet</p>
        ) : (
          <ul ref={listRef} className="space-y-2" data-routine-exercises="">
            {rows.map((row, index) => {
              const e = row.exercise;
              const reps = exerciseReps(e);
              const counted = reps !== null || countsReps(e.exerciseKey);
              return (
                <li key={row.id} className="ea-gym-well rounded-xl p-2" data-routine-exercise={exerciseRefOf(e.exerciseKey, e.name)} data-dragging={dragging === index ? '' : undefined} style={dragging === index ? { outline: '2px solid var(--mech-gold)' } : undefined}>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onPointerDown={event => startDrag(index, event)}
                      onKeyDown={event => keyMove(index, event)}
                      className="inline-flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full"
                      style={{ color: 'var(--mech-label)' }}
                      aria-label={`Reorder ${e.name}: drag, or use the up and down arrow keys`}
                      data-routine-drag=""
                    >
                      <GripVertical className="h-5 w-5" aria-hidden="true" />
                    </button>
                    <ExerciseName name={e.name} className="min-w-0 flex-1 text-sm font-semibold" />
                    <button type="button" onClick={() => setRows(prev => prev.filter(r => r.id !== row.id))} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" style={{ color: 'var(--mech-label)' }} aria-label={`Remove ${e.name}`} data-routine-remove="">
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 pl-1">
                    <div className="flex items-center gap-2" role="group" aria-label={`${e.name}: sets`} data-routine-sets={e.targetSets}>
                      <button type="button" onClick={() => change(row.id, x => withSetCount(x, x.targetSets - 1))} disabled={e.targetSets <= BUILDER_SETS.min} className={step} aria-label={`Fewer sets for ${e.name}`}>
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="w-14 text-center text-sm">
                        <span className="ea-mech-readout text-base">{e.targetSets}</span> {e.targetSets === 1 ? 'set' : 'sets'}
                      </span>
                      <button type="button" onClick={() => change(row.id, x => withSetCount(x, x.targetSets + 1))} disabled={e.targetSets >= BUILDER_SETS.max} className={step} aria-label={`More sets for ${e.name}`}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {counted && (
                      <div className="flex items-center gap-2" role="group" aria-label={`${e.name}: reps`} data-routine-reps={reps ?? ''}>
                        <button type="button" onClick={() => change(row.id, x => withReps(x, (exerciseReps(x) ?? BUILDER_REPS.min + 1) - 1))} disabled={reps !== null && reps <= BUILDER_REPS.min} className={step} aria-label={`Fewer reps for ${e.name}`}>
                          <Minus className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <span className="w-14 text-center text-sm">
                          <span className="ea-mech-readout text-base">{reps ?? '—'}</span> {reps === 1 ? 'rep' : 'reps'}
                        </span>
                        <button type="button" onClick={() => change(row.id, x => withReps(x, (exerciseReps(x) ?? 7) + 1))} disabled={reps !== null && reps >= BUILDER_REPS.max} className={step} aria-label={`More reps for ${e.name}`}>
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {quick.length > 0 && !full && (
          <div className="mt-3" data-routine-quick-add="">
            <span className="ea-mech-micro block">Quick add</span>
            <ul className="-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1">
              {quick.map(q => (
                <li key={q.ref} className="shrink-0">
                  <button type="button" onClick={() => add({ name: q.name, exerciseKey: q.exerciseKey, category: q.category, notes: null })} className={`${key} gap-1`} data-routine-quick={q.ref}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {q.name}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <button type="button" onClick={() => setShowAdd(true)} disabled={full} className={`${key} mt-3 w-full gap-1.5 disabled:opacity-40`} data-routine-add-exercise="">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add an exercise
        </button>
      </TrainingCard>

      {weightsHere && (
        <TrainingCard data-routine-remember={remember ? 'on' : 'off'}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>Remember my weights</p>
              <p className="text-xs" style={{ color: 'var(--mech-label)' }}>{remember ? 'Each set keeps its weight' : 'Sets and reps only'}</p>
            </div>
            <GoldSwitch checked={remember} onChange={setRemember} label="Remember my weights" hooks={{ 'data-routine-remember-switch': '' }} />
          </div>
        </TrainingCard>
      )}

      {error && <p className="px-1 text-sm" style={{ color: 'var(--mech-danger-text)' }} role="alert" data-routine-error="">{error}</p>}

      <button type="button" onClick={save} disabled={saving} className="ea-gym-gold flex min-h-[52px] w-full items-center justify-center rounded-[14px] text-base font-bold disabled:opacity-60" data-routine-save="">
        {saving ? 'Saving…' : 'Save routine'}
      </button>
      {routine && (
        <button type="button" onClick={() => setConfirmDelete(true)} className={`${key} w-full gap-1.5`} style={{ color: 'var(--mech-danger-text)' }} data-routine-delete="">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete routine
        </button>
      )}

      <AddExerciseSheet isOpen={showAdd} onClose={() => setShowAdd(false)} onAdd={picked => add({ name: picked.name, exerciseKey: picked.exerciseKey, category: picked.category, notes: picked.notes })} />

      <ConfirmModal
        isOpen={confirmOpen}
        title={COPY.FORMS.DISCARD_TITLE}
        message={COPY.FORMS.DISCARD_CONFIRM}
        confirmText={COPY.FORMS.DISCARD_ACTION}
        cancelText="Keep editing"
        onConfirm={confirmDiscard}
        onCancel={cancelDiscard}
        overlayZClass="z-[60]"
      />
      <ConfirmModal
        isOpen={confirmDelete}
        title="Delete routine?"
        message={`“${routine?.name ?? ''}” will be permanently deleted. Workouts you started from it stay as they are.`}
        confirmText={deleting ? 'Deleting…' : 'Delete'}
        cancelText="Cancel"
        confirmButtonClass="bg-red-600 hover:bg-red-700 text-white"
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
        overlayZClass="z-[60]"
      />
    </div>
  );
}
