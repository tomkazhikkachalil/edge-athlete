import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  BUILDER_REPS,
  BUILDER_SETS,
  ROUTINE_PAGE,
  ROUTINE_SORTS,
  builderExercise,
  exerciseReps,
  exercisesForMuscles,
  hasWeights,
  isRoutineSort,
  moveRow,
  pageRoutines,
  quickAdds,
  routineColourIndex,
  routineCounts,
  routineLines,
  searchRoutines,
  sortRoutines,
  withReps,
  withSetCount,
  withoutWeights,
} from '@/lib/workouts/routine-list';
import { EXERCISE_CATALOG } from '@/lib/workout-config';
import { MUSCLE_TAGS } from '@/lib/workouts/muscles';
import { MAX_ROUTINES, ROUTINE_SELECT, serverToRoutine, validateRoutinePayload, type RoutineExercise } from '@/lib/workouts/routines';

// Training → Routines (Training tab redesign, Task E, Dec 15 2026): the list's rules and the builder's.

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const listed = (id: string, name: string, extra: Partial<{ isFavourite: boolean; createdAt: string; lastDoneAt: string | null }> = {}) => ({
  id,
  name,
  isFavourite: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastDoneAt: null as string | null,
  ...extra,
});
const set = (reps: number | null, weight: number | null = null, weightUnit: 'lbs' | 'kg' | null = weight === null ? null : 'lbs', durationSeconds: number | null = null) => ({ reps, weight, weightUnit, durationSeconds });
const lift = (name: string, targetSets: number, sets?: ReturnType<typeof set>[], extra: Partial<RoutineExercise> = {}): RoutineExercise => ({
  name,
  exerciseKey: null,
  category: 'strength',
  notes: null,
  targetSets,
  ...(sets ? { sets } : {}),
  ...extra,
});

