import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EXERCISE_CATALOG } from '../workout-config';
import { emptyEntrySet, type EntryExercise, type EntrySet } from '../workouts/entries';
import { MUSCLE_GROUPS } from '../workouts/set-fields';
import { MUSCLE_LABELS, MUSCLE_TAGS, matchExercise, matchMuscles, muscleCountsOf, muscleLevel, muscleLevels, muscleSets, muscleSetsLabel, musclesOf } from '../workouts/muscles';
import { buildWorkoutStatsData, computeSummary } from '../workouts/summary';

// The gym redesign, Task E (Dec 9 2026): muscle tags, hard sets per muscle, the map.

const set = (n: number, reps: number | null, weight: number | null, extra: Partial<EntrySet> = {}): EntrySet => ({ ...emptyEntrySet(n), reps, weight, weightUnit: weight === null ? null : 'lbs', ...extra });
const ex = (name: string, key: string | null, sets: EntrySet[], extra: Partial<EntryExercise> = {}): EntryExercise => ({ clientId: `c-${name}`, name, exerciseKey: key, category: 'strength', notes: null, sets, ...extra });
const root = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

describe('the tags (E1)', () => {
  it('every strength exercise in the catalog is tagged with known groups, a muscle is never both; cardio and mobility are not tagged (the plank is)', () => {
    for (const e of EXERCISE_CATALOG) {
      const tags = MUSCLE_TAGS[e.key];
      if (e.category === 'strength' || e.key === 'plank') {
        expect(tags, e.key).toBeDefined();
        expect(tags.primary.length, e.key).toBeGreaterThan(0);
        for (const m of [...tags.primary, ...tags.secondary]) expect(MUSCLE_GROUPS, `${e.key}: ${m}`).toContain(m);
        expect(tags.primary.filter(m => tags.secondary.includes(m)), e.key).toEqual([]);
      } else {
        expect(tags, e.key).toBeUndefined();
      }
    }
    // No tag for an exercise that is not in the catalog.
    expect(Object.keys(MUSCLE_TAGS).every(k => EXERCISE_CATALOG.some(e => e.key === k))).toBe(true);
    expect(Object.keys(MUSCLE_LABELS)).toEqual([...MUSCLE_GROUPS]);
  });

  it('a custom name copies the closest catalog exercise: the alias first, then shared words; a tie or nothing is no tags', () => {
    expect(matchExercise('Bench')).toBe('bench_press');
    expect(matchExercise('RDL')).toBe('romanian_deadlift');
    expect(matchExercise('Incline Dumbbell Press')).toBe('incline_bench_press');
    expect(matchExercise('Seated Shoulder Press')).toBe('overhead_press');
    expect(matchExercise('Bulgarian Split Squat')).toBe('squat');
    expect(matchExercise('Cable Lateral Raise')).toBe('lateral_raise');
    expect(matchExercise('Hammer Curl')).toBeNull(); // bicep curl or leg curl: not guessed
    expect(matchExercise('Sled Push')).toBeNull();
    expect(matchMuscles('Sled Push')).toEqual({ primary: [], secondary: [] });
    expect(matchMuscles('Bench').primary).toEqual(['chest']);
  });

  it('the athlete\'s own choice wins, an empty choice counts nothing; a cardio or mobility custom has none', () => {
    expect(musclesOf(ex('Bench Press', 'bench_press', [])).primary).toEqual(['chest']);
    expect(musclesOf(ex('Bench Press', 'bench_press', [], { primaryMuscles: ['triceps'], secondaryMuscles: ['triceps', 'chest'] }))).toEqual({ primary: ['triceps'], secondary: ['chest'] });
    expect(musclesOf(ex('Bench Press', 'bench_press', [], { primaryMuscles: [] }))).toEqual({ primary: [], secondary: [] });
    expect(musclesOf(ex('Squat jumps', null, [], { category: 'cardio' })).primary).toEqual([]);
    expect(musclesOf(ex('Hammer Curl', null, [], { primaryMuscles: ['biceps'], secondaryMuscles: ['forearms'] }))).toEqual({ primary: ['biceps'], secondary: ['forearms'] });
  });
});

