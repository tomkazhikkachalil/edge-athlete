import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EXERCISE_CATALOG } from '../workout-config';
import { emptyEntrySet, type EntryExercise, type EntrySet } from '../workouts/entries';
import { LEGACY_MUSCLES, MUSCLE_GROUPS, MUSCLE_REGIONS, cleanMuscles } from '../workouts/set-fields';
import { MUSCLE_LABELS, MUSCLE_TAGS, matchExercise, matchMuscles, muscleCountsOf, muscleLevel, muscleLevels, muscleSets, muscleSetsLabel, musclesOf, plateStates, platesOf } from '../workouts/muscles';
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
    // A name for each of the 20 muscles, then for the four retired group names (still on older posts).
    expect(Object.keys(MUSCLE_LABELS)).toEqual([...MUSCLE_GROUPS, ...Object.keys(LEGACY_MUSCLES)]);
    // Every muscle sits under exactly one of the picker's regions.
    expect(MUSCLE_REGIONS.flatMap(r => r.muscles)).toEqual([...MUSCLE_GROUPS]);
  });

  it('individual muscles (Dec 9 2026): a retired group name is still read — a stored choice becomes the muscles it was split into, and the database allows both', () => {
    expect(cleanMuscles(['chest', 'upper_chest', 'shoulders', 'core', 'traps', 'quads'])).toEqual(['upper_chest', 'lower_chest', 'front_delts', 'side_delts', 'abs', 'upper_traps', 'mid_back', 'quads']);
    expect(cleanMuscles(['neck'])).toBeNull();
    for (const [old, now] of Object.entries(LEGACY_MUSCLES)) {
      expect(MUSCLE_GROUPS, old).not.toContain(old);
      for (const m of now) expect(MUSCLE_GROUPS, `${old} → ${m}`).toContain(m);
    }
    const migration = root('database/migrations/337_muscle_detail.sql');
    for (const m of [...MUSCLE_GROUPS, ...Object.keys(LEGACY_MUSCLES)]) expect(migration, m).toContain(`''${m}''`);
    // The split shows where exercises differ: incline is upper chest, dips are lower chest, a lateral raise is the side delt, a row reaches the rear delt.
    expect(MUSCLE_TAGS.incline_bench_press).toEqual({ primary: ['upper_chest'], secondary: ['lower_chest', 'front_delts', 'triceps'] });
    expect(MUSCLE_TAGS.dips.primary).toEqual(['triceps', 'lower_chest']);
    expect(MUSCLE_TAGS.lateral_raise.primary).toEqual(['side_delts']);
    expect(MUSCLE_TAGS.barbell_row.secondary).toContain('rear_delts');
    // Tom's review of the table (Dec 9 2026): five rows corrected; flat bench and push-ups keep both chest halves as main.
    expect(MUSCLE_TAGS.squat).toEqual({ primary: ['quads', 'glutes'], secondary: ['adductors', 'lower_back', 'abs'] });
    expect(MUSCLE_TAGS.leg_press).toEqual({ primary: ['quads'], secondary: ['glutes', 'adductors'] });
    expect(MUSCLE_TAGS.dumbbell_row).toEqual({ primary: ['lats', 'mid_back'], secondary: ['rear_delts', 'biceps', 'forearms'] });
    expect(MUSCLE_TAGS.snatch).toEqual({ primary: ['glutes', 'quads', 'upper_traps'], secondary: ['front_delts', 'hamstrings', 'lower_back'] });
    expect(MUSCLE_TAGS.lunge).toEqual({ primary: ['quads', 'glutes'], secondary: ['hamstrings', 'adductors', 'abductors'] });
    expect(MUSCLE_TAGS.bench_press.primary).toEqual(['upper_chest', 'lower_chest']);
    expect(MUSCLE_TAGS.push_ups.primary).toEqual(['upper_chest', 'lower_chest']);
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
    expect(matchMuscles('Bench').primary).toEqual(['upper_chest', 'lower_chest']);
  });

  it('the athlete\'s own choice wins, an empty choice counts nothing; a cardio or mobility custom has none', () => {
    expect(musclesOf(ex('Bench Press', 'bench_press', [])).primary).toEqual(['upper_chest', 'lower_chest']);
    expect(musclesOf(ex('Bench Press', 'bench_press', [], { primaryMuscles: ['triceps'], secondaryMuscles: ['triceps', 'lower_chest'] }))).toEqual({ primary: ['triceps'], secondary: ['lower_chest'] });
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
  const FINE = [
    { group: 'lower_chest', sets: 5, main: 5 },
    { group: 'triceps', sets: 3.5, main: 2 },
    { group: 'upper_chest', sets: 3, main: 3 },
    { group: 'front_delts', sets: 2.5, main: 0 },
  ];

  it('1 per primary and 0.5 per secondary for each work set; warm ups and empty sets are not counted; highest first', () => {
    // Bench: 3 work sets → upper chest 3, lower chest 3, front delts 1.5, triceps 1.5. Dips: 2 → triceps 2, lower chest 2, front delts 1.
    expect(muscleSets(workout)).toEqual(FINE);
    expect(muscleSets([workout[2]])).toEqual([]);
  });

  it('the level: the ceiling of 3 × the share of the highest; 0 with none', () => {
    expect([9, 6.5, 6, 3.5, 3, 0.5, 0].map(n => muscleLevel(n, 9))).toEqual([3, 3, 2, 2, 1, 1, 0]);
    expect(muscleLevel(4, 0)).toBe(0);
    const levels = muscleLevels(muscleSets(workout));
    expect(levels).toMatchObject({ lower_chest: 3, triceps: 3, upper_chest: 2, front_delts: 2, side_delts: 0, quads: 0 });
    // A post made before the split (group names): each name paints every muscle it became, at the level it had.
    const old = muscleCountsOf([{ group: 'chest', sets: 3 }, { group: 'shoulders', sets: 1.5 }, { group: 'triceps', sets: 1.5 }, { group: 'core', sets: 1 }, { group: 'traps', sets: 0.5 }]);
    expect(old.map(c => MUSCLE_LABELS[c.group])).toEqual(['Chest', 'Shoulders', 'Triceps', 'Core', 'Traps']);
    expect(muscleLevels(old)).toMatchObject({ upper_chest: 3, lower_chest: 3, front_delts: 2, side_delts: 2, rear_delts: 0, triceps: 2, abs: 1, obliques: 0, upper_traps: 1, mid_back: 1 });
    expect(platesOf('quads')).toEqual(['quads']);
    expect(muscleSetsLabel(9)).toBe('9 sets');
    expect(muscleSetsLabel(1)).toBe('1 set');
    expect(muscleSetsLabel(3.5)).toBe('3.5 sets');
  });

  it('plate states (Dec 9 2026): a muscle that only helped is assisted, a main muscle in one counted set is targeted; a post without the split is all targeted', () => {
    // Front delts only ever assisted (bench and dips); triceps assisted on the bench but were MAIN on dips.
    expect(plateStates(muscleSets(workout))).toMatchObject({ lower_chest: 'targeted', upper_chest: 'targeted', triceps: 'targeted', front_delts: 'assisted', side_delts: 'untrained', quads: 'untrained' });
    // A warm up alone counts nothing: every plate stays untrained.
    expect(new Set(Object.values(plateStates(muscleSets([ex('Bench Press', 'bench_press', [set(1, 10, 45, { setType: 'warmup' })])]))))).toEqual(new Set(['untrained']));
    // Stored before the states: no `main` → targeted, retired names included (each plate they cover).
    const old = muscleCountsOf([{ group: 'chest', sets: 3 }, { group: 'front_delts', sets: 1.5 }, { group: 'traps', sets: 0.5 }]);
    expect(old.every(c => c.main === undefined)).toBe(true);
    expect(plateStates(old)).toMatchObject({ upper_chest: 'targeted', lower_chest: 'targeted', front_delts: 'targeted', upper_traps: 'targeted', mid_back: 'targeted', abs: 'untrained' });
    // A retired name beside a fine one: targeted wins on a shared plate.
    expect(plateStates([{ group: 'shoulders', sets: 2 }, { group: 'front_delts', sets: 1, main: 0 }]).front_delts).toBe('targeted');
    // `main` is read back when stored, never above the sets, and a bad value is ignored.
    expect(muscleCountsOf([{ group: 'lats', sets: 4, main: 4 }, { group: 'biceps', sets: 2, main: 0 }, { group: 'forearms', sets: 2, main: 9 }, { group: 'abs', sets: 1, main: 'x' }])).toEqual([
      { group: 'lats', sets: 4, main: 4 },
      { group: 'biceps', sets: 2, main: 0 },
      { group: 'forearms', sets: 2, main: 2 },
      { group: 'abs', sets: 1 },
    ]);
    // Drawn: every plate carries its state, the outline keeps its width at any size, and the two themes' untrained fill is faint.
    const map = root('src/components/workouts/ui/MuscleMap.tsx');
    expect(map).toMatch(/data-state=\{p\.m \? states\[p\.m\] : 'untrained'\}/);
    const css = root('src/app/globals.css');
    expect(css).toMatch(/\.ea-gym-muscle\[data-state="assisted"\] \{ fill: transparent; stroke-width: 1\.5px; vector-effect: non-scaling-stroke; filter: none; \}/);
    expect(css).toMatch(/--gym-muscle-0: rgb\(163 159 180 \/ 0\.12\);/);
    expect(css).toMatch(/--gym-muscle-0: rgb\(76 29 149 \/ 0\.07\);/);
  });

  it('the post carries them only when there are any: an untagged workout keeps the keys it always had', () => {
    const stats = (exercises: EntryExercise[]) => buildWorkoutStatsData({ sessionId: 's', title: 'T', durationSeconds: 600, summary: computeSummary(exercises) } as Parameters<typeof buildWorkoutStatsData>[0]);
    expect(stats(workout).muscles).toEqual(FINE);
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
    expect(groupsIn('FRONT')).toEqual(['side_delts', 'front_delts', 'upper_chest', 'lower_chest', 'abs', 'obliques', 'biceps', 'forearms', 'quads', 'adductors', 'calves']);
    expect(groupsIn('BACK')).toEqual(['upper_traps', 'side_delts', 'rear_delts', 'mid_back', 'lats', 'lower_back', 'triceps', 'forearms', 'abductors', 'glutes', 'hamstrings', 'adductors', 'calves']);
    // Every one of the 20 muscles has a plate on at least one figure.
    for (const m of MUSCLE_GROUPS) expect([...groupsIn('FRONT'), ...groupsIn('BACK')], m).toContain(m);
  });

  it('the list: four rows then "+N more" that opens the rest in place; under 420 px it sits under the figures', () => {
    expect(map).toMatch(/const listed = open \? counts : counts\.slice\(0, MUSCLE_LIST_MAX\);/);
    expect(map).toMatch(/data-post-muscles-more=/);
    expect(map).toMatch(/flex-col items-center gap-3 pt-3 min-\[420px\]:flex-row/);
    expect(map).toMatch(/grid-cols-2 gap-x-4 gap-y-2 min-\[420px\]:grid-cols-1/);
  });

  it('the word is never used', () => {
    for (const f of ['src/components/workouts/ui/MuscleMap.tsx', 'src/components/workouts/ui/MusclePicker.tsx', 'src/components/workouts/WorkoutPostCard.tsx']) expect(root(f).toLowerCase()).not.toContain('overtrain');
  });
});
