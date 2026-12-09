import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { emptyEntrySet, validateEntriesPayload, type EntryExercise, type EntrySet } from '../workouts/entries';
import { serverToEntries, type ServerWorkoutSession } from '../workouts/serialize';
import { carriedExtras, copyOfSet, MUSCLE_GROUPS, setExtraColumns, setExtrasOfRow, workSets } from '../workouts/set-fields';
import { autoTagSets, autoTypes, cycleSetType, nextSetType, setKeyLabels, setSlots } from '../workouts/set-types';
import { markPbs, pbFlags, pbMarksOf } from '../workouts/pb';
import { adjustmentPercent, calibrationResult, defaultStep, liftClassOf, MAIN_LIFT_KEYS, missedRepsOf, noSuggestionReason, previewReason, rirLabel, rpeOf, suggest, TARGET_RANGES, targetLine } from '../workouts/rir';
import { buildWorkoutStatsData, computeSummary, exerciseSummaryLine } from '../workouts/summary';
import { bestsOf } from '../workouts/prs';
import { EXERCISE_MAP } from '../workout-config';

// The gym redesign, Tasks C and D (Dec 9 2026; migration 336): what a set carries,
// set types and auto tagging, the personal best lamp, reps left and suggestions.

const at = (s: number) => new Date(Date.UTC(2026, 11, 9, 10, 0, s)).toISOString();
const set = (n: number, reps: number | null, weight: number | null, extra: Partial<EntrySet> = {}): EntrySet => ({ ...emptyEntrySet(n), reps, weight, weightUnit: weight === null ? null : 'lbs', ...extra });
const ex = (name: string, key: string | null, sets: EntrySet[]): EntryExercise => ({ clientId: `c-${name}`, name, exerciseKey: key, category: 'strength', notes: null, sets });
const root = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

