import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { emptyEntrySet, type EntryExercise, type EntrySet } from '../workouts/entries';
import { applyEarlyScores, applyLiveRules, earlyScores, isLiftExercise, rangeOfExercise, type LiveRuleContext } from '../workouts/live-rules';
import { lastForSets, lastLabel, lastTimeByExercise } from '../workouts/last-time';
import { CANNOT_ENABLE_TEXT, cannotEnable, DEFAULT_TRAINING_SETTINGS, guardianAllows, settingsOfRow, validateSettingsPatch, WEIGHT_SUGGESTIONS_AUDIT_FIELD } from '../workouts/training-settings';
import { auditFieldLabel, auditValueLabel } from '../family/controls';
import { markSuggested, previewRows, startWithOptions, suggestedFill, suggestionFor, type RoutineSession } from '../workouts/routine-preview';
import { routineToEntries, type RoutineExercise, type WorkoutRoutine } from '../workouts/routines';

// The gym redesign, Tasks C and D (Dec 9 2026): what the app does to a live
// workout's sets as they are logged, "Last time", the settings, "Suggested".

const at = (s: number) => new Date(Date.UTC(2026, 11, 9, 10, 0, s)).toISOString();
const set = (n: number, reps: number | null, weight: number | null, extra: Partial<EntrySet> = {}): EntrySet => ({ ...emptyEntrySet(n), reps, weight, weightUnit: weight === null ? null : 'lbs', ...extra });
const ex = (name: string, key: string | null, sets: EntrySet[], category: EntryExercise['category'] = 'strength'): EntryExercise => ({ clientId: `c-${name}`, name, exerciseKey: key, category, notes: null, sets });
const ON: LiveRuleContext = { planned: false, isLift: true, range: { min: 2, max: 4 }, supervised: false, suggestionsEnabled: true, calibrated: true, weightStep: null };
const root = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

