import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  convertWeight,
  defaultStepFor,
  LBS_PER_KG,
  liftUnitOfStored,
  resolveLiftUnit,
  reunitText,
  sanitizeLiftUnit,
  setInUnit,
  shownUnit,
  shownVolume,
  shownWeight,
  stepForSet,
  stepInNewUnit,
  storedUnitOf,
  unitWord,
} from '../workouts/weight-unit';
import { WEIGHT_STEPS } from '../workouts/training-settings';
import { exerciseSummaryLine, formatSetLine, formatVolume, routineProgressText, toLbs } from '../workouts/summary';
import { lastLabel, type LastSet } from '../workouts/last-time';
import { loggedLiftUnit, type TrainingSession } from '../training/session-math';
import { buildStatsSummary } from '../sports/stats-summary';
import { DEPARTED_NULL_COLUMNS } from '../account-departure';
import { emptyEntrySet, type EntrySet } from '../workouts/entries';

// ONE unit for every lifted weight in Training (Tom, Dec 10 2026; migration 340).
// Stored sets are not rewritten; the screen converts, here and nowhere else.

const set = (patch: Partial<EntrySet>): EntrySet => ({ ...emptyEntrySet(1), ...patch });
const src = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('the lifting unit: the value', () => {
  it('is lb or kg, anything else is "not chosen"', () => {
    expect(sanitizeLiftUnit('lb')).toBe('lb');
    expect(sanitizeLiftUnit('kg')).toBe('kg');
    for (const junk of [null, undefined, '', 'lbs', 'KG', 'metric', 1, {}]) expect(sanitizeLiftUnit(junk)).toBeNull();
  });

  it('not chosen falls back to the unit the lifts were logged in', () => {
    expect(resolveLiftUnit(null, 'kg')).toBe('kg');
    expect(resolveLiftUnit('lb', 'kg')).toBe('lb');
    expect(resolveLiftUnit('junk', 'lb')).toBe('lb');
  });

  it('knows a set\'s stored spelling and the word on screen', () => {
    expect(liftUnitOfStored('kg')).toBe('kg');
    expect(liftUnitOfStored('lbs')).toBe('lb');
    expect(liftUnitOfStored(null)).toBe('lb');
    expect(storedUnitOf('lb')).toBe('lbs');
    expect(storedUnitOf('kg')).toBe('kg');
    expect(unitWord('lb')).toBe('lbs');
    expect(unitWord('kg')).toBe('kg');
  });

  it('uses the one conversion number the sums have always used', () => {
    expect(LBS_PER_KG).toBe(2.20462);
    expect(toLbs(100, 'kg')).toBeCloseTo(220.462, 6);
    expect(convertWeight(100, 'kg', 'lb')).toBeCloseTo(220.462, 6);
    expect(convertWeight(220.462, 'lb', 'kg')).toBeCloseTo(100, 6);
    expect(convertWeight(135, 'lb', 'lb')).toBe(135);
  });
});

describe('the lifting unit: a weight on screen', () => {
  it('is exactly what was typed in its own unit, one decimal when converted', () => {
    expect(shownWeight(102.5, 'kg')).toBe('102.5');
    expect(shownWeight(102.5, 'kg', 'kg')).toBe('102.5');
    expect(shownWeight(100, 'kg', 'lb')).toBe('220.5');
    expect(shownWeight(225, 'lbs', 'kg')).toBe('102.1');
    expect(shownWeight(45, null, 'kg')).toBe('20.4');
    expect(shownUnit('kg')).toBe('kg');
    expect(shownUnit('kg', 'lb')).toBe('lb');
    expect(shownUnit(null, null)).toBe('lb');
  });

  it('a total is a whole number with separators', () => {
    expect(shownVolume(12450)).toBe('12,450');
    expect(shownVolume(12450, 'kg')).toBe('5,647');
    expect(formatVolume(12450)).toBe('12,450 lbs');
    expect(formatVolume(12450, 'kg')).toBe('5,647 kg');
    expect(formatVolume(0, 'kg')).toBe('0 kg');
  });

  it('a set line reads in the reader\'s unit, or as logged when there is none', () => {
    const kg = set({ reps: 5, weight: 100, weightUnit: 'kg' });
    const lb = set({ reps: 5, weight: 225, weightUnit: 'lbs' });
    expect(formatSetLine(kg)).toBe('5 reps × 100 kg');
    expect(formatSetLine(kg, 'lb')).toBe('5 reps × 220.5 lbs');
    expect(formatSetLine(lb)).toBe('5 reps × 225 lbs');
    expect(formatSetLine(lb, 'kg')).toBe('5 reps × 102.1 kg');
    expect(formatSetLine(lb, null)).toBe('5 reps × 225 lbs');
  });

  it('an exercise\'s line and the routine\'s progress follow the unit', () => {
    const sets = [1, 2, 3].map(() => set({ reps: 5, weight: 100, weightUnit: 'kg', completedAt: '2026-12-10T10:00:00.000Z' }));
    const asLogged = exerciseSummaryLine(sets);
    expect(asLogged).toContain('100');
    expect(asLogged).toContain('kg');
    expect(exerciseSummaryLine(sets, 'lb')).toContain('220.5');
    expect(exerciseSummaryLine(sets, 'lb')).not.toContain('kg');
    expect(routineProgressText({ routine: 'Push day', diffLbs: 220 }, 'kg')).toBe('▲ 100 kg vs last Push day');
    expect(routineProgressText({ routine: 'Push day', diffLbs: -200 })).toBe('▼ 200 lbs vs last Push day');
  });

  it('"Last time" is said in the unit of the well', () => {
    const last: LastSet = { slot: 'w1', reps: 5, weight: 100, weightUnit: 'kg', durationSeconds: null };
    // lbs is the unmarked default; kg is written.
    expect(lastLabel(last)).toBe('Last 5 × 100 kg');
    expect(lastLabel(last, 'kg')).toBe('Last 5 × 100 kg');
    expect(lastLabel(last, 'lb')).toBe('Last 5 × 220.5');
    expect(lastLabel({ ...last, weight: 225, weightUnit: 'lbs' }, 'kg')).toBe('Last 5 × 102.1 kg');
  });
});

