/**
 * Reps left (RIR) and weight suggestions (the gym redesign, Task D — Dec 9
 * 2026). Pure, zero imports. The rules follow published research; where a rule
 * is a product decision and not from a study it says PRODUCT DECISION.
 *
 * Sources (names only): Zourdos et al. 2016 (the reps-in-reserve RPE scale);
 * Helms, Cronin, Storey, Zourdos 2016 (scale table, target ranges, accuracy
 * cautions, the calibration test); Helms et al. 2018 (2 % per half RPE point,
 * 4 % per missed rep); Halperin et al. 2022 (accuracy of predicting reps to
 * failure — much worse above 12 reps, about one rep off on average).
 *
 * THE SCALE. Six keys: 0, 1, 2, 3, 4, 5+, stored as rir 0–5 where 5 means
 * "5 or more". RPE = 10 − rir: 10, 9, 8, 7, 6, 5. No half points (the
 * published Table 1 has none).
 */

export const RIR_KEYS = [0, 1, 2, 3, 4, 5] as const;
export type Rir = (typeof RIR_KEYS)[number];

/** "0" … "4", "5+". */
export const rirLabel = (rir: number): string => (rir >= 5 ? '5+' : String(rir));
/** RPE = 10 − reps left; 5+ is RPE 5 exactly, never lower (rule 6). */
export const rpeOf = (rir: number): number => 10 - Math.min(5, Math.max(0, rir));

export type LiftClass = 'main' | 'accessory';

/**
 * PRODUCT DECISION: which catalog lifts are "main". Everything else, and every
 * custom exercise, is accessory. (Catalog keys of workout-config.ts.)
 */
export const MAIN_LIFT_KEYS: readonly string[] = ['squat', 'front_squat', 'deadlift', 'romanian_deadlift', 'bench_press', 'incline_bench_press', 'overhead_press', 'barbell_row'];

export function liftClassOf(exerciseRef: string | null | undefined): LiftClass {
  return exerciseRef && MAIN_LIFT_KEYS.includes(exerciseRef) ? 'main' : 'accessory';
}

export interface RirRange {
  min: number;
  max: number;
}

/** Target reps left (Helms 2016). PRODUCT DECISION: two fixed ranges; the 2018 trial moved its range week by week, this does not. */
export const TARGET_RANGES: Record<LiftClass, RirRange> = {
  main: { min: 2, max: 4 }, // RPE 6 to 8
  accessory: { min: 0, max: 2 }, // RPE 8 to 10
};

/** Percent of load per whole RPE point outside the range, and per missed rep (Helms 2018: 2 % per half point). */
export const PERCENT_PER_POINT = 4;
/** No suggestion for a set over this many reps (Halperin 2022). */
export const MAX_SUGGESTION_REPS = 12;
/** A calibration passes at this error or less. PRODUCT DECISION: the paper gives no pass mark; one rep is the average error in Halperin 2022. */
export const CALIBRATION_PASS_ERROR = 1;

/** The smallest change the athlete can load. PRODUCT DECISION: 5 lb, 2.5 kg. */
export function defaultStep(unit: 'lbs' | 'kg' | null | undefined): number {
  return unit === 'kg' ? 2.5 : 5;
}

/** Rule 3: reps short of the routine's target for the set. 0 when there is no target or it was met. */
export function missedRepsOf(targetReps: number | null | undefined, reps: number | null | undefined): number {
  if (typeof targetReps !== 'number' || targetReps <= 0 || typeof reps !== 'number' || reps < 0) return 0;
  return Math.max(0, targetReps - reps);
}

/**
 * Rules 1–4: the change in load, in percent (negative = down).
 *  1. inside the target range: 0;
 *  2. outside: 4 % per whole point — fewer reps left than the target is too
 *     hard (down), more is too easy (up);
 *  3. missed reps: the set is scored as 0 reps left (RPE 10) whatever was
 *     tapped, and a further 4 % comes off per missed rep;
 *  4. the two are added.
 */
export function adjustmentPercent(input: { range: RirRange; rir: number | null; missedReps?: number }): number {
  const missed = Math.max(0, input.missedReps ?? 0);
  const rir = missed > 0 ? 0 : input.rir;
  if (rir === null) return 0;
  const r = Math.min(5, Math.max(0, rir));
  let percent = 0;
  if (r < input.range.min) percent -= (input.range.min - r) * PERCENT_PER_POINT;
  else if (r > input.range.max) percent += (r - input.range.max) * PERCENT_PER_POINT;
  return percent - missed * PERCENT_PER_POINT;
}

/** Rule 5: to the nearest step. PRODUCT DECISION: rounding is not from the study. */
export function roundToStep(weight: number, step: number): number {
  if (!(step > 0)) return weight;
  return Math.round((Math.round(weight / step) * step) * 100) / 100;
}