describe('what a set carries since 336 (one chain)', () => {
  it('a plain set has exactly the keys it had before: every extra is omitted at its default', () => {
    const plain = { setNumber: 1, reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] };
    const out = validateEntriesPayload([{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [plain, { ...plain, setNumber: 2, setTypeManual: false, isPb: false, missedReps: 0, rir: null, setType: null }] }]);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    for (const s of out.exercises[0].sets) expect(Object.keys(s).sort()).toEqual(['completedAt', 'distance', 'distanceUnit', 'durationSeconds', 'media', 'reps', 'restSeconds', 'setNumber', 'weight', 'weightUnit']);
    expect(Object.keys(out.exercises[0])).not.toContain('primaryMuscles');
  });

  it('the extras are validated, cleaned and round-trip through the row', () => {
    const full = { setNumber: 1, reps: 4, weight: 100, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: at(0), media: [], setType: 'failure', setTypeManual: true, isPb: true, rir: 0, missedReps: 1, suggestedWeight: 95, suggestionReason: ' 1 left, down 4% ', targetReps: 5 };
    const out = validateEntriesPayload([{ name: 'Sled', exerciseKey: null, category: 'other', notes: null, primaryMuscles: ['quads', 'glutes', 'quads'], secondaryMuscles: ['glutes', 'calves'], sets: [full] }]);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const s = out.exercises[0].sets[0];
    expect(s).toMatchObject({ setType: 'failure', setTypeManual: true, isPb: true, rir: 0, missedReps: 1, suggestedWeight: 95, suggestionReason: '1 left, down 4%', targetReps: 5 });
    // A muscle is primary or secondary, never both; no repeats.
    expect(out.exercises[0].primaryMuscles).toEqual(['quads', 'glutes']);
    expect(out.exercises[0].secondaryMuscles).toEqual(['calves']);
    const cols = setExtraColumns(s);
    expect(cols).toEqual({ set_type: 'failure', set_type_manual: true, is_pb: true, rir: 0, missed_reps: 1, suggested_weight: 95, suggestion_reason: '1 left, down 4%', target_reps: 5 });
    expect(setExtrasOfRow(cols)).toEqual({ setType: 'failure', setTypeManual: true, isPb: true, rir: 0, missedReps: 1, suggestedWeight: 95, suggestionReason: '1 left, down 4%', targetReps: 5 });
    expect(setExtraColumns({})).toEqual({ set_type: null, set_type_manual: false, is_pb: false, rir: null, missed_reps: 0, suggested_weight: null, suggestion_reason: null, target_reps: null });
    expect(setExtrasOfRow({ set_type: null, set_type_manual: false, is_pb: false, rir: null, missed_reps: 0, suggested_weight: null, suggestion_reason: null, target_reps: null })).toEqual({});
    const session = { id: 's', exercises: [{ name: 'Sled', exercise_key: null, category: 'other', position: 0, notes: null, primary_muscles: ['quads'], secondary_muscles: null, sets: [{ set_number: 1, reps: 5, weight: 100, weight_unit: 'lbs', duration_seconds: null, distance: null, distance_unit: null, completed_at: null, ...cols, suggested_weight: '95.5' }] }] } as unknown as ServerWorkoutSession;
    const back = serverToEntries(session)[0];
    expect(back.primaryMuscles).toEqual(['quads']);
    expect(back.secondaryMuscles).toBeUndefined();
    expect(back.sets[0]).toMatchObject({ setType: 'failure', rir: 0, suggestedWeight: 95.5 });
  });

  it('what is refused', () => {
    const bad = (extra: Record<string, unknown>, exExtra: Record<string, unknown> = {}) => validateEntriesPayload([{ name: 'X', exerciseKey: null, category: 'strength', notes: null, ...exExtra, sets: [{ setNumber: 1, reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, ...extra }] }]);
    expect(bad({ setType: 'amrap' })).toMatchObject({ ok: false });
    expect(bad({ rir: 6 })).toMatchObject({ ok: false });
    expect(bad({ rir: 2.5 })).toMatchObject({ ok: false });
    expect(bad({ missedReps: -1 })).toMatchObject({ ok: false });
    expect(bad({ suggestedWeight: 9000 })).toMatchObject({ ok: false });
    expect(bad({ suggestionReason: 'x'.repeat(81) })).toMatchObject({ ok: false });
    expect(bad({ isPb: 'yes' })).toMatchObject({ ok: false });
    expect(bad({}, { primaryMuscles: ['neck'] })).toMatchObject({ ok: false });
    expect(bad({}, { primaryMuscles: 'chest' })).toMatchObject({ ok: false });
    // Individual muscles (Dec 9 2026): 20, not 13 groups.
    expect(MUSCLE_GROUPS).toHaveLength(20);
  });

  it('a copied set carries its values, never what belonged to the original', () => {
    const original = set(1, 5, 100, { completedAt: at(0), rir: 1, isPb: true, missedReps: 1, suggestedWeight: 95, suggestionReason: 'x', targetReps: 5, setType: 'failure' });
    expect(carriedExtras(original)).toEqual({ targetReps: 5 });
    expect(copyOfSet(original)).toEqual({ ...emptyEntrySet(1), reps: 5, weight: 100, weightUnit: 'lbs', completedAt: at(0), targetReps: 5 });
    // A type the ATHLETE chose is theirs to repeat.
    expect(carriedExtras({ setType: 'warmup', setTypeManual: true })).toEqual({ setType: 'warmup', setTypeManual: true });
    const sets = [set(1, 5, 100)];
    expect(workSets(sets)).toBe(sets);
  });

  it('every place a set field lives names the 336 fields (the chain)', () => {
    const migration = root('database/migrations/336_workout_set_fields.sql');
    for (const key of ['setType', 'setTypeManual', 'isPb', 'rir', 'missedReps', 'suggestedWeight', 'suggestionReason', 'targetReps', 'primaryMuscles', 'secondaryMuscles']) expect(migration, key).toContain(`'${key}'`);
    // The two direct insert paths use the ONE builder.
    for (const f of ['src/app/api/workouts/route.ts', 'src/app/api/workouts/[id]/entries/route.ts']) {
      expect(root(f), f).toMatch(/\.\.\.setExtraColumns\(set\)/);
      expect(root(f), f).toMatch(/\.\.\.exerciseExtraColumns\(exercise\)/);
    }
    expect(root('src/lib/workouts/serialize.ts')).toMatch(/\.\.\.setExtrasOfRow\(set\)/);
    // The readers that name their columns.
    expect(root('src/lib/workouts/bests-server.ts')).toMatch(/completed_at, set_type, rir, missed_reps \)/);
    expect(root('src/lib/workouts/routine-server.ts')).toMatch(/set_type, set_type_manual, is_pb, rir, missed_reps, suggested_weight, suggestion_reason, target_reps/);
    expect(root('src/lib/workouts/read-server.ts')).toMatch(/distance_unit, set_type \)/);
    expect(root('src/lib/posts/attachment-server.ts')).toMatch(/weight_unit, set_type\)/);
    // The cloners.
    expect(root('src/lib/workouts/groups.ts')).toMatch(/\.\.\.copyOfSet\(previous\)/);
    expect(root('src/components/workouts/ExerciseCard.tsx')).toMatch(/\.\.\.copyOfSet\(previous\)/);
  });
});