describe('the lifting unit: saved text is read through it, never rewritten', () => {
  it('converts a number followed by its unit', () => {
    expect(reunitText('Bench Press 185 lbs × 5', 'kg')).toBe('Bench Press 83.9 kg × 5');
    expect(reunitText('Squat 100 kg × 3', 'lb')).toBe('Squat 220.5 lbs × 3');
    expect(reunitText('225 lb', 'kg')).toBe('102.1 kg');
    expect(reunitText('12,450 lbs', 'kg')).toBe('5,647 kg');
    expect(reunitText('1500 lbs', 'kg')).toBe('680 kg');
  });

  it('leaves text already in the unit, text without one, and a reader with no choice', () => {
    expect(reunitText('Bench Press 185 lbs × 5', 'lb')).toBe('Bench Press 185 lbs × 5');
    expect(reunitText('Plank 2:00', 'kg')).toBe('Plank 2:00');
    expect(reunitText('12 reps', 'kg')).toBe('12 reps');
    expect(reunitText('5 kgs of fun', 'lb')).toBe('5 kgs of fun');
    expect(reunitText('Bench Press 185 lbs × 5')).toBe('Bench Press 185 lbs × 5');
    expect(reunitText('Bench Press 185 lbs × 5', null)).toBe('Bench Press 185 lbs × 5');
    expect(reunitText('', 'kg')).toBe('');
  });

  it('a grid tile\'s workout line and volume follow the unit', () => {
    const stats = { type: 'workout_session', top_line: 'Deadlift 300 lbs × 6', exercise_count: 2, total_sets: 6, total_volume_lbs: 12450 };
    const asSaved = buildStatsSummary({ statsData: stats });
    expect(asSaved?.primaryLine).toBe('Deadlift 300 lbs × 6');
    expect(asSaved?.secondaryLine).toContain('12,450 lbs');
    const kg = buildStatsSummary({ statsData: stats, liftUnit: 'kg' });
    expect(kg?.primaryLine).toBe('Deadlift 136.1 kg × 6');
    expect(kg?.secondaryLine).toContain('5,647 kg');
  });
});