const direction = (percent: number): string => (percent > 0 ? `up ${percent}%` : percent < 0 ? `down ${Math.abs(percent)}%` : 'hold');

export interface Suggestion {
  weight: number;
  percent: number;
  /** Stored on the set: "5+ left, up 4%", "Missed 1, down 12%", "3 left, hold", "1 left, down 4% rounds to 20". */
  reason: string;
  /** Under the row: "Suggested · up 4%", "Suggested · down 8%", "Suggested · hold". */
  note: string;
}

/** Rules 1–6 for one rated (or missed) set: the weight to put in the next well. */
export function suggest(input: { weight: number; step: number; range: RirRange; rir: number | null; missedReps?: number }): Suggestion {
  const missed = Math.max(0, input.missedReps ?? 0);
  const percent = adjustmentPercent(input);
  const weight = roundToStep(input.weight * (1 + percent / 100), input.step);
  const what = missed > 0 ? `Missed ${missed}` : `${rirLabel(input.rir ?? 0)} left`;
  // The rounded weight can equal the current one: the reason is still kept and shown.
  const rounds = percent !== 0 && weight === input.weight ? ` rounds to ${weight}` : '';
  return { weight, percent, reason: `${what}, ${direction(percent)}${rounds}`, note: `Suggested · ${direction(percent)}` };
}

export type NoSuggestion = 'supervised' | 'off' | 'uncalibrated' | 'not_lift' | 'over12' | 'unrated';

export interface SuggestionGate {
  /** A supervised child profile: suggestions and calibration are off and the child cannot turn them on (PRODUCT DECISION). */
  supervised: boolean;
  suggestionsEnabled: boolean;
  calibrated: boolean;
  /** A lift: reps and a weight. Bodyweight work, holds, cardio and mobility are not. */
  isLift: boolean;
  reps: number | null;
  rir: number | null;
  missedReps: number;
}

/** D7: why no suggestion is made, or null when one is. Ratings are collected either way. */
export function noSuggestionReason(g: SuggestionGate): NoSuggestion | null {
  if (g.supervised) return 'supervised';
  if (!g.suggestionsEnabled) return 'off';
  if (!g.calibrated) return 'uncalibrated';
  if (!g.isLift) return 'not_lift';
  if ((g.reps ?? 0) > MAX_SUGGESTION_REPS) return 'over12';
  if (g.rir === null && g.missedReps <= 0) return 'unrated';
  return null;
}

export const OVER_12_NOTE = 'Over 12 reps, no suggestion';

/** Under a lift's name: "5 reps · 2 to 4 left". Without a target: "2 to 4 left". */
export function targetLine(targetReps: number | null | undefined, range: RirRange): string {
  const left = `${range.min} to ${range.max} left`;
  return typeof targetReps === 'number' && targetReps > 0 ? `${targetReps} ${targetReps === 1 ? 'rep' : 'reps'} · ${left}` : left;
}

/**
 * The routine preview's reason line: "Target 2 to 4 left · 5+ on last set, up 4% to 105". `unitWord` is said after the
 * weight when the row's weights carry their unit ("to 105 kg"); lbs alone carries none, as everywhere on that screen.
 */
export function previewReason(range: RirRange, s: { rir: number | null; missedReps?: number; percent: number; weight: number }, unitWord = ''): string {
  const missed = Math.max(0, s.missedReps ?? 0);
  const what = missed > 0 ? `missed ${missed} on last set` : `${rirLabel(s.rir ?? 0)} on last set`;
  const weight = unitWord ? `${s.weight} ${unitWord}` : String(s.weight);
  const move = s.percent === 0 ? `hold at ${weight}` : `${direction(s.percent)} to ${weight}`;
  return `Target ${range.min} to ${range.max} left · ${what}, ${move}`;
}

export interface CalibrationResult {
  guessed: number;
  did: number;
  error: number;
  pass: boolean;
}

/**
 * The calibration test (Helms 2016): rate a set short of failure, then take
 * the same load to failure. guessed = set 1 reps + reps left; did = set 2
 * reps; error = |did − guessed|. Null when it cannot be scored: 5+ cannot
 * calibrate (ask for a heavier set), and neither can a set over 12 reps.
 */
export function calibrationResult(set1Reps: number, rir: number, set2Reps: number): CalibrationResult | null {
  if (!Number.isInteger(rir) || rir < 0 || rir > 4) return null;
  if (!(set1Reps >= 1) || set1Reps > MAX_SUGGESTION_REPS || !(set2Reps >= 0)) return null;
  const guessed = set1Reps + rir;
  const error = Math.abs(set2Reps - guessed);
  return { guessed, did: set2Reps, error, pass: error <= CALIBRATION_PASS_ERROR };
}

/** The note under a ticked set: "3 left". */
export const ratedNote = (rir: number): string => `${rirLabel(rir)} left`;
/** "Missed 1". */
export const missedNote = (missed: number): string => `Missed ${missed}`;