describe('set types (C2)', () => {
  it('the tap cycle and the key labels: warm ups are not numbered, the first working set is 1', () => {
    expect([null, 'warmup', 'drop', 'failure'].map(t => nextSetType(t as never))).toEqual(['warmup', 'drop', 'failure', null]);
    const sets = [set(1, 10, 45, { setType: 'warmup' }), set(2, 5, 95, { setType: 'warmup' }), set(3, 5, 135), set(4, 5, 135, { setType: 'failure' }), set(5, 8, 95, { setType: 'drop' }), set(6, 5, 135)];
    expect(setKeyLabels(sets)).toEqual(['W', 'W', '1', 'F', 'D', '4']);
    expect(setKeyLabels(sets.slice(2, 4), true)).toEqual(['R3', 'F']);
    expect(setSlots(sets)).toEqual(['w1', 'w2', '1', '2', '3', '4']);
    const tapped = cycleSetType(set(1, 5, 100));
    expect(tapped).toMatchObject({ setType: 'warmup', setTypeManual: true });
    const backToNormal = cycleSetType({ ...tapped, setType: 'failure' as const });
    expect(backToNormal.setType).toBeUndefined();
    expect(backToNormal.setTypeManual).toBe(true);
  });

  it('auto warm up, from a routine: the leading sets under 70 % of the exercise\'s working weight', () => {
    const sets = [set(1, 10, 45), set(2, 5, 95), set(3, 3, 135), set(4, 5, 185), set(5, 5, 185), set(6, 8, 95)];
    // 70 % of 185 = 129.5: 45 and 95 are warm ups; 135 is not; the light set at the END is not a warm up.
    expect(autoTypes(sets, { planned: true })).toEqual(['warmup', 'warmup', null, null, null, null]);
    // Not from a routine, nothing ticked: nothing is tagged.
    expect(autoTypes(sets, { planned: false })).toEqual([null, null, null, null, null, null]);
  });

  it('auto warm up, empty workout: once a ticked set at least 30 % heavier is logged later', () => {
    const one = [set(1, 10, 100, { completedAt: at(0) }), set(2, 5, 125, { completedAt: at(100) })];
    expect(autoTypes(one, { planned: false })).toEqual([null, null]); // 125 < 130
    const two = [set(1, 10, 100, { completedAt: at(0) }), set(2, 5, 130, { completedAt: at(100) }), set(3, 5, 130)];
    expect(autoTypes(two, { planned: false })).toEqual(['warmup', null, null]);
    // The heavier set is not ticked yet: not yet.
    expect(autoTypes([set(1, 10, 100, { completedAt: at(0) }), set(2, 5, 200)], { planned: false })).toEqual([null, null]);
  });

  it('auto drop set: lighter than the set before, ticked within 20 s of it, no rest recorded', () => {
    const base = [set(1, 8, 100, { completedAt: at(0) }), set(2, 8, 80, { completedAt: at(15) })];
    expect(autoTypes(base, { planned: false })).toEqual([null, 'drop']);
    expect(autoTypes([base[0], { ...base[1], completedAt: at(21) }], { planned: false })).toEqual([null, null]);
    expect(autoTypes([base[0], { ...base[1], restSeconds: 10 }], { planned: false })).toEqual([null, null]);
    expect(autoTypes([base[0], { ...base[1], weight: 100 }], { planned: false })).toEqual([null, null]);
  });

  it('auto to failure (Task D): rated 0 reps left, or reps were missed', () => {
    expect(autoTypes([set(1, 5, 100, { completedAt: at(0), rir: 0 }), set(2, 4, 100, { completedAt: at(200), missedReps: 1 }), set(3, 5, 100, { completedAt: at(400), rir: 2 }), set(4, 5, 100, { rir: 0 })], { planned: false })).toEqual(['failure', 'failure', null, null]);
  });

  it('a manual choice always sticks; the same array comes back when nothing changes', () => {
    const sets = [set(1, 10, 45, { setTypeManual: true }), set(2, 5, 95), set(3, 5, 185)];
    // The athlete said set 1 is normal: it is not a warm up, and it ends the leading run.
    const tagged = autoTagSets(sets, { planned: true });
    expect(tagged).toBe(sets);
    const manualWarm = [set(1, 10, 150, { setType: 'warmup', setTypeManual: true }), set(2, 5, 95), set(3, 5, 185)];
    expect(autoTagSets(manualWarm, { planned: true }).map(s => s.setType ?? null)).toEqual(['warmup', 'warmup', null]);
    // An auto tag is taken back when its reason goes.
    const was = [set(1, 10, 45, { setType: 'warmup' }), set(2, 5, 50)];
    expect(autoTagSets(was, { planned: true }).map(s => s.setType ?? null)).toEqual([null, null]);
  });

  it('warm ups are left out of volume, the count, the top set, the line and the bests', () => {
    const lift = ex('Bench Press', 'bench_press', [set(1, 10, 300, { setType: 'warmup', completedAt: at(0) }), set(2, 5, 100, { completedAt: at(60) }), set(3, 5, 100, { completedAt: at(120), isPb: true })]);
    const s = computeSummary([lift]);
    expect(s.totalSets).toBe(2);
    expect(s.totalVolumeLbs).toBe(1000);
    expect(s.topLine).toBe('Bench Press 100 lbs × 5');
    expect(s.perExerciseVolume).toEqual([{ clientId: 'c-Bench Press', name: 'Bench Press', volumeLbs: 1000 }]);
    expect(exerciseSummaryLine(lift.sets)).toBe('2 × 5 · 100');
    expect(bestsOf([lift]).get('bench_press')?.heaviest).toBe(100);
    // The post's numbers: personal bests only when there is one.
    expect(s.pbCount).toBe(1);
    const stats = buildWorkoutStatsData({ sessionId: 's', title: 'T', durationSeconds: 60, summary: s });
    expect(stats.pb_count).toBe(1);
    expect(stats.pb_exercises).toEqual(['Bench Press']);
    const none = computeSummary([ex('Bench Press', 'bench_press', [set(1, 5, 100)])]);
    expect(Object.keys(none)).not.toContain('pbCount');
    expect(Object.keys(buildWorkoutStatsData({ sessionId: 's', title: 'T', durationSeconds: 60, summary: none }))).not.toContain('pb_count');
  });
});