describe('the list: search, sort, favourites first, twenty at a time', () => {
  const a = listed('a', 'Push day', { createdAt: '2026-03-01T00:00:00.000Z', lastDoneAt: '2026-04-01T00:00:00.000Z' });
  const b = listed('b', 'pull Day', { createdAt: '2026-02-01T00:00:00.000Z', lastDoneAt: '2026-05-01T00:00:00.000Z' });
  const c = listed('c', 'Legs', { createdAt: '2026-01-01T00:00:00.000Z', isFavourite: true });
  const d = listed('d', 'Arms', { createdAt: '2026-04-01T00:00:00.000Z' });
  const all = [a, b, c, d];

  it('search is by name, case and outer spaces ignored; nothing typed is everything', () => {
    expect(searchRoutines(all, '  DAY ').map(r => r.id)).toEqual(['a', 'b']);
    expect(searchRoutines(all, '')).toBe(all);
    expect(searchRoutines(all, null)).toBe(all);
    expect(searchRoutines(all, 'zzz')).toEqual([]);
  });

  it('All: favourites first, then the newest made first', () => {
    expect(sortRoutines(all, 'all').map(r => r.id)).toEqual(['c', 'd', 'a', 'b']);
  });

  it('Favourites: the favourites only', () => {
    expect(sortRoutines(all, 'favourites').map(r => r.id)).toEqual(['c']);
  });

  it('Recent: favourites first, then the last done first; never done comes after', () => {
    expect(sortRoutines(all, 'recent').map(r => r.id)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('A to Z: favourites first, then by name whatever the case', () => {
    expect(sortRoutines(all, 'az').map(r => r.id)).toEqual(['c', 'd', 'b', 'a']);
  });

  it('a sort never changes the list it was given', () => {
    const before = all.map(r => r.id);
    sortRoutines(all, 'az');
    expect(all.map(r => r.id)).toEqual(before);
  });

  it('the four keys, in the spec\'s order and words', () => {
    expect(ROUTINE_SORTS.map(s => s.label)).toEqual(['All', 'Favourites', 'Recent', 'A to Z']);
    expect(isRoutineSort('az')).toBe(true);
    expect(isRoutineSort('newest')).toBe(false);
  });

  it('fifty routines are read in pages of twenty, each once', () => {
    const fifty = Array.from({ length: 50 }, (_, i) => i);
    expect(ROUTINE_PAGE).toBe(20);
    const one = pageRoutines(fifty, 0);
    const two = pageRoutines(fifty, one.next!);
    const three = pageRoutines(fifty, two.next!);
    expect([one.items.length, two.items.length, three.items.length]).toEqual([20, 20, 10]);
    expect([one.next, two.next, three.next]).toEqual([20, 40, null]);
    expect([...one.items, ...two.items, ...three.items]).toEqual(fifty);
    expect(pageRoutines(fifty, 999)).toEqual({ items: [], next: null });
  });

  it('the cap is 200 (it was 30)', () => {
    expect(MAX_ROUTINES).toBe(200);
  });
});

describe('a row and its preview', () => {
  it('the colour tile is one of six and always the same for a routine', () => {
    const id = '3f0c8a52-5b7e-4f0e-9a51-2c1d7e9b4a10';
    expect(routineColourIndex(id)).toBe(routineColourIndex(id));
    for (const one of [id, 'a', 'b', 'another-id', '']) {
      expect(routineColourIndex(one)).toBeGreaterThanOrEqual(1);
      expect(routineColourIndex(one)).toBeLessThanOrEqual(6);
    }
  });

  it('counts: exercises and sets, singular and plural', () => {
    expect(routineCounts([lift('A', 3), lift('B', 4)])).toBe('2 exercises · 7 sets');
    expect(routineCounts([lift('A', 1)])).toBe('1 exercise · 1 set');
  });

  it('one line an exercise: sets × reps and the heaviest saved weight in its own unit', () => {
    const lines = routineLines([
      lift('Bench Press', 3, [set(8, 185), set(8, 195), set(8, 190)]),
      lift('Squat', 2, [set(5, 100, 'kg'), set(5, 100, 'kg')]),
    ]);
    expect(lines[0]).toEqual({ name: 'Bench Press', scheme: '3 × 8', weight: '195 lbs', hasWeight: true });
    expect(lines[1]).toEqual({ name: 'Squat', scheme: '2 × 5', weight: '100 kg', hasWeight: true });
  });

  it('a routine saved without weights, and one with no planned sets, say "no weight"', () => {
    const lines = routineLines([lift('Bench Press', 3, [set(8), set(8), set(8)]), lift('Old one', 4)]);
    expect(lines[0]).toMatchObject({ scheme: '3 × 8', weight: 'no weight', hasWeight: false });
    expect(lines[1]).toMatchObject({ scheme: '4 sets', weight: 'no weight', hasWeight: false });
  });

  it('reps that differ read as a set count; an equal hold reads as its time', () => {
    expect(routineLines([lift('Rows', 3, [set(10, 100), set(8, 110), set(6, 120)])])[0].scheme).toBe('3 sets');
    expect(routineLines([lift('Plank', 3, [set(null, null, null, 45), set(null, null, null, 45), set(null, null, null, 45)])])[0].scheme).toBe('3 × 0:45');
  });
});

describe('the builder', () => {
  it('sets step from 1 to 10; a new set copies the last planned one', () => {
    expect(BUILDER_SETS).toEqual({ min: 1, max: 10 });
    const e = lift('Bench', 2, [set(8, 185), set(6, 195)]);
    const more = withSetCount(e, 3);
    expect(more.targetSets).toBe(3);
    expect(more.sets).toEqual([set(8, 185), set(6, 195), set(6, 195)]);
    expect(withSetCount(e, 1).sets).toEqual([set(8, 185)]);
    expect(withSetCount(e, 99).targetSets).toBe(10);
    expect(withSetCount(e, 0).targetSets).toBe(1);
    // No planned sets stays that way (the shape before planned sets existed).
    expect(withSetCount(lift('Old', 3), 4)).toEqual(lift('Old', 4));
  });

  it('a grouped exercise\'s set count is its rounds', () => {
    const e = lift('A', 3, undefined, { groupId: 'g', groupKind: 'superset', groupRounds: 3 });
    expect(withSetCount(e, 4)).toMatchObject({ targetSets: 4, groupRounds: 4 });
  });

  it('reps step from 1 to 50 and every planned set takes the number; the weights stay', () => {
    expect(BUILDER_REPS).toEqual({ min: 1, max: 50 });
    const e = lift('Bench', 2, [set(8, 185), set(6, 195)]);
    expect(withReps(e, 10).sets).toEqual([set(10, 185), set(10, 195)]);
    expect(withReps(e, 99).sets![0].reps).toBe(50);
    expect(withReps(e, 0).sets![0].reps).toBe(1);
    // An exercise with no planned sets gets them, at its set count.
    expect(withReps(lift('Old', 3), 12).sets).toEqual([set(12), set(12), set(12)]);
    expect(exerciseReps(withReps(e, 10))).toBe(10);
    expect(exerciseReps(lift('Old', 3))).toBeNull();
  });

  it('a picked exercise starts at 3 sets of 8 with no weight; one not counted in reps has no reps', () => {
    const picked = { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength' as const, notes: null };
    expect(builderExercise(picked, true)).toEqual({ ...picked, targetSets: 3, sets: [set(8), set(8), set(8)] });
    expect(builderExercise({ ...picked, name: 'Plank', exerciseKey: 'plank' }, false)).toEqual({ ...picked, name: 'Plank', exerciseKey: 'plank', targetSets: 3 });
  });

  it('what the builder makes passes the route\'s own check', () => {
    const made = [withReps(withSetCount(builderExercise({ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null }, true), 10), 50)];
    const checked = validateRoutinePayload({ name: 'Push', weightsMode: 'empty', exercises: made });
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(checked.exercises[0]).toMatchObject({ targetSets: 10, sets: Array.from({ length: 10 }, () => set(50)) });
  });

  it('a row moves to where it is dropped; out of range changes nothing', () => {
    const rows = ['a', 'b', 'c', 'd'];
    expect(moveRow(rows, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveRow(rows, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveRow(rows, 1, 1)).toBe(rows);
    expect(moveRow(rows, -1, 2)).toBe(rows);
    expect(moveRow(rows, 0, 4)).toBe(rows);
    expect(rows).toEqual(['a', 'b', 'c', 'd']);
  });

  it('"Remember my weights" off drops every weight and hold time and keeps the reps', () => {
    const list = [lift('Bench', 2, [set(8, 185), set(6, 195)]), lift('Plank', 1, [set(null, null, null, 45)]), lift('Old', 3)];
    expect(hasWeights(list)).toBe(true);
    const bare = withoutWeights(list);
    expect(bare[0].sets).toEqual([set(8), set(6)]);
    expect(bare[1].sets).toEqual([set(null)]);
    expect(bare[2]).toEqual(lift('Old', 3));
    expect(hasWeights(bare)).toBe(false);
    expect(hasWeights([lift('Reps only', 2, [set(8), set(8)])])).toBe(false);
  });

  it('quick add: the most used exercises not in the routine yet, most used first, six at most, each once', () => {
    const used = ['bench_press', 'squat', 'squat', 'deadlift', 'a', 'b', 'c', 'd', 'e'].map(ref => ({ ref, name: ref, exerciseKey: null, category: 'strength' as const }));
    expect(quickAdds(used, [{ ref: 'bench_press' }]).map(q => q.ref)).toEqual(['squat', 'deadlift', 'a', 'b', 'c', 'd']);
    expect(quickAdds(used, [])).toHaveLength(6);
    expect(quickAdds([], [])).toEqual([]);
  });

  it('"Build a routine for these": one catalog exercise a muscle, the most specific first, never the same one twice', () => {
    const catalog = [
      { key: 'bench_press', label: 'Bench Press', category: 'strength' as const },
      { key: 'incline', label: 'Incline Press', category: 'strength' as const },
      { key: 'curl', label: 'Curl', category: 'strength' as const },
      { key: 'untagged', label: 'Untagged', category: 'strength' as const },
    ];
    const tags = {
      bench_press: { primary: ['upper_chest', 'lower_chest'], secondary: ['triceps'] },
      incline: { primary: ['upper_chest'], secondary: ['front_delts'] },
      curl: { primary: ['biceps'], secondary: ['forearms'] },
    };
    // Upper chest: the incline (one main muscle) before the bench (two). Forearms: only assisted, by the curl. Calves: nothing.
    expect(exercisesForMuscles(['upper_chest', 'lower_chest', 'forearms', 'calves'], catalog, tags).map(e => e.exerciseKey)).toEqual(['incline', 'bench_press', 'curl']);
    // The incline is taken by the upper chest; nothing else trains the front delts.
    expect(exercisesForMuscles(['upper_chest', 'front_delts'], catalog, tags).map(e => e.exerciseKey)).toEqual(['incline']);
    // The real catalog: a curl for the biceps, a lateral raise for the side delts.
    expect(exercisesForMuscles(['side_delts', 'biceps'], EXERCISE_CATALOG, MUSCLE_TAGS).map(e => e.exerciseKey)).toEqual(['lateral_raise', 'bicep_curl']);
    expect(exercisesForMuscles([], catalog, tags)).toEqual([]);
  });
});

describe('the favourite is stored (migration 342) and read with every routine', () => {
  it('the row carries it; a row read before 342 is not a favourite', () => {
    expect(ROUTINE_SELECT).toMatch(/is_favourite/);
    expect(serverToRoutine({ id: 'r', name: 'Push', is_favourite: true, created_at: 'a', updated_at: 'b' }).isFavourite).toBe(true);
    expect(serverToRoutine({ id: 'r', name: 'Push', created_at: 'a', updated_at: 'b' }).isFavourite).toBe(false);
  });

  it('the migration adds one column, false by default, and records itself', () => {
    const sql = read('database/migrations/342_routine_favourite.sql');
    expect(sql).toMatch(/ALTER TABLE public\.workout_routines ADD COLUMN IF NOT EXISTS is_favourite boolean NOT NULL DEFAULT false;/);
    expect(sql).toMatch(/INSERT INTO public\.schema_migrations \(number, name\) VALUES \(342, '342_routine_favourite\.sql'\)/);
  });

  it('one writer: the routine\'s own PATCH, which takes true or false and nothing else', () => {
    const route = read('src/app/api/workout-routines/[id]/route.ts');
    expect(route).toMatch(/typeof body\.isFavourite !== 'boolean'/);
    expect(route).toMatch(/\.update\(\{ is_favourite: body\.isFavourite \}\)\.eq\('id', id\)/);
    // The owner check comes before any write.
    expect(route.indexOf("routine.profile_id !== user.id")).toBeLessThan(route.indexOf('is_favourite: body.isFavourite'));
  });

  it('the list route pages with these rules and is never stored by a browser', () => {
    const route = read('src/app/api/workout-routines/route.ts');
    expect(route).toMatch(/sortRoutines\(searchRoutines\(routines, query\.get\('q'\)\), sort\)/);
    expect(route).toMatch(/pageRoutines\(listed, offset, limit\)/);
    expect(route).toMatch(/'Cache-Control': 'private, no-store'/);
    // It reads the caller's own rows only: no profile id is taken from the address.
    expect(route).not.toMatch(/get\('profileId'\)/);
    expect(route).toMatch(/\.eq\('profile_id', user\.id\)/);
  });
});

describe('the Routines tab is the athlete\'s alone (source pins)', () => {
  const tab = read('src/components/TrainingTab.tsx');
  const view = read('src/components/training/RoutinesView.tsx');
  const builder = read('src/components/training/RoutineBuilder.tsx');

  it('it is drawn only for the view the owner may have', () => {
    expect(tab).toMatch(/const view: TrainingView = asked\.view === 'routines' && !ownsTab \? 'overview' : asked\.view;/);
    expect(tab).toMatch(/\{view === 'routines' && \(\s+<RoutinesView /);
  });

  it('the favourite switch is the sport picker\'s own control', () => {
    expect(view).toMatch(/import PinSwitch from '@\/components\/mech\/PinSwitch';/);
    expect(view).toMatch(/<PinSwitch[\s\S]{0,400}data-routine-favourite-switch=""/);
  });

  it('Start opens the routine\'s start screen; Edit opens the builder as a step in the address', () => {
    expect(view).toMatch(/href=\{`\/app\/workout\/routine\/\$\{routine\.id\}`\}/);
    expect(view).toMatch(/window\.history\.pushState\(null, '', address\(routine \? routine\.id : 'new'\)\)/);
  });

  it('the builder never closes over unsaved input without asking, and Delete asks first', () => {
    expect(builder).toMatch(/useDirtyClose\(isDirty, onClose\)/);
    expect(builder).toMatch(/title="Delete routine\?"/);
    expect(builder).toMatch(/Workouts you started from it stay as they are\./);
  });

  it('the builder\'s words are the spec\'s', () => {
    for (const words of ['New routine', 'Edit routine', 'Blank', 'Past workout', 'My routine', 'Remember my weights', 'Save routine', 'Add an exercise', 'Quick add']) {
      expect(builder, words).toContain(words);
    }
  });
});
