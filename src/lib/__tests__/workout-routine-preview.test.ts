import { describe, it, expect } from 'vitest';
import type { EntryExercise, EntrySet } from '../workouts/entries';
import type { RoutineExercise, WorkoutRoutine } from '../workouts/routines';
import {
  applyLastToRoutine,
  exerciseCountLabel,
  hasDiff,
  historyLabel,
  lastDoneLabel,
  lastFill,
  previewRows,
  routineDiff,
  routineDiffText,
  schemeOf,
  setChip,
  startWithOptions,
  topValue,
  valueKindOf,
  volumeBars,
  volumeChange,
  volumeChangeText,
  type RoutineSession,
} from '../workouts/routine-preview';

// Gym redesign Task B3 (Dec 9 2026): everything the routine preview shows is
// derived from one payload — the routine and its last six finished workouts.

const set = (n: number, reps: number | null, weight: number | null, extra: Partial<EntrySet> = {}): EntrySet => ({ setNumber: n, reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: '2026-12-05T10:00:00.000Z', media: [], restSeconds: null, ...extra });
const ex = (name: string, exerciseKey: string | null, sets: EntrySet[], category: EntryExercise['category'] = 'strength'): EntryExercise => ({ clientId: `c-${name}`, name, exerciseKey, category, notes: null, sets });
const planned = (reps: number | null, weight: number | null) => ({ reps, weight, weightUnit: weight === null ? null : ('lbs' as const), durationSeconds: null });
const rx = (name: string, exerciseKey: string | null, sets: ReturnType<typeof planned>[]): RoutineExercise => ({ name, exerciseKey, category: 'strength', notes: null, targetSets: sets.length, sets });
const routine = (weightsMode: 'weights' | 'empty', exercises: RoutineExercise[]): WorkoutRoutine => ({ id: 'r1', name: 'Push', weightsMode, exercises, isFavourite: false, createdAt: 'a', updatedAt: 'b' });
const session = (id: string, day: string, exercises: EntryExercise[]): RoutineSession => ({ id, startedAt: `2026-${day}T10:00:00.000Z`, exercises });

const saved = routine('weights', [rx('Bench Press', 'bench_press', [planned(5, 100), planned(5, 100), planned(5, 100)]), rx('Pull-Ups', 'pull_ups', [planned(8, null), planned(8, null)])]);
// Newest first, as the route returns them.
const sessions: RoutineSession[] = [
  session('s3', '12-05', [ex('Bench Press', 'bench_press', [set(1, 5, 105), set(2, 5, 105), set(3, 4, 105)]), ex('Pull-Ups', 'pull_ups', [set(1, 9, null), set(2, 8, null)]), ex('Sled Push', null, [set(1, 10, 90)], 'other')]),
  session('s2', '12-02', [ex('Bench Press', 'bench_press', [set(1, 5, 100), set(2, 5, 100)]), ex('Pull-Ups', 'pull_ups', [set(1, 8, null)])]),
  session('s1', '11-28', [ex('Bench Press', 'bench_press', [set(1, 5, 95)])]),
];