describe('the live rules (live-rules.ts)', () => {
  it('a lift is reps and a weight; a custom exercise is one unless it is cardio or mobility', () => {
    expect(isLiftExercise(ex('Bench Press', 'bench_press', []))).toBe(true);
    expect(isLiftExercise(ex('Pull-Ups', 'pull_ups', []))).toBe(false);
    expect(isLiftExercise(ex('Plank', 'plank', [], 'mobility'))).toBe(false);
    expect(isLiftExercise(ex('Run', 'run', [], 'cardio'))).toBe(false);
    expect(isLiftExercise(ex('Sled Push', null, [], 'other'))).toBe(true);
    expect(isLiftExercise(ex('My stretch', null, [], 'mobility'))).toBe(false);
    expect(rangeOfExercise(ex('Squat', 'squat', []))).toEqual({ min: 2, max: 4 });
    expect(rangeOfExercise(ex('Sled Push', null, []))).toEqual({ min: 0, max: 2 });
  });

  it('a rating puts the suggestion in the next unticked set; the reason is stored; nothing else moves', () => {
    const prev = ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0) }), set(2, 5, 100), set(3, 5, 100)]);
    const next = { ...prev, sets: [{ ...prev.sets[0], rir: 5 }, prev.sets[1], prev.sets[2]] };
    const out = applyLiveRules(prev, next, ON);
    expect(out.sets[1]).toMatchObject({ weight: 105, suggestedWeight: 105, suggestionReason: '5+ left, up 4%' });
    expect(out.sets[2]).toBe(prev.sets[2]);
    // Run again with nothing new: nothing is suggested twice.
    expect(applyLiveRules(out, out, ON)).toBe(out);
  });

  it('no suggestion in learning mode, for a supervised profile, over 12 reps, or unrated — the rating is still kept', () => {
    const prev = ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0) }), set(2, 5, 100)]);
    const rated = { ...prev, sets: [{ ...prev.sets[0], rir: 5 }, prev.sets[1]] };
    for (const ctx of [{ ...ON, suggestionsEnabled: false }, { ...ON, calibrated: false }, { ...ON, supervised: true }]) {
      const out = applyLiveRules(prev, rated, ctx);
      expect(out.sets[0].rir).toBe(5);
      expect(out.sets[1].suggestedWeight).toBeUndefined();
    }
    const high = ex('Bench Press', 'bench_press', [set(1, 15, 100, { completedAt: at(0) }), set(2, 15, 100)]);
    expect(applyLiveRules(high, { ...high, sets: [{ ...high.sets[0], rir: 5 }, high.sets[1]] }, ON).sets[1].suggestedWeight).toBeUndefined();
  });

  it('missed reps: scored as 0, never rated, tagged F, and the next set is suggested at once', () => {
    const prev = ex('Bench Press', 'bench_press', [set(1, 8, 85, { targetReps: 8 }), set(2, 8, 85, { targetReps: 8 })]);
    const next = { ...prev, sets: [{ ...prev.sets[0], reps: 7, completedAt: at(0), rir: 3 }, prev.sets[1]] };
    const out = applyLiveRules(prev, next, ON);
    expect(out.sets[0]).toMatchObject({ missedReps: 1, setType: 'failure' });
    expect(out.sets[0].rir).toBeUndefined();
    expect(out.sets[1]).toMatchObject({ weight: 75, suggestedWeight: 75, suggestionReason: 'Missed 1, down 12%' });
  });

  it('unticking a set clears its rating, its missed reps and its PB; typing over a suggested weight removes the suggestion', () => {
    const prev = ex('Bench Press', 'bench_press', [set(1, 4, 100, { completedAt: at(0), missedReps: 1, isPb: true, setType: 'failure', targetReps: 5 }), set(2, 5, 95, { suggestedWeight: 95, suggestionReason: 'x' })]);
    const unticked = applyLiveRules(prev, { ...prev, sets: [{ ...prev.sets[0], completedAt: null }, prev.sets[1]] }, ON);
    expect(Object.keys(unticked.sets[0])).not.toEqual(expect.arrayContaining(['rir', 'missedReps', 'isPb', 'setType']));
    const typed = applyLiveRules(prev, { ...prev, sets: [prev.sets[0], { ...prev.sets[1], weight: 110 }] }, ON);
    expect(typed.sets[1].suggestedWeight).toBeUndefined();
    expect(typed.sets[1].suggestionReason).toBeUndefined();
    expect(typed.sets[1].weight).toBe(110);
  });

  // Dec 11 2026: a suggestion has no unit of its own; it is in the unit the set was in when it was made.
  it('switching a suggested set to the other unit removes the suggestion: 105 kg is not the suggested 105 lb', () => {
    const prev = ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0), rir: 5 }), set(2, 5, 105, { suggestedWeight: 105, suggestionReason: '5+ left, up 4%' })]);
    const switched = applyLiveRules(prev, { ...prev, sets: [prev.sets[0], { ...prev.sets[1], weightUnit: 'kg' }] }, ON);
    expect(switched.sets[1].suggestedWeight).toBeUndefined();
    expect(switched.sets[1].suggestionReason).toBeUndefined();
    expect(switched.sets[1]).toMatchObject({ weight: 105, weightUnit: 'kg' });
    // Switched back, it is a typed weight like any other: the suggestion does not come back by itself.
    const back = applyLiveRules(switched, { ...switched, sets: [switched.sets[0], { ...switched.sets[1], weightUnit: 'lbs' }] }, ON);
    expect(back.sets[1].suggestedWeight).toBeUndefined();
    // Any other change to the set (its reps) leaves the suggestion alone.
    const reps = applyLiveRules(prev, { ...prev, sets: [prev.sets[0], { ...prev.sets[1], reps: 6 }] }, ON);
    expect(reps.sets[1]).toMatchObject({ suggestedWeight: 105, suggestionReason: '5+ left, up 4%' });
  });

  it('a calibration pair is rated but never suggested from or to; a non-lift is never rated', () => {
    const prev = ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0) }), set(2, 5, 100), set(3, 5, 100)]);
    const next = { ...prev, sets: [{ ...prev.sets[0], rir: 0 }, prev.sets[1], prev.sets[2]] };
    const out = applyLiveRules(prev, next, { ...ON, calibrating: [0, 1] });
    expect(out.sets[1].suggestedWeight).toBeUndefined();
    expect(out.sets[2].suggestedWeight).toBeUndefined();
    const hold = ex('Plank', 'plank', [{ ...emptyEntrySet(1), durationSeconds: 45, completedAt: at(0), rir: 2 }], 'mobility');
    expect(applyLiveRules(undefined, hold, { ...ON, isLift: false }).sets[0].rir).toBeUndefined();
  });

  // Dec 12 2026: the settings arrive a moment after a live workout opens; until then the rules run with suggestions off.
  describe('a set scored before the settings are read', () => {
    const OFF: LiveRuleContext = { ...ON, suggestionsEnabled: false, calibrated: false };
    const prev = ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0) }), set(2, 5, 100), set(3, 5, 100)]);
    const rated = applyLiveRules(prev, { ...prev, sets: [{ ...prev.sets[0], rir: 5 }, prev.sets[1], prev.sets[2]] }, OFF);
    const early = earlyScores(prev, rated, true);

    it('is remembered with the set its suggestion goes to, and gets the suggestion when the settings land', () => {
      expect(rated.sets[1].suggestedWeight).toBeUndefined();
      expect(early).toEqual([{ set: 0, next: 1, nextWeight: 100, nextUnit: 'lbs' }]);
      const out = applyEarlyScores(rated, early, ON);
      expect(out.sets[1]).toMatchObject({ weight: 105, weightUnit: 'lbs', suggestedWeight: 105, suggestionReason: '5+ left, up 4%' });
      expect(out.sets[0]).toBe(rated.sets[0]);
      expect(out.sets[2]).toBe(rated.sets[2]);
      // The same result as a rating made with the settings known.
      expect(out.sets[1]).toEqual(applyLiveRules(prev, { ...prev, sets: [{ ...prev.sets[0], rir: 5 }, prev.sets[1], prev.sets[2]] }, ON).sets[1]);
    });

    it('a set ticked short of its target is remembered too', () => {
      const p = ex('Bench Press', 'bench_press', [set(1, 8, 85, { targetReps: 8 }), set(2, 8, 85, { targetReps: 8 })]);
      const missed = applyLiveRules(p, { ...p, sets: [{ ...p.sets[0], reps: 7, completedAt: at(0) }, p.sets[1]] }, OFF);
      const e = earlyScores(p, missed, true);
      expect(e).toEqual([{ set: 0, next: 1, nextWeight: 85, nextUnit: 'lbs' }]);
      expect(applyEarlyScores(missed, e, ON).sets[1]).toMatchObject({ weight: 75, suggestedWeight: 75, suggestionReason: 'Missed 1, down 12%' });
    });

    it('nothing is placed when the athlete has moved on, or when suggestions do not apply', () => {
      const withSet = (i: number, patch: Partial<EntrySet>) => ({ ...rated, sets: rated.sets.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
      // Typed in the next set (weight or unit): the typed value wins.
      const typed = withSet(1, { weight: 110 });
      expect(applyEarlyScores(typed, early, ON)).toBe(typed);
      const unit = withSet(1, { weightUnit: 'kg' });
      expect(applyEarlyScores(unit, early, ON)).toBe(unit);
      // The next set was ticked: the next unticked set is another one now.
      const ticked = withSet(1, { completedAt: at(30) });
      expect(applyEarlyScores(ticked, early, ON)).toBe(ticked);
      // The scored set was unticked (the rules cleared its rating).
      const unticked = applyLiveRules(rated, withSet(0, { completedAt: null }), OFF);
      expect(applyEarlyScores(unticked, early, ON)).toBe(unticked);
      // Suggestions off, a supervised profile, a calibration pair, not a lift, nothing remembered.
      for (const ctx of [OFF, { ...ON, supervised: true }, { ...ON, calibrating: [0, 1] }, { ...ON, isLift: false }]) expect(applyEarlyScores(rated, early, ctx)).toBe(rated);
      expect(applyEarlyScores(rated, [], ON)).toBe(rated);
      // Nothing to remember: a plain edit, a non-lift, the last set, a calibration pair.
      expect(earlyScores(rated, rated, true)).toEqual([]);
      expect(earlyScores(prev, rated, false)).toEqual([]);
      expect(earlyScores(prev, rated, true, [0, 1])).toEqual([]);
      const last = ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0) })]);
      expect(earlyScores(last, { ...last, sets: [{ ...last.sets[0], rir: 5 }] }, true)).toEqual([]);
    });

    it('the screen keeps them until the settings are read, then places them once', () => {
      const screen = root('src/components/workouts/WorkoutEditorScreen.tsx');
      expect(screen).toMatch(/if \(!trainingRead\) \{\s*const early = earlyScores\(prev, patched, isLiftExercise\(patched\)/);
      expect(screen).toMatch(/setTraining\(data\.training\);\s*setTrainingRead\(true\);/);
      expect(screen).toMatch(/earlyScoresRef\.current = new Map\(\);[\s\S]{0,400}applyEarlyScores\(e, scores, \{/);
    });
  });

  it('the screen runs them for a live workout only, then the personal bests; a routine start tags its warm ups and carries the target', () => {
    const screen = root('src/components/workouts/WorkoutEditorScreen.tsx');
    expect(screen).toMatch(/if \(effectiveMode !== 'live'\) \{\s*mutate\(exercises\.map/);
    expect(screen).toMatch(/patched = applyLiveRules\(prev, patched, \{/);
    expect(screen).toMatch(/mutate\(liveHistory \? \[\.\.\.markPbs\(list, liveHistory\.marks\)\] : list\)/);
    // "Ticking a set never starts the rest timer" is unchanged: the only rest write on a tick is the one that CLEARS a running rest.
    expect(screen.match(/rest: REST_IDLE/g)?.length).toBeGreaterThan(0);
    expect(root('src/app/api/workouts/route.ts')).toMatch(/autoTagSets\(e\.sets, \{ planned: true \}\)/);
    const seeded = routineToEntries([{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 2, sets: [{ reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null }, { reps: null, weight: null, weightUnit: null, durationSeconds: null }] }], () => 'id');
    expect(seeded[0].sets[0].targetReps).toBe(5);
    expect(Object.keys(seeded[0].sets[1])).not.toContain('targetReps');
  });
});

describe('"Last time" (C1)', () => {
  const sessions = [
    { startedAt: '2026-12-01T10:00:00.000Z', exercises: [ex('Bench Press', 'bench_press', [set(1, 10, 45, { setType: 'warmup' }), set(2, 5, 95), set(3, 5, 95)])] },
    { startedAt: '2026-12-05T10:00:00.000Z', exercises: [ex('Bench Press', 'bench_press', [set(1, 5, 100, { rir: 3 }), set(2, 4, 100, { missedReps: 1 }), set(3, null, null)]), ex('Plank', 'plank', [{ ...emptyEntrySet(1), durationSeconds: 45 }], 'mobility'), ex('Pull-Ups', 'pull_ups', [set(1, 12, null)])] },
  ];
  const last = lastTimeByExercise(sessions);

  it('the newest session that had the exercise; only sets that carry something; by slot', () => {
    expect(last.bench_press.at).toBe('2026-12-05T10:00:00.000Z');
    expect(last.bench_press.sets).toEqual([
      { slot: '1', reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null, rir: 3 },
      { slot: '2', reps: 4, weight: 100, weightUnit: 'lbs', durationSeconds: null, missedReps: 1 },
    ]);
    // Today has a warm up first: the working sets still line up with last time's working sets.
    const today = [set(1, 10, 45, { setType: 'warmup' }), set(2, 5, 100), set(3, 5, 100), set(4, 5, 100)];
    expect(lastForSets(last.bench_press, today).map(l => lastLabel(l))).toEqual([null, 'Last 5 × 100', 'Last 4 × 100', null]);
    expect(lastForSets(undefined, today)).toEqual([null, null, null, null]);
  });

  it('the label: weight × reps, reps alone, a hold; kg is written', () => {
    expect(lastLabel(last.plank.sets[0])).toBe('Last 0:45');
    expect(lastLabel(last.pull_ups.sets[0])).toBe('Last 12');
    expect(lastLabel({ slot: '1', reps: 5, weight: 60, weightUnit: 'kg', durationSeconds: null })).toBe('Last 5 × 60 kg');
    expect(lastLabel(null)).toBeNull();
  });
});

describe('the reps-left settings (training_settings, 336)', () => {
  it('defaults: off, uncalibrated; a supervised profile reads as off whatever the row says', () => {
    expect(settingsOfRow(null, false)).toEqual(DEFAULT_TRAINING_SETTINGS);
    const row = { suggestions_enabled: true, rir_calibrated: true, rir_calibration_error: 1, rir_calibration_session: 's', weight_step: '2.5' };
    expect(settingsOfRow(row, false)).toEqual({ suggestionsEnabled: true, calibrated: true, calibrationError: 1, calibrationSession: 's', weightStep: 2.5, supervised: false, weightOnCharts: false });
    expect(settingsOfRow(row, true).suggestionsEnabled).toBe(false);
    // On without a passed calibration is not on.
    expect(settingsOfRow({ suggestions_enabled: true, rir_calibrated: false }, false).suggestionsEnabled).toBe(false);
    expect(cannotEnable(settingsOfRow(row, true))).toBe('supervised');
    expect(cannotEnable(settingsOfRow(null, false))).toBe('uncalibrated');
    expect(cannotEnable(settingsOfRow(row, false))).toBeNull();
  });

  it('a guardian can allow them for a supervised athlete (338, Tom Dec 10 2026): then the athlete is as an adult; taken back, off at once', () => {
    const calibrated = { suggestions_enabled: true, rir_calibrated: true };
    // Only a saved true allows; nothing saved, null and false all hold.
    for (const guardian_allows of [undefined, null, false]) {
      const held = settingsOfRow({ ...calibrated, guardian_allows }, true);
      expect(held).toMatchObject({ supervised: true, suggestionsEnabled: false, calibrated: true });
      expect(cannotEnable(held)).toBe('supervised');
    }
    expect(guardianAllows(null)).toBe(false);
    expect(guardianAllows({ guardian_allows: true })).toBe(true);
    // Allowed: not held; still needs the calibration, as an adult does.
    expect(cannotEnable(settingsOfRow({ guardian_allows: true }, true))).toBe('uncalibrated');
    expect(settingsOfRow({ ...calibrated, guardian_allows: true }, true)).toMatchObject({ supervised: false, suggestionsEnabled: true });
    expect(cannotEnable(settingsOfRow({ ...calibrated, guardian_allows: true }, true))).toBeNull();
    // The switch means nothing for a profile no guardian manages.
    expect(settingsOfRow({ ...calibrated, guardian_allows: false }, false)).toMatchObject({ supervised: false, suggestionsEnabled: true });
    expect(CANNOT_ENABLE_TEXT.supervised).toBe('Weight suggestions are off. A guardian can allow them in Controls.');
    expect(WEIGHT_SUGGESTIONS_AUDIT_FIELD).toBe('weight_suggestions');
    // The family's words for it: the feed and the athlete's notice.
    expect(auditFieldLabel('weight_suggestions')).toBe('weight suggestions');
    expect([auditValueLabel('weight_suggestions', 'on'), auditValueLabel('weight_suggestions', 'off')]).toEqual(['Allowed', 'Off']);
  });

  it('the guardian\'s switch — source pins: one writer, a full guardian only, its own change, the lock, the feed; the browser cannot write the table', () => {
    const server = fs.readFileSync(path.join(process.cwd(),'src/lib/workouts/training-settings-server.ts'), 'utf8');
    expect(server).toMatch(/const COLS = '[^']*guardian_allows'/);
    expect(server).toMatch(/export async function setGuardianAllows\(admin: Admin, actorId: string, profileId: string, allowed: boolean\)/);
    expect(server).toMatch(/writeTrainingSettings\(admin, profileId, \{ guardian_allows: allowed \}\)/);
    expect(server).toMatch(/return !error && guardianAllows\(row as TrainingSettingsRow \| null\);/);
    expect(server).toMatch(/field: WEIGHT_SUGGESTIONS_AUDIT_FIELD,/);
    const route = fs.readFileSync(path.join(process.cwd(),'src/app/api/guardian/athletes/[profileId]/controls/route.ts'), 'utf8');
    expect(route).toMatch(/requireProfileRole\(request, profileId, 'manage_privacy'\)/);
    expect(route).toMatch(/typeof body\.weightSuggestions !== 'boolean' \|\| body\.rows !== undefined \|\| body\.preset !== undefined/);
    expect(route.indexOf("requireProfileRole(request, profileId, 'manage_privacy')")).toBeLessThan(route.indexOf('body.weightSuggestions !== undefined'));
    expect(route).toMatch(/isLocked\(admin, profileId\)/);
    expect(route).toMatch(/setGuardianAllows\(admin, actor\.id, profileId, body\.weightSuggestions\)/);
    // The athlete's own route never writes the switch.
    const own = fs.readFileSync(path.join(process.cwd(),'src/app/api/settings/training/route.ts'), 'utf8');
    expect(own).not.toMatch(/guardian_allows|setGuardianAllows/);
    const sql = fs.readFileSync(path.join(process.cwd(),'database/migrations/338_guardian_weight_suggestions.sql'), 'utf8');
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS guardian_allows boolean NOT NULL DEFAULT false;/);
    expect(sql).not.toMatch(/GRANT [A-Z, ]+ ON TABLE public\.training_settings TO (anon|authenticated)/);
    // The quick sets do not carry it.
    const controls = fs.readFileSync(path.join(process.cwd(),'src/lib/family/controls.ts'), 'utf8');
    expect(controls).not.toMatch(/weightSuggestions|guardian_allows/);
  });

  it('what a PATCH may carry', () => {
    expect(validateSettingsPatch({ suggestionsEnabled: false })).toEqual({ ok: true, patch: { suggestionsEnabled: false } });
    expect(validateSettingsPatch({ weightStep: 2.5 })).toEqual({ ok: true, patch: { weightStep: 2.5 } });
    expect(validateSettingsPatch({ weightStep: null })).toEqual({ ok: true, patch: { weightStep: null } });
    for (const bad of [{}, null, { weightStep: 0 }, { weightStep: 500 }, { suggestionsEnabled: 'yes' }, { rir_calibrated: true }]) expect(validateSettingsPatch(bad).ok).toBe(false);
  });

  it('the table is the service role\'s only, and the route decides: a supervised profile and an uncalibrated account are refused', () => {
    const migration = root('database/migrations/336_workout_set_fields.sql');
    expect(migration).toMatch(/REVOKE ALL ON TABLE public\.training_settings FROM PUBLIC, anon, authenticated;/);
    const route = root('src/app/api/settings/training/route.ts');
    expect(route).toMatch(/getServerAuth\(request, \{ limit: 'settings-write' \}\)/);
    expect(route).toMatch(/if \(current\.supervised\) return NextResponse\.json\(\{ error: CANNOT_ENABLE_TEXT\.supervised \}, \{ status: 403/);
    expect(route).toMatch(/current\.calibrationSession === c\.sessionId/);
    expect(route).toMatch(/const why = cannotEnable\(current\);/);
    // The SERVER scores the calibration; the client's own verdict is never taken.
    expect(route).toMatch(/calibrationResult\(Number\(c\.set1Reps\), Number\(c\.rir\), Number\(c\.set2Reps\)\)/);
    expect(route).not.toMatch(/c\.pass|body\.pass/);
  });
});

describe('"Suggested" between sessions (D6, D9)', () => {
  const planned = (reps: number | null, weight: number | null) => ({ reps, weight, weightUnit: weight === null ? null : ('lbs' as const), durationSeconds: null });
  const bench: RoutineExercise = { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [planned(5, 100), planned(5, 100), planned(5, 100)] };
  const pulls: RoutineExercise = { name: 'Pull-Ups', exerciseKey: 'pull_ups', category: 'strength', notes: null, targetSets: 1, sets: [planned(8, null)] };
  const routine: WorkoutRoutine = { id: 'r', name: 'Push', weightsMode: 'weights', exercises: [bench, pulls], isFavourite: false, createdAt: 'a', updatedAt: 'b' };
  const last: RoutineSession = { id: 's', startedAt: '2026-12-05T10:00:00.000Z', exercises: [
    ex('Bench Press', 'bench_press', [set(1, 10, 45, { setType: 'warmup', completedAt: at(0) }), set(2, 5, 100, { completedAt: at(60), rir: 3 }), set(3, 5, 100, { completedAt: at(120), rir: 5 })]),
    ex('Pull-Ups', 'pull_ups', [set(1, 9, null, { completedAt: at(200) })]),
  ] };

  it('the option is offered only when suggestions are on: first for a routine with weights, last for one saved empty', () => {
    expect(startWithOptions('weights', true)).toEqual(['suggested', 'saved', 'last', 'empty']);
    expect(startWithOptions('empty', true)).toEqual(['empty', 'last', 'suggested']);
    expect(startWithOptions('weights')).toEqual(['saved', 'last', 'empty']);
  });

  it('rules 1 to 6 on the last RATED set of the exercise in the previous workout', () => {
    expect(suggestionFor(bench, last)).toEqual({ from: 100, unit: 'lbs', weight: 105, percent: 4, rir: 5, missedReps: 0, reason: '5+ left, up 4%' });
    expect(suggestionFor(pulls, last)).toBeNull(); // bodyweight
    expect(suggestionFor(bench, undefined)).toBeNull();
    expect(suggestionFor(bench, { ...last, exercises: [ex('Bench Press', 'bench_press', [set(1, 5, 100, { completedAt: at(0) })])] })).toBeNull(); // nothing rated
    expect(suggestionFor(bench, last, 10)?.weight).toBe(100); // a 10 lb step: 104 rounds to 100
  });

  it('the fill: last time\'s sets with the working sets at the suggested weight; the warm up keeps its weight; the rest are "Last"', () => {
    const out = suggestedFill(routine.exercises, last);
    expect(out.exercises[0].sets).toEqual([planned(10, 45), planned(5, 105), planned(5, 105)]);
    expect(out.exercises[1].sets).toEqual([planned(9, null)]);
    expect(out.notes.map(n => n?.weight ?? null)).toEqual([105, null]);
    // No session: the saved routine, nothing suggested.
    expect(suggestedFill(routine.exercises, undefined)).toEqual({ exercises: routine.exercises, notes: [null, null] });
  });

  it('the preview: Start shows the suggested weight, the open row the ratings and the reason line', () => {
    const rows = previewRows(routine, [last], 'suggested');
    expect(rows[0].start).toBe('105');
    expect(rows[0].lastSets).toEqual(['10 × 45', '5 × 100 · 3 left', '5 × 100 · 5+ left']);
    expect(rows[0].reason).toBe('Target 2 to 4 left · 5+ on last set, up 4% to 105');
    expect(rows[1].start).toBe('9');
    expect(rows[1].reason).toBeUndefined();
    expect(previewRows(routine, [last], 'saved')[0].start).toBe('100');
  });

  // Dec 11 2026: the 70 % warm-up cutoff compares in ONE unit. The sets of one
  // exercise can be logged in both (the unit key on each set); comparing the
  // raw numbers raised a 95 lb warm up to 105 kg and left a 100 kg working
  // set behind a 225 lb one.
  describe('lb and kg sets in one exercise', () => {
    const kg = (reps: number, weight: number) => ({ reps, weight, weightUnit: 'kg' as const, durationSeconds: null });
    const sessionOf = (sets: EntrySet[]): RoutineSession => ({ id: 'm', startedAt: '2026-12-06T10:00:00.000Z', exercises: [ex('Bench Press', 'bench_press', sets)] });

    it('a 95 lb warm up under a 100 kg rated set (43 %) keeps its weight and its unit', () => {
      const mixed = sessionOf([set(1, 8, 95, { completedAt: at(0) }), set(2, 5, 100, { weightUnit: 'kg', completedAt: at(60), rir: 3 }), set(3, 5, 100, { weightUnit: 'kg', completedAt: at(120), rir: 5 })]);
      expect(suggestionFor(bench, mixed)).toMatchObject({ from: 100, unit: 'kg', weight: 105 });
      expect(suggestedFill([bench], mixed).exercises[0].sets).toEqual([planned(8, 95), kg(5, 105), kg(5, 105)]);
    });

    it('a 100 kg working set beside a 225 lb rated set (98 %) moves to the suggested weight', () => {
      const mixed = sessionOf([set(1, 5, 20, { weightUnit: 'kg', completedAt: at(0) }), set(2, 5, 100, { weightUnit: 'kg', completedAt: at(60) }), set(3, 5, 225, { completedAt: at(120), rir: 5 })]);
      expect(suggestionFor(bench, mixed)).toMatchObject({ from: 225, unit: 'lbs', weight: 235 });
      // 20 kg is 44 lb, under 70 % of 225 lb: a warm up, kept as logged.
      expect(suggestedFill([bench], mixed).exercises[0].sets).toEqual([kg(5, 20), planned(5, 235), planned(5, 235)]);
    });

    it('the line is 70 % in pounds on both sides: 72 kg (158.7 lb) is a working set beside 225 lb, 71 kg (156.5 lb) is not', () => {
      const at72 = sessionOf([set(1, 5, 72, { weightUnit: 'kg', completedAt: at(0) }), set(2, 5, 225, { completedAt: at(60), rir: 5 })]);
      expect(suggestedFill([bench], at72).exercises[0].sets!.slice(0, 2)).toEqual([planned(5, 235), planned(5, 235)]);
      const at71 = sessionOf([set(1, 5, 71, { weightUnit: 'kg', completedAt: at(0) }), set(2, 5, 225, { completedAt: at(60), rir: 5 })]);
      expect(suggestedFill([bench], at71).exercises[0].sets!.slice(0, 2)).toEqual([kg(5, 71), planned(5, 235)]);
    });

    it('the suggested mark goes on the sets at the suggested weight IN ITS UNIT: a 68 lb warm up is not the suggested 68 kg', () => {
      const note = { from: 100, unit: 'kg' as const, weight: 68, percent: -32, rir: null, missedReps: 6, reason: 'Missed 6, down 32%' };
      const sets = [set(1, 8, 68), set(2, 5, 68, { weightUnit: 'kg' }), set(3, 5, 68, { weightUnit: 'kg' })];
      const marked = markSuggested(sets, note);
      expect(marked[0].suggestedWeight).toBeUndefined();
      expect(marked[1]).toMatchObject({ suggestedWeight: 68, suggestionReason: 'Missed 6, down 32%' });
      expect(marked[2]).toMatchObject({ suggestedWeight: 68, suggestionReason: 'Missed 6, down 32%' });
      expect(markSuggested(sets, null)).toBe(sets);
      // The route marks through this one function.
      expect(root('src/app/api/workouts/route.ts')).toMatch(/markSuggested\(e\.sets, suggestionNotes\[i\]/);
    });

    it('the preview row with both units and no unit chosen: every weight says its unit, the label is "Top weight", the reason names the unit', () => {
      const mixed = sessionOf([set(1, 8, 95, { completedAt: at(0) }), set(2, 5, 100, { weightUnit: 'kg', completedAt: at(60), rir: 3 }), set(3, 5, 100, { weightUnit: 'kg', completedAt: at(120), rir: 5 })]);
      const row = previewRows({ ...routine, exercises: [bench] }, [mixed], 'suggested')[0];
      expect(row.lastSets).toEqual(['8 × 95 lbs', '5 × 100 kg · 3 left', '5 × 100 kg · 5+ left']);
      expect(row.historyLabel).toBe('Top weight');
      expect(row.history.map(h => h.text)).toEqual(['100 kg']);
      expect(row.start).toBe('105 kg');
      expect(row.last).toBe('100 kg');
      expect(row.reason).toBe('Target 2 to 4 left · 5+ on last set, up 4% to 105 kg');
      // A unit chosen: everything is in it, as before.
      const inKg = previewRows({ ...routine, exercises: [bench] }, [mixed], 'suggested', null, 'kg')[0];
      expect(inKg.historyLabel).toBe('Top kg');
      expect(inKg.reason).toBe('Target 2 to 4 left · 5+ on last set, up 4% to 105 kg');
      // One unit only, nothing chosen: lbs still carries no suffix (the label says it), kg always does.
      expect(previewRows(routine, [last], 'suggested')[0]).toMatchObject({ historyLabel: 'Top lbs', reason: 'Target 2 to 4 left · 5+ on last set, up 4% to 105', lastSets: ['10 × 45', '5 × 100 · 3 left', '5 × 100 · 5+ left'] });
    });

    it('the session it read is not changed', () => {
      const mixed = sessionOf([set(1, 8, 95, { completedAt: at(0) }), set(2, 5, 100, { weightUnit: 'kg', completedAt: at(60), rir: 5 })]);
      const before = JSON.stringify(mixed);
      suggestedFill([bench], mixed);
      previewRows({ ...routine, exercises: [bench] }, [mixed], 'suggested');
      expect(JSON.stringify(mixed)).toBe(before);
    });
  });
});
