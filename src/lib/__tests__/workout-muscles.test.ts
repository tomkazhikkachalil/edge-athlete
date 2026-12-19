import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EXERCISE_CATALOG } from '../workout-config';
import { emptyEntrySet, type EntryExercise, type EntrySet } from '../workouts/entries';
import { LEGACY_MUSCLES, MUSCLE_GROUPS, MUSCLE_REGIONS, cleanMuscles } from '../workouts/set-fields';
import { MUSCLE_LABELS, MUSCLE_TAGS, matchExercise, matchMuscles, muscleCountsOf, muscleLevel, muscleLevels, muscleSets, muscleSetsLabel, musclesOf, plateStates, platesOf, regionBars, regionTotals, REGION_BARS_MAX } from '../workouts/muscles';
import { buildWorkoutStatsData, computeSummary, previousSessionVolume, routineProgress, routineProgressOf, routineProgressText } from '../workouts/summary';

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
    expect(map).toMatch(/data-state=\{m \? states\[m\] : 'untrained'\}/);
    const css = root('src/app/globals.css');
    expect(css).toMatch(/\.ea-gym-muscle\[data-state="assisted"\] \{ fill: transparent; stroke-width: 1\.5px; vector-effect: non-scaling-stroke; filter: none; \}/);
    expect(css).toMatch(/--gym-muscle-0: rgb\(163 159 180 \/ 0\.12\);/);
    expect(css).toMatch(/--gym-muscle-0: rgb\(76 29 149 \/ 0\.07\);/);
    // Level 1 as a line has its own, stronger colour in each theme: the pale level 1 fill colour nearly vanished as a 1.5 px line.
    expect(css).toMatch(/\.ea-gym-muscle\[data-state="assisted"\]\[data-level="1"\] \{ fill: transparent; stroke: var\(--gym-muscle-1-line\); \}/);
    expect(css).toMatch(/--gym-muscle-1: #c9b8fb;\n  --gym-muscle-1-line: #9673f5;/);
    expect(css).toMatch(/--gym-muscle-1: #4c3a8a;\n  --gym-muscle-1-line: #6650b8;/);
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
    expect(card).toMatch(/<MuscleMap counts=\{muscles\} compact=\{hasMedia\} \/>/);
    expect(map).toMatch(/if \(counts\.length === 0\) return null;/);
    expect(map).toMatch(/Hard sets per muscle/);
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

  it('region bars (Dec 9 2026): the 20 muscles rolled into six, up to four shown, highest first, zeros dropped, Arms named by its one muscle', () => {
    const counts = muscleCountsOf([
      { group: 'quads', sets: 6, main: 6 }, { group: 'glutes', sets: 4, main: 4 }, { group: 'adductors', sets: 1.5, main: 0 },
      { group: 'upper_chest', sets: 3, main: 3 }, { group: 'lower_chest', sets: 3, main: 3 },
      { group: 'front_delts', sets: 1.5, main: 0 }, { group: 'triceps', sets: 1.5, main: 0 }, { group: 'abs', sets: 1, main: 0 }, { group: 'lower_back', sets: 0.5, main: 0 },
    ]);
    expect(regionTotals(counts).map(r => [r.region, r.sets])).toEqual([['Chest', 6], ['Shoulders', 1.5], ['Arms', 1.5], ['Core', 1], ['Back', 0.5], ['Hips and legs', 11.5]]);
    // Four of the five trained regions, highest first; a tie keeps the body's order (Shoulders before Arms). Level by the same rule on region totals.
    expect(regionBars(counts).map(b => [b.label, b.sets, b.level])).toEqual([['Hips and legs', 11.5, 3], ['Chest', 6, 2], ['Shoulders', 1.5, 1], ['Triceps', 1.5, 1]]);
    expect(regionBars(counts)[1].frac).toBeCloseTo(6 / 11.5);
    expect(REGION_BARS_MAX).toBe(4);
    // Arms with two muscles trained keeps its name; a region with nothing is not shown; no muscles, no bars.
    expect(regionBars(muscleCountsOf([{ group: 'biceps', sets: 3 }, { group: 'forearms', sets: 1.5 }])).map(b => b.label)).toEqual(['Arms']);
    expect(regionBars([])).toEqual([]);
    // A post made before the split: a retired name falls into its region (traps → Back).
    expect(regionBars(muscleCountsOf([{ group: 'chest', sets: 3 }, { group: 'traps', sets: 2 }, { group: 'lats', sets: 1 }, { group: 'core', sets: 1 }])).map(b => [b.label, b.sets])).toEqual([['Chest', 3], ['Back', 3], ['Core', 1]]);
  });

  it('the card\'s layouts: the map is the hero without media and compact under it; bars carry no number; "All muscles" lists exact sets', () => {
    expect(map).toMatch(/<MuscleFigures counts=\{counts\} size=\{compact \? 58 : 94\} wide=\{94\} gap=\{compact \? 12 : 28\} \/>/);
    expect(map).toMatch(/compact \? 'flex flex-row items-center gap-4 sm:gap-6' : 'flex flex-col items-center gap-4 sm:flex-row sm:gap-6'/);
    expect(map).toMatch(/compact \? 'grid min-w-0 flex-1 grid-cols-1 gap-y-3' : 'grid w-full min-w-0 grid-cols-2 gap-x-5 gap-y-3 sm:flex-1 sm:grid-cols-1'/);
    // A region row is a name and a bar: the row never prints its sets.
    const row = map.slice(map.indexOf('data-post-region={b.region}'), map.indexOf('</li>', map.indexOf('data-post-region={b.region}')));
    expect(row).not.toMatch(/b\.sets\}|muscleSetsLabel/);
    expect(map).toMatch(/data-post-muscle-list=\{counts\.length\}/);
    // Dec 18 2026 (Tom): three keys with arrows, each opening its OWN section; the figure is open by default; a
    // post with no muscles says "No muscle data" and keeps only "Sets". The word on a key never changes ("Less" is gone).
    expect(card).toMatch(/sectionKey\('Map', mapOpen, \(\) => setMapOpen\(o => !o\), \{ 'data-post-muscles-map': mapOpen \? 'open' : 'closed'/);
    expect(card).toMatch(/sectionKey\('All muscles', allMuscles, \(\) => setAllMuscles\(o => !o\), \{ 'data-post-muscles-all': allMuscles \? 'open' : 'closed' \}\)/);
    expect(card).toMatch(/const \[mapOpen, setMapOpen\] = useState\(true\);/);
    expect(card).toMatch(/data-post-no-muscles="">No muscle data</);
    expect(card).not.toMatch(/'Less'|underline-offset/);
    expect(card).not.toMatch(/data-post-muscles-more/);
    // The list opens ABOVE the strip.
    expect(card.indexOf('<MuscleList counts={muscles} />')).toBeLessThan(card.indexOf('data-post-workout-tiles='));
    const css = root('src/app/globals.css');
    expect(css).toMatch(/\.ea-gym-figure \{ width: var\(--gym-figure-w, 84px\); height: auto; aspect-ratio: 84 \/ 178; overflow: visible; \}/);
  });

  it('the headline block: a personal best with its lamp, else the top set; the progress line only from a routine with an earlier, different session', () => {
    expect(card).toMatch(/Personal best · \{pbLine\}/);
    expect(card).toMatch(/Top set · \{topLine\}/);
    expect(card).toMatch(/className="ea-gym-pb-lamp" aria-hidden="true"/);
    expect(card).toMatch(/text-2xl font-bold leading-8/);
    expect(card).not.toMatch(/statsData\.prs|PR ·/);
    expect(routineProgress(6495, 6000, 'Push day')).toEqual({ routine: 'Push day', diffLbs: 495 });
    expect(routineProgressText({ routine: 'Push day', diffLbs: 495 })).toBe('▲ 495 lbs vs last Push day');
    expect(routineProgressText({ routine: 'Push day', diffLbs: -120 })).toBe('▼ 120 lbs vs last Push day');
    expect(routineProgressText({ routine: 'Leg day', diffLbs: 1250 })).toBe('▲ 1,250 lbs vs last Leg day');
    // Equal, no earlier session, or no routine name: no line.
    expect(routineProgress(6000, 6000, 'Push day')).toBeNull();
    expect(routineProgress(6000, null, 'Push day')).toBeNull();
    expect(routineProgress(6000, 5000, '  ')).toBeNull();
    expect(routineProgressOf({ routine: 'Push day', diff_lbs: -120 })).toEqual({ routine: 'Push day', diffLbs: -120 });
    expect(routineProgressOf({ routine: 'Push day', diff_lbs: 0 })).toBeNull();
    expect(routineProgressOf({ routine: 7, diff_lbs: 5 })).toBeNull();
    expect(routineProgressOf(undefined)).toBeNull();
    // The previous session: the first that is not this workout and started before it.
    const s = (id: string, startedAt: string, weight: number) => ({ id, startedAt, exercises: [ex('Bench Press', 'bench_press', [set(1, 5, weight)])] });
    const sessions = [s('later', '2026-12-10T10:00:00Z', 300), s('now', '2026-12-09T10:00:00Z', 200), s('before', '2026-12-02T10:00:00Z', 100), s('oldest', '2026-11-25T10:00:00Z', 50)];
    expect(previousSessionVolume(sessions, 'now', '2026-12-09T10:00:00Z')).toBe(500);
    expect(previousSessionVolume(sessions, 'oldest', '2026-11-25T10:00:00Z')).toBeNull();
    expect(previousSessionVolume(sessions.slice(1), 'now')).toBe(500);
    // Stored only when there is one; it is volume only.
    const base = { sessionId: 's', title: 'T', durationSeconds: 600, summary: computeSummary([ex('Bench Press', 'bench_press', [set(1, 5, 100)])]) };
    expect(buildWorkoutStatsData({ ...base, routineProgress: { routine: 'Push day', diffLbs: 495 } }).routine_progress).toEqual({ routine: 'Push day', diff_lbs: 495 });
    expect(Object.keys(buildWorkoutStatsData({ ...base, routineProgress: null }))).not.toContain('routine_progress');
  });

  it('the personal-best line: heaviest weight first, then most reps, then the longest hold', () => {
    const pb = (over: Partial<EntrySet>) => ({ isPb: true, completedAt: '2026-12-09T10:00:00Z', ...over });
    const lift = [
      ex('Bench Press', 'bench_press', [set(1, 5, 100, pb({})), set(2, 5, 105, pb({})), set(3, 8, 105, pb({}))]),
      ex('Squat', 'squat', [set(1, 3, 60, pb({ weightUnit: 'kg' }))]),
      ex('Pull-Ups', 'pull_ups', [set(1, 14, null, pb({}))]),
    ];
    // 60 kg is 132 lbs: the heaviest. Reps break a tie on weight (105 × 8 over 105 × 5).
    expect(computeSummary(lift).pbLine).toBe('Squat 60 kg × 3');
    expect(computeSummary([lift[0], lift[2]]).pbLine).toBe('Bench Press 105 lbs × 8');
    expect(computeSummary([lift[2], ex('Plank', 'plank', [{ ...emptyEntrySet(1), durationSeconds: 95, ...pb({}) }])]).pbLine).toBe('Pull-Ups × 14');
    expect(computeSummary([ex('Plank', 'plank', [{ ...emptyEntrySet(1), durationSeconds: 95, ...pb({}) }])]).pbLine).toBe('Plank 1:35');
    // Not ticked, or a warm up: not a personal best, so no line and no key on the post.
    const none = computeSummary([ex('Bench Press', 'bench_press', [set(1, 5, 100, { isPb: true }), set(2, 5, 200, pb({ setType: 'warmup' }))])]);
    expect(none.pbLine).toBeUndefined();
    expect(Object.keys(buildWorkoutStatsData({ sessionId: 's', title: 'T', durationSeconds: 600, summary: none }))).not.toContain('pb_line');
    expect(buildWorkoutStatsData({ sessionId: 's', title: 'T', durationSeconds: 600, summary: computeSummary(lift) }).pb_line).toBe('Squat 60 kg × 3');
  });

  it('the word is never used', () => {
    for (const f of ['src/components/workouts/ui/MuscleMap.tsx', 'src/components/workouts/ui/MusclePicker.tsx', 'src/components/workouts/WorkoutPostCard.tsx']) expect(root(f).toLowerCase()).not.toContain('overtrain');
  });
});