describe('the personal best lamp (C3)', () => {
  const history = pbMarksOf([{ exercises: [ex('Bench Press', 'bench_press', [set(1, 10, 300, { setType: 'warmup' }), set(2, 5, 100), set(3, 8, 90), set(4, 3, 100)]), ex('Pull-Ups', 'pull_ups', [set(1, 8, null)]), ex('Plank', 'plank', [{ ...emptyEntrySet(1), durationSeconds: 45 }])] }]);

  it('history keeps only the sets nothing else beats; a warm up is never in it', () => {
    expect(history.bench_press.w).toEqual([[100, 5], [90, 8]]);
    expect(history.pull_ups).toEqual({ w: [], reps: 8, hold: null });
    expect(history.plank.hold).toBe(45);
  });

  it('heaviest weight for at least the same reps; most reps at that weight; longest hold', () => {
    const flags = pbFlags([
      ex('Bench Press', 'bench_press', [
        set(1, 5, 100, { completedAt: at(0) }), // equals history: no
        set(2, 5, 105, { completedAt: at(60) }), // heavier for the same reps: yes
        set(3, 6, 100, { completedAt: at(120) }), // more reps at that weight: yes
        set(4, 5, 105, { completedAt: at(180) }), // the same as set 2 today: no
        set(5, 9, 85, { completedAt: at(240) }), // 9 reps at 85: history's best at ≥ 85 is 8: yes
        set(6, 7, 85, { completedAt: at(300) }), // covered by 90 × 8: no
        set(7, 5, 500), // not ticked: no
        set(8, 5, 500, { completedAt: at(360), setType: 'warmup' }), // a warm up: never
      ]),
      ex('Pull-Ups', 'pull_ups', [set(1, 8, null, { completedAt: at(400) }), set(2, 9, null, { completedAt: at(460) })]),
      { ...ex('Plank', 'plank', [{ ...emptyEntrySet(1), durationSeconds: 60, completedAt: at(500) }]), category: 'mobility' },
    ], history);
    expect(flags['c-Bench Press']).toEqual([false, true, true, false, true, false, false, false]);
    expect(flags['c-Pull-Ups']).toEqual([false, true]);
    expect(flags['c-Plank']).toEqual([true]);
  });

  it('no history is a baseline, not a best — for the exercise and for the kind', () => {
    expect(pbFlags([ex('Squat', 'squat', [set(1, 5, 200, { completedAt: at(0) }), set(2, 5, 205, { completedAt: at(60) })])], history)['c-Squat']).toEqual([false, false]);
    // Pull-ups have a reps history but no weighted one: the first weighted set is a baseline.
    expect(pbFlags([ex('Pull-Ups', 'pull_ups', [set(1, 5, 25, { completedAt: at(0) })])], history)['c-Pull-Ups']).toEqual([false]);
  });

  it('markPbs writes the flag, clears a stale one, and returns the same array when nothing changed', () => {
    const live = [ex('Bench Press', 'bench_press', [set(1, 5, 105, { completedAt: at(0) }), set(2, 5, 100, { completedAt: at(60), isPb: true })])];
    const marked = markPbs(live, history);
    expect(marked[0].sets.map(s => s.isPb ?? false)).toEqual([true, false]);
    expect(Object.keys(marked[0].sets[1])).not.toContain('isPb');
    expect(markPbs(marked, history)).toBe(marked);
  });
});