describe('counting (E2)', () => {
  const workout = [
    ex('Bench Press', 'bench_press', [set(1, 10, 45, { setType: 'warmup' }), set(2, 5, 100), set(3, 5, 100), set(4, 5, 100), set(5, null, null)]),
    ex('Dips', 'dips', [set(1, 8, null), set(2, 8, null)]),
    ex('Run', 'run', [{ ...emptyEntrySet(1), distance: 5, durationSeconds: 1500 }], { category: 'cardio' }),
  ];

  it('1 per primary and 0.5 per secondary for each work set; warm ups and empty sets are not counted; highest first', () => {
    // Bench: 3 work sets → chest 3, triceps 1.5, shoulders 1.5. Dips: 2 → triceps 2, chest 2, shoulders 1.
    expect(muscleSets(workout)).toEqual([
      { group: 'chest', sets: 5 },
      { group: 'triceps', sets: 3.5 },
      { group: 'shoulders', sets: 2.5 },
    ]);
    expect(muscleSets([workout[2]])).toEqual([]);
  });

  it('the level: the ceiling of 3 × the share of the highest; 0 with none', () => {
    expect([9, 6.5, 6, 3.5, 3, 0.5, 0].map(n => muscleLevel(n, 9))).toEqual([3, 3, 2, 2, 1, 1, 0]);
    expect(muscleLevel(4, 0)).toBe(0);
    const levels = muscleLevels(muscleSets(workout));
    expect(levels).toMatchObject({ chest: 3, triceps: 3, shoulders: 2, quads: 0 });
    expect(muscleSetsLabel(9)).toBe('9 sets');
    expect(muscleSetsLabel(1)).toBe('1 set');
    expect(muscleSetsLabel(3.5)).toBe('3.5 sets');
  });

  it('the post carries them only when there are any: an untagged workout keeps the keys it always had', () => {
    const stats = (exercises: EntryExercise[]) => buildWorkoutStatsData({ sessionId: 's', title: 'T', durationSeconds: 600, summary: computeSummary(exercises) } as Parameters<typeof buildWorkoutStatsData>[0]);
    expect(stats(workout).muscles).toEqual([{ group: 'chest', sets: 5 }, { group: 'triceps', sets: 3.5 }, { group: 'shoulders', sets: 2.5 }]);
    expect(Object.keys(stats([workout[2]]))).not.toContain('muscles');
    // What a post stored reads back tolerant: unknown groups, bad numbers and repeats are dropped.
    expect(muscleCountsOf([{ group: 'chest', sets: 2 }, { group: 'wings', sets: 9 }, { group: 'quads', sets: 'x' }, { group: 'chest', sets: 7 }, null, { group: 'lats', sets: 4 }])).toEqual([{ group: 'lats', sets: 4 }, { group: 'chest', sets: 2 }]);
    expect(muscleCountsOf(undefined)).toEqual([]);
  });
});

describe('the map (E3) — source pins', () => {
  const map = root('src/components/workouts/ui/MuscleMap.tsx');
  const card = root('src/components/workouts/WorkoutPostCard.tsx');

  it('is drawn from the post\'s own numbers, in the readout well; the list is always there; no hex at the call site', () => {
    expect(card).toMatch(/const muscles = muscleCountsOf\(statsData\.muscles\);/);
    expect(card).toMatch(/<MuscleMap counts=\{muscles\} \/>/);
    expect(map).toMatch(/if \(counts\.length === 0\) return null;/);
    expect(map).toMatch(/Hard sets per muscle/);
    expect(map).toMatch(/counts\.slice\(0, MUSCLE_LIST_MAX\)/);
    expect(map).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(map).not.toMatch(/fetch\(/);
  });

  it('front and back show the groups the spec lists, one plate per side', () => {
    const groupsIn = (name: string) => {
      const body = map.slice(map.indexOf(`const ${name}: Plate[]`), map.indexOf('];', map.indexOf(`const ${name}: Plate[]`)));
      return [...body.matchAll(/'([a-z_]+)'/g)].map(m => m[1]);
    };
    expect(groupsIn('FRONT')).toEqual(['shoulders', 'chest', 'core', 'biceps', 'forearms', 'quads', 'calves']);
    expect(groupsIn('BACK')).toEqual(['traps', 'shoulders', 'lats', 'lower_back', 'triceps', 'forearms', 'glutes', 'hamstrings', 'calves']);
  });

  it('the word is never used', () => {
    for (const f of ['src/components/workouts/ui/MuscleMap.tsx', 'src/components/workouts/ui/MusclePicker.tsx', 'src/components/workouts/WorkoutPostCard.tsx']) expect(root(f).toLowerCase()).not.toContain('overtrain');
  });
});