describe('the routine preview (Task B3)', () => {
  it('"Start with": Saved, Last, Empty for a routine saved with weights; Empty, Last for one saved empty — the first is the default', () => {
    expect(startWithOptions('weights')).toEqual(['saved', 'last', 'empty']);
    expect(startWithOptions('empty')).toEqual(['empty', 'last']);
  });

  it('the bars are oldest first, scaled to the tallest; the change is against the session before', () => {
    const bars = volumeBars(sessions);
    expect(bars.map(b => b.id)).toEqual(['s1', 's2', 's3']);
    expect(bars.map(b => b.volumeLbs)).toEqual([475, 1000, 2370]);
    expect(bars[2].frac).toBe(1);
    expect(bars[0].frac).toBeCloseTo(475 / 2370, 5);
    expect(bars[2].day).toBe('Dec 5');
    expect(volumeChangeText(volumeChange(bars, 's3'))).toBe('▲ 1,370 vs previous');
    expect(volumeChangeText(volumeChange(bars, 's1'))).toBe('First session');
    expect(volumeChange([{ ...bars[0] }, { ...bars[0], id: 'x' }], 'x')).toEqual({ kind: 'same' });
    expect(volumeChangeText({ kind: 'down', diff: 120 })).toBe('▼ 120 vs previous');
    expect(volumeChangeText({ kind: 'same' })).toBe('Same as previous');
    // Only six are drawn.
    expect(volumeBars(Array.from({ length: 9 }, (_, i) => session(`n${i}`, '12-01', [])))).toHaveLength(6);
    expect(volumeBars([])).toEqual([]);
  });

  it('an exercise reads in its own kind: top weight, top reps, best hold; cardio has no one number', () => {
    expect(valueKindOf('bench_press', [])).toBe('weight');
    expect(valueKindOf('pull_ups', [])).toBe('reps');
    expect(valueKindOf('plank', [])).toBe('hold');
    expect(valueKindOf('run', [])).toBe('none');
    expect(valueKindOf('elliptical', [])).toBe('none');
    expect(valueKindOf(null, [planned(8, null)])).toBe('reps');
    expect(valueKindOf(null, [planned(8, 40)])).toBe('weight');
    expect(topValue('weight', [planned(5, 100), { reps: 5, weight: 50, weightUnit: 'kg', durationSeconds: null }])).toEqual({ amount: 50 * 2.20462, text: '50 kg' });
    expect(topValue('reps', [planned(8, null), planned(11, null)]).text).toBe('11');
    expect(topValue('hold', [{ reps: null, weight: null, weightUnit: null, durationSeconds: 45 }]).text).toBe('0:45');
    expect(topValue('weight', []).text).toBe('—');
    expect(historyLabel('weight', 'lbs')).toBe('Top lbs');
    expect(historyLabel('weight', 'kg')).toBe('Top kg');
    expect(historyLabel('reps', 'lbs')).toBe('Top reps');
    expect(historyLabel('hold', 'lbs')).toBe('Best sec');
    expect(setChip(planned(5, 105))).toBe('5 × 105');
    expect(setChip(planned(12, null))).toBe('12');
    expect(setChip({ reps: null, weight: null, weightUnit: null, durationSeconds: 45 })).toBe('0:45');
    expect(setChip(planned(null, null))).toBeNull();
    expect(schemeOf(3, [planned(5, 100), planned(5, 105), planned(5, 110)])).toBe('3 × 5');
    expect(schemeOf(3, [planned(5, 100), planned(4, 100), planned(3, 100)])).toBe('3 sets');
    expect(schemeOf(1, [])).toBe('1 set');
  });

  it('the rows: Start follows "Start with", Last is the last session\'s top (green when it beat the saved value), and a new exercise is tagged at the end', () => {
    const rows = previewRows(saved, sessions, 'saved');
    expect(rows.map(r => [r.name, r.scheme, r.start, r.last, r.lastUp, r.isNew])).toEqual([
      ['Bench Press', '3 × 5', '100', '105', true, false],
      ['Pull-Ups', '2 × 8', '8', '9', true, false],
      ['Sled Push', '1 × 10', '—', '90', false, true],
    ]);
    expect(rows[0].lastSets).toEqual(['5 × 105', '5 × 105', '4 × 105']);
    expect(rows[0].history.map(h => h.text)).toEqual(['95', '100', '105']);
    expect(rows[0].historyLabel).toBe('Top lbs');
    expect(rows[1].historyLabel).toBe('Top reps');
    expect(previewRows(saved, sessions, 'last').map(r => r.start)).toEqual(['105', '9', '—']);
    expect(previewRows(saved, sessions, 'empty').map(r => r.start)).toEqual(['—', '—', '—']);
    // No session yet: Last is a dash, nothing is new, Start is what is saved.
    expect(previewRows(saved, [], 'saved').map(r => [r.start, r.last, r.isNew])).toEqual([['100', null, false], ['8', null, false]]);
    // "Last" with no session falls back to the saved sets.
    expect(previewRows(saved, [], 'last').map(r => r.start)).toEqual(['100', '8']);
  });

  it('the update bar says what differs, and shows only when something does', () => {
    const d = routineDiff(saved, sessions[0]);
    expect(d).toEqual({ weightsUp: 1, weightsDown: 0, setsChanged: 1, newExercises: 1 });
    expect(routineDiffText(d)).toBe('1 weight up · 1 exercise changed · 1 new exercise');
    expect(routineDiffText({ weightsUp: 2, weightsDown: 0, setsChanged: 0, newExercises: 1 })).toBe('2 weights up · 1 new exercise');
    expect(hasDiff(routineDiff(saved, undefined))).toBe(false);
    const same = session('same', '12-06', [ex('Bench Press', 'bench_press', [set(1, 5, 100), set(2, 5, 100), set(3, 5, 100)]), ex('Pull-Ups', 'pull_ups', [set(1, 8, null), set(2, 8, null)])]);
    expect(hasDiff(routineDiff(saved, same))).toBe(false);
    // A routine saved empty only ever gains exercises.
    const emptyRoutine = routine('empty', saved.exercises);
    expect(routineDiff(emptyRoutine, sessions[0])).toEqual({ weightsUp: 0, weightsDown: 0, setsChanged: 0, newExercises: 1 });
    const lighter = session('light', '12-07', [ex('Bench Press', 'bench_press', [set(1, 5, 90)])]);
    expect(routineDiffText(routineDiff(saved, lighter))).toBe('1 weight down');
  });

  it('"Update routine" copies the last session\'s sets and adds the new exercises; an empty routine gains exercises only, weights blank', () => {
    const next = applyLastToRoutine(saved, sessions[0]);
    expect(next.map(e => [e.name, e.targetSets])).toEqual([['Bench Press', 3], ['Pull-Ups', 2], ['Sled Push', 1]]);
    expect(next[0].sets).toEqual([planned(5, 105), planned(5, 105), planned(4, 105)]);
    expect(next[2]).toMatchObject({ exerciseKey: null, category: 'other', sets: [planned(10, 90)] });
    const emptyNext = applyLastToRoutine(routine('empty', saved.exercises), sessions[0]);
    expect(emptyNext[0].sets).toEqual(saved.exercises[0].sets);
    expect(emptyNext[2].sets).toEqual([planned(10, null)]);
    // An exercise the session skipped is kept as it was; no session changes nothing.
    expect(applyLastToRoutine(saved, sessions[2])[1]).toBe(saved.exercises[1]);
    expect(applyLastToRoutine(saved, undefined)).toBe(saved.exercises);
    // A group member keeps its rounds.
    const grouped = routine('weights', [{ ...saved.exercises[0], targetSets: 2, sets: [planned(5, 100), planned(5, 100)], groupId: 'g', groupKind: 'superset', groupRounds: 2 }]);
    expect(applyLastToRoutine(grouped, sessions[0])[0]).toMatchObject({ targetSets: 2, sets: [planned(5, 105), planned(5, 105)] });
    // After the update nothing differs.
    expect(hasDiff(routineDiff({ ...saved, exercises: next }, sessions[0]))).toBe(false);
  });

  it('"Start with: Last" fills the routine\'s exercises with what was done, keeps the count, and adds nothing', () => {
    const plan = lastFill(saved.exercises, sessions[1]);
    expect(plan.map(e => e.name)).toEqual(['Bench Press', 'Pull-Ups']);
    // Two sets were done of three planned: the third repeats the last one done.
    expect(plan[0].sets).toEqual([planned(5, 100), planned(5, 100), planned(5, 100)]);
    expect(plan[0].targetSets).toBe(3);
    expect(lastFill(saved.exercises, sessions[0])[0].sets).toEqual([planned(5, 105), planned(5, 105), planned(4, 105)]);
    expect(lastFill(saved.exercises, undefined)).toBe(saved.exercises);
    // A routine saved empty still starts on last time's weights: "Start with" fills one workout and saves nothing.
    expect(lastFill(routine('empty', [rx('Bench Press', 'bench_press', [planned(5, null)])]).exercises, sessions[0])[0].sets).toEqual([planned(5, 105)]);
  });

  it('the tile\'s lines', () => {
    expect(lastDoneLabel('2026-12-05T10:00:00.000Z')).toBe('Last Dec 5');
    expect(lastDoneLabel(null)).toBe('Not done yet');
    expect(lastDoneLabel('garbage')).toBe('Not done yet');
    expect(exerciseCountLabel(1)).toBe('1 exercise');
    expect(exerciseCountLabel(5)).toBe('5 exercises');
  });
});