describe('reps left and suggestions (Task D)', () => {
  it('the scale: six keys, RPE = 10 − reps left, 5+ is RPE 5 exactly', () => {
    expect([0, 1, 2, 3, 4, 5].map(rpeOf)).toEqual([10, 9, 8, 7, 6, 5]);
    expect(rpeOf(9)).toBe(5);
    expect([0, 4, 5].map(rirLabel)).toEqual(['0', '4', '5+']);
    expect(TARGET_RANGES).toEqual({ main: { min: 2, max: 4 }, accessory: { min: 0, max: 2 } });
    expect(defaultStep('lbs')).toBe(5);
    expect(defaultStep('kg')).toBe(2.5);
    expect(defaultStep(null)).toBe(5);
  });

  it('lift class: the eight main lifts are catalog keys; everything else, and every custom exercise, is accessory', () => {
    expect(MAIN_LIFT_KEYS).toEqual(['squat', 'front_squat', 'deadlift', 'romanian_deadlift', 'bench_press', 'incline_bench_press', 'overhead_press', 'barbell_row']);
    for (const key of MAIN_LIFT_KEYS) expect(EXERCISE_MAP[key], key).toBeTruthy();
    expect(liftClassOf('bench_press')).toBe('main');
    expect(liftClassOf('bicep_curl')).toBe('accessory');
    expect(liftClassOf('my_own_lift')).toBe('accessory');
    expect(liftClassOf(null)).toBe('accessory');
  });

  // THE SPEC'S NINE WORKED EXAMPLES (D5), a 5 lb step. `rir: null` = "auto 0": reps were missed, no rating was asked for.
  const EXAMPLES: Array<[cls: 'main' | 'accessory', weight: number, target: number, logged: number, rir: number | null, percent: number, suggested: number]> = [
    ['main', 100, 5, 5, 3, 0, 100],
    ['main', 100, 5, 5, 5, 4, 105],
    ['main', 100, 5, 5, 1, -4, 95],
    ['main', 100, 5, 5, 0, -8, 90],
    ['main', 85, 8, 7, null, -12, 75],
    ['accessory', 40, 12, 11, null, -4, 40],
    ['accessory', 110, 10, 9, null, -4, 105],
    ['accessory', 25, 10, 8, null, -8, 25],
    ['accessory', 20, 10, 10, 3, 4, 20],
  ];
  it.each(EXAMPLES)('worked example: %s %d lb, target %d, logged %d, rating %s → %d%% → %d', (cls, weight, target, logged, rir, percent, suggested) => {
    const missedReps = missedRepsOf(target, logged);
    const out = suggest({ weight, step: 5, range: TARGET_RANGES[cls], rir, missedReps });
    expect(out.percent).toBe(percent);
    expect(out.weight).toBe(suggested);
  });

  it('the check from the study itself: target RPE 7 to 9, 5 planned, 4 done → down 8 %', () => {
    // RPE 7 to 9 = 1 to 3 reps left. A missed rep scores the set as RPE 10: one point above the range (4 %), plus 4 % for the rep.
    expect(adjustmentPercent({ range: { min: 1, max: 3 }, rir: null, missedReps: missedRepsOf(5, 4) })).toBe(-8);
  });

  it('the reason and the note; a rounded weight that equals the current one still says why', () => {
    expect(suggest({ weight: 100, step: 5, range: TARGET_RANGES.main, rir: 5 })).toEqual({ weight: 105, percent: 4, reason: '5+ left, up 4%', note: 'Suggested · up 4%' });
    expect(suggest({ weight: 100, step: 5, range: TARGET_RANGES.main, rir: 0 })).toMatchObject({ reason: '0 left, down 8%', note: 'Suggested · down 8%' });
    expect(suggest({ weight: 100, step: 5, range: TARGET_RANGES.main, rir: 3 })).toMatchObject({ reason: '3 left, hold', note: 'Suggested · hold' });
    expect(suggest({ weight: 20, step: 5, range: TARGET_RANGES.accessory, rir: 3 }).reason).toBe('3 left, up 4% rounds to 20');
    expect(suggest({ weight: 85, step: 5, range: TARGET_RANGES.main, rir: 4, missedReps: 1 }).reason).toBe('Missed 1, down 12%');
    // kg, a 2.5 step.
    expect(suggest({ weight: 60, step: 2.5, range: TARGET_RANGES.main, rir: 5 }).weight).toBe(62.5);
    // A rating past 5 never adds more than the 5+ step.
    expect(adjustmentPercent({ range: TARGET_RANGES.main, rir: 9 })).toBe(4);
    expect(targetLine(5, TARGET_RANGES.main)).toBe('5 reps · 2 to 4 left');
    expect(targetLine(null, TARGET_RANGES.accessory)).toBe('0 to 2 left');
    expect(previewReason(TARGET_RANGES.main, { rir: 5, percent: 4, weight: 105 })).toBe('Target 2 to 4 left · 5+ on last set, up 4% to 105');
    expect(previewReason(TARGET_RANGES.main, { rir: 3, percent: 0, weight: 100 })).toBe('Target 2 to 4 left · 3 on last set, hold at 100');
  });

  it('when no suggestion is made (D7)', () => {
    const on = { supervised: false, suggestionsEnabled: true, calibrated: true, isLift: true, reps: 5, rir: 3 as number | null, missedReps: 0 };
    expect(noSuggestionReason(on)).toBeNull();
    expect(noSuggestionReason({ ...on, supervised: true })).toBe('supervised');
    expect(noSuggestionReason({ ...on, suggestionsEnabled: false })).toBe('off');
    expect(noSuggestionReason({ ...on, calibrated: false })).toBe('uncalibrated');
    expect(noSuggestionReason({ ...on, isLift: false })).toBe('not_lift');
    expect(noSuggestionReason({ ...on, reps: 13 })).toBe('over12');
    expect(noSuggestionReason({ ...on, reps: 12 })).toBeNull();
    expect(noSuggestionReason({ ...on, rir: null })).toBe('unrated');
    expect(noSuggestionReason({ ...on, rir: null, missedReps: 1 })).toBeNull();
  });

  it('calibration: guessed = set 1 reps + reps left; pass at an error of 1 or less; 5+ cannot calibrate', () => {
    expect(calibrationResult(5, 2, 7)).toEqual({ guessed: 7, did: 7, error: 0, pass: true });
    expect(calibrationResult(5, 2, 8)).toEqual({ guessed: 7, did: 8, error: 1, pass: true });
    expect(calibrationResult(5, 2, 9)).toEqual({ guessed: 7, did: 9, error: 2, pass: false });
    expect(calibrationResult(5, 2, 5)).toMatchObject({ error: 2, pass: false });
    expect(calibrationResult(5, 5, 10)).toBeNull();
    expect(calibrationResult(13, 2, 15)).toBeNull();
    expect(missedRepsOf(null, 4)).toBe(0);
    expect(missedRepsOf(5, 6)).toBe(0);
  });
});