// Dec 11 2026: the weight step ("Smallest weight change") is a number of the athlete's LIFTING unit. It used to be
// applied to every set whatever its unit, so a 10 lb step moved a kg set by 10 kg.
describe('the weight step has a unit: the athlete\'s lifting unit', () => {
  it('a set in the lifting unit moves by the step; a set in the other unit moves by that unit\'s default', () => {
    expect(stepForSet(10, 'lb', 'lbs')).toBe(10);
    expect(stepForSet(10, 'lb', null)).toBe(10); // no unit stored reads as lbs
    expect(stepForSet(10, 'lb', 'kg')).toBe(2.5);
    expect(stepForSet(1, 'kg', 'kg')).toBe(1);
    expect(stepForSet(1, 'kg', 'lbs')).toBe(5);
  });

  it('no step chosen is the default of the set\'s unit; no lifting unit chosen is the number in the set\'s unit, as before', () => {
    expect(stepForSet(null, 'lb', 'lbs')).toBe(5);
    expect(stepForSet(null, 'lb', 'kg')).toBe(2.5);
    expect(stepForSet(null, null, 'kg')).toBe(2.5);
    expect(stepForSet(10, null, 'lbs')).toBe(10);
    expect(stepForSet(10, null, 'kg')).toBe(10);
  });

  it('changing the lifting unit moves the step to the nearest step of the new unit, never the same number in another unit', () => {
    const steps = WEIGHT_STEPS;
    expect([1, 2.5, 5, 10].map(s => stepInNewUnit(s, 'lb', 'kg', steps))).toEqual([1, 1, 2.5, 5]);
    expect([1, 2.5, 5, 10].map(s => stepInNewUnit(s, 'kg', 'lb', steps))).toEqual([2.5, 5, 10, 10]);
    expect(stepInNewUnit(5, 'lb', 'lb', steps)).toBe(5);
  });

  it('the units route moves the step when the unit changes, and the settings name the unit on every option', () => {
    const route = src('src/app/api/settings/units/route.ts');
    expect(route).toMatch(/stepInNewUnit\(/);
    const setting = src('src/components/training/WeightSuggestionsSetting.tsx');
    expect(setting).toMatch(/\$\{step\} lb \/ \$\{step\} kg/);
    // Every place a step is applied to a set goes through stepForSet.
    expect(src('src/lib/workouts/live-rules.ts')).toMatch(/stepForSet\(ctx\.weightStep, ctx\.liftUnit \?\? null, s\.weightUnit\)/);
    expect(src('src/lib/workouts/routine-preview.ts')).toMatch(/stepForSet\(weightStep, liftUnit, unit\)/);
  });
});

describe('the lifting unit: a planned set at the start of a workout', () => {
  it('a weight in the other unit becomes the nearest weight that can be loaded', () => {
    const planned = { weight: 225, weightUnit: 'lbs' as const, suggestedWeight: 225 };
    expect(setInUnit(planned, 'kg', 2.5)).toEqual({ weight: 102.5, weightUnit: 'kg', suggestedWeight: 102.5 });
    expect(setInUnit({ weight: 100, weightUnit: 'kg' as const }, 'lb', 5)).toEqual({ weight: 220, weightUnit: 'lbs' });
    expect(setInUnit({ weight: 100, weightUnit: 'kg' as const }, 'lb', 0)).toEqual({ weight: 220.5, weightUnit: 'lbs' });
  });

  it('a weight already in the unit, and no weight, are left exactly as they are', () => {
    const same = { weight: 102.3, weightUnit: 'kg' as const };
    expect(setInUnit(same, 'kg', 2.5)).toBe(same);
    const lbs = { weight: 137, weightUnit: null };
    expect(setInUnit(lbs, 'lb', 5)).toBe(lbs);
    const none = { weight: null, weightUnit: null };
    expect(setInUnit(none, 'kg', 2.5)).toBe(none);
  });

  it('the default step is 5 lb / 2.5 kg', () => {
    expect(defaultStepFor('lb')).toBe(5);
    expect(defaultStepFor('kg')).toBe(2.5);
  });
});

describe('the lifting unit: not chosen', () => {
  const session = (patch: Partial<TrainingSession>): TrainingSession => ({ id: 'x', kind: 'workout', startedAt: '2026-12-01T10:00:00.000Z', seconds: 3600, volumeLbs: 1000, title: 'W', ...patch } as TrainingSession);

  it('the Overview reads in the unit most lifting workouts were logged in', () => {
    expect(loggedLiftUnit([])).toBe('lb');
    expect(loggedLiftUnit([session({ kg: true }), session({ kg: true }), session({})])).toBe('kg');
    expect(loggedLiftUnit([session({ kg: true }), session({})])).toBe('lb');
    // A workout with no weight and an activity say nothing about the unit.
    expect(loggedLiftUnit([session({ kg: true }), session({ volumeLbs: 0 }), session({ kind: 'activity' as TrainingSession['kind'], volumeLbs: 0 })])).toBe('kg');
  });
});

describe('the lifting unit: the account column', () => {
  it('is cleared when an account leaves and is never sent to a visitor', () => {
    expect(DEPARTED_NULL_COLUMNS).toContain('lift_unit');
    expect(src('src/app/api/profile/route.ts')).toMatch(/OWNER_ONLY_FIELDS[^;]*'lift_unit'/);
  });

  it('migration 340 allows only NULL, lb and kg and rewrites no set', () => {
    const sql = src('database/migrations/340_profiles_lift_unit.sql');
    expect(sql).toMatch(/lift_unit/);
    expect(sql).toMatch(/'lb'/);
    expect(sql).toMatch(/'kg'/);
    expect(sql).not.toMatch(/UPDATE\s+(public\.)?workout_sets/i);
  });

  it('every screen takes the unit from the one hook', () => {
    for (const file of [
      // The redesigned tab's screens (the old hero, exercise list and exercise window were removed in Task H, Dec 16 2026).
      'src/components/training/StrongestLifts.tsx',
      'src/components/training/WeeklyActivityOverlay.tsx',
      'src/components/training/ProgressView.tsx',
      'src/components/training/LiftCard.tsx',
      'src/components/training/TrainingMuscles.tsx',
      'src/components/training/TrainingCalendar.tsx',
      'src/components/training/WorkoutPage.tsx',
      'src/components/training/PinnedBests.tsx',
      'src/components/training/LiftUnitSetting.tsx',
      'src/components/workouts/WorkoutDetailItems.tsx',
      'src/components/workouts/WorkoutPostCard.tsx',
      'src/components/workouts/GroupDetailCard.tsx',
      'src/components/workouts/ExerciseCard.tsx',
      'src/components/workouts/RoutinePreviewScreen.tsx',
      'src/components/workouts/WorkoutEditorScreen.tsx',
      'src/components/posts/StatPlate.tsx',
    ]) {
      expect(src(file), file).toContain('useLiftUnit');
    }
  });
});
