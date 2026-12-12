/**
 * The routine preview's rules (Tom's gym redesign, Task B3, Dec 9 2026) — pure.
 *
 * The screen reads ONE payload (the routine and its last six finished
 * workouts, newest first — workout_sessions.routine_id, 335) and everything on
 * it is derived here: the volume per session and the change against the one
 * before, each exercise's Start and Last value, what "Update routine" would
 * change, and what "Start with" fills the wells with.
 *
 * "Start with" only fills ONE workout. The saved routine changes only through
 * applyLastToRoutine ("Update routine"), and that is undoable because the
 * screen keeps the routine it replaced.
 */

import { EXERCISE_MAP, exerciseRefOf } from '@/lib/workout-config';
import type { EntryExercise } from './entries';
import { EMPTY_ROUTINE_SET, MAX_ROUTINE_EXERCISES, MAX_TARGET_SETS, fitRoutineSets, stripRoutineWeights, type RoutineExercise, type RoutineSet, type WorkoutRoutine } from './routines';
import { computeSummary, formatElapsed, setHasData, toLbs } from './summary';
import { isLiftExercise, rangeOfExercise } from './live-rules';
import { MAX_SUGGESTION_REPS, missedNote, previewReason, ratedNote, suggest } from './rir';
import { defaultStepFor, setInUnit, shownUnit, shownVolume, shownWeight, stepForSet, storedUnitOf, type LiftUnit } from './weight-unit';

/** One finished workout that was started from the routine. */
export interface RoutineSession {
  id: string;
  startedAt: string;
  exercises: EntryExercise[];
}

/** How many sessions the preview reads and draws. */
export const PREVIEW_SESSIONS = 6;

/** What the wells start with. `saved` / `empty` are the routine's own (routines.ts RoutineFill); `last` is the previous session's sets. */
export type StartWith = 'saved' | 'last' | 'empty' | 'suggested';

/**
 * The choices in order, by how the routine was saved (B3): the first is the
 * default. Task D adds "Suggested" when the athlete's suggestions are on:
 * first (the default) for a routine saved with weights, last for one saved
 * empty (Empty stays its default).
 */
export function startWithOptions(mode: WorkoutRoutine['weightsMode'], suggestions = false): StartWith[] {
  if (mode === 'weights') return suggestions ? ['suggested', 'saved', 'last', 'empty'] : ['saved', 'last', 'empty'];
  return suggestions ? ['empty', 'last', 'suggested'] : ['empty', 'last'];
}

export const START_WITH_LABELS: Record<StartWith, string> = { saved: 'Saved', last: 'Last', empty: 'Empty', suggested: 'Suggested' };

/** "Dec 5" — the short day a bar, a tile and the volume label carry. */
export function shortDay(iso: string, locale?: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale ?? 'en-US', { month: 'short', day: 'numeric' });
}

/** The line a start-screen tile carries (B2): "Last Dec 5", or that it has not been done. */
export function lastDoneLabel(lastDoneAt: string | null | undefined): string {
  const day = lastDoneAt ? shortDay(lastDoneAt) : '';
  return day ? `Last ${day}` : 'Not done yet';
}

/** "5 exercises". */
export function exerciseCountLabel(n: number): string {
  return `${n} ${n === 1 ? 'exercise' : 'exercises'}`;
}

// ── What an exercise is measured in ─────────────────────────────────────────

export type ValueKind = 'weight' | 'reps' | 'hold' | 'none';

type AnySet = Pick<RoutineSet, 'reps' | 'weight' | 'weightUnit' | 'durationSeconds'>;

/** Weighted lifts read their top weight, bodyweight their top reps, holds their best time; cardio has no one number. */
export function valueKindOf(exerciseKey: string | null, sets: AnySet[]): ValueKind {
  const mode = exerciseKey ? EXERCISE_MAP[exerciseKey]?.inputMode : undefined;
  if (mode === 'reps_weight') return 'weight';
  if (mode === 'reps_only') return 'reps';
  if (mode === 'duration') return EXERCISE_MAP[exerciseKey!]?.category === 'cardio' ? 'none' : 'hold';
  if (mode === 'distance_duration') return 'none';
  // A custom exercise: what its sets carry decides.
  if (sets.some(s => (s.weight ?? 0) > 0)) return 'weight';
  if (sets.some(s => (s.reps ?? 0) > 0)) return 'reps';
  if (sets.some(s => (s.durationSeconds ?? 0) > 0)) return 'hold';
  return 'weight';
}

export interface TopValue {
  /** The number compared across sessions: lbs for a weight, reps, or seconds. 0 = nothing logged. */
  amount: number;
  /** As written: "105", "105 kg" (lbs carries no suffix — the column label does), "12", "0:45"; "—" when nothing. */
  text: string;
}

const NO_VALUE: TopValue = { amount: 0, text: '—' };

// In the reader's lifting unit when one is given, else as logged. lbs carries no suffix, kg does. `sayLbs`: the row holds
// both units and no unit is chosen (bothUnits below), so lbs says its unit too: a bare number would read as either.
const weightText = (weight: number, stored: 'lbs' | 'kg' | null, unit?: LiftUnit | null, sayLbs = false) => {
  const shown = shownUnit(stored, unit);
  return `${shownWeight(weight, stored, unit)}${shown === 'kg' ? ' kg' : sayLbs ? ' lbs' : ''}`;
};

/** Weights in lb AND in kg among these sets. Only matters while no lifting unit is chosen: a chosen unit converts them all. */
export function bothUnits(sets: AnySet[]): boolean {
  const weighted = sets.filter(s => (s.weight ?? 0) > 0);
  return weighted.some(s => s.weightUnit === 'kg') && weighted.some(s => s.weightUnit !== 'kg');
}

/** The top value of a list of sets in the exercise's kind. */
export function topValue(kind: ValueKind, sets: AnySet[], unit?: LiftUnit | null, sayLbs = false): TopValue {
  let best: TopValue = NO_VALUE;
  for (const s of sets) {
    if (kind === 'weight' && (s.weight ?? 0) > 0) {
      const lbs = toLbs(s.weight!, s.weightUnit);
      if (lbs > best.amount) best = { amount: lbs, text: weightText(s.weight!, s.weightUnit, unit, sayLbs) };
    } else if (kind === 'reps' && (s.reps ?? 0) > best.amount) {
      best = { amount: s.reps!, text: String(s.reps) };
    } else if (kind === 'hold' && (s.durationSeconds ?? 0) > best.amount) {
      best = { amount: s.durationSeconds!, text: formatElapsed(s.durationSeconds!) };
    }
  }
  return best;
}

/** The history line's label (B3): what the six small bars count. `both`: lb and kg weights in the row, each bar says its own unit. */
export function historyLabel(kind: ValueKind, unit: 'lbs' | 'kg' | 'both'): string {
  return kind === 'reps' ? 'Top reps' : kind === 'hold' ? 'Best sec' : unit === 'both' ? 'Top weight' : `Top ${unit}`;
}

/** One set as a chip: "5 × 105", "12", "0:45". Null when the set carries nothing. */
export function setChip(s: AnySet, unit?: LiftUnit | null, sayLbs = false): string | null {
  if ((s.durationSeconds ?? 0) > 0 && !((s.reps ?? 0) > 0)) return formatElapsed(s.durationSeconds!);
  if ((s.reps ?? 0) > 0 && (s.weight ?? 0) > 0) return `${s.reps} × ${weightText(s.weight!, s.weightUnit, unit, sayLbs)}`;
  if ((s.reps ?? 0) > 0) return String(s.reps);
  if ((s.weight ?? 0) > 0) return weightText(s.weight!, s.weightUnit, unit, sayLbs);
  return null;
}

/** "3 × 5" when every planned set has the same reps, "3 × 0:45" for equal holds, otherwise "3 sets". */
export function schemeOf(targetSets: number, sets: AnySet[]): string {
  const reps = sets.map(s => s.reps ?? 0);
  if (reps.length > 0 && reps[0] > 0 && reps.every(r => r === reps[0])) return `${targetSets} × ${reps[0]}`;
  const holds = sets.map(s => s.durationSeconds ?? 0);
  if (holds.length > 0 && holds[0] > 0 && holds.every(h => h === holds[0])) return `${targetSets} × ${formatElapsed(holds[0])}`;
  return `${targetSets} ${targetSets === 1 ? 'set' : 'sets'}`;
}

// ── Volume: the progress block ──────────────────────────────────────────────

export interface VolumeBar {
  id: string;
  startedAt: string;
  day: string;
  volumeLbs: number;
  /** 0–1 of the tallest bar (a session with no volume still gets a sliver in the UI). */
  frac: number;
}

/** The bars, OLDEST first (left to right), from sessions given newest first. */
export function volumeBars(sessions: RoutineSession[]): VolumeBar[] {
  const recent = sessions.slice(0, PREVIEW_SESSIONS);
  const volumes = recent.map(s => computeSummary(s.exercises).totalVolumeLbs);
  const max = Math.max(0, ...volumes);
  return recent
    .map((s, i) => ({ id: s.id, startedAt: s.startedAt, day: shortDay(s.startedAt), volumeLbs: volumes[i], frac: max > 0 ? volumes[i] / max : 0 }))
    .reverse();
}

export type VolumeChange = { kind: 'first' } | { kind: 'same' } | { kind: 'up' | 'down'; diff: number };

/** The selected session against the one before it. */
export function volumeChange(bars: VolumeBar[], selectedId: string): VolumeChange {
  const i = bars.findIndex(b => b.id === selectedId);
  if (i <= 0) return { kind: 'first' };
  const diff = Math.round(bars[i].volumeLbs - bars[i - 1].volumeLbs);
  return diff === 0 ? { kind: 'same' } : { kind: diff > 0 ? 'up' : 'down', diff: Math.abs(diff) };
}

export function volumeChangeText(change: VolumeChange, unit: LiftUnit = 'lb'): string {
  if (change.kind === 'first') return 'First session';
  if (change.kind === 'same') return 'Same as previous';
  // The difference is in pounds; it is said in the reader's lifting unit.
  return `${change.kind === 'up' ? '▲' : '▼'} ${shownVolume(change.diff, unit)} vs previous`;
}

// ── The exercise list ───────────────────────────────────────────────────────

const refOf = (e: { exerciseKey: string | null; name: string }) => exerciseRefOf(e.exerciseKey, e.name);

/** A session's sets for one exercise, as planned sets (only the sets that carry something). */
function sessionSets(exercise: EntryExercise | undefined): RoutineSet[] {
  if (!exercise) return [];
  return exercise.sets.filter(setHasData).map(s => {
    const weight = (s.weight ?? 0) > 0 ? s.weight : null;
    return { reps: (s.reps ?? 0) > 0 ? s.reps : null, weight, weightUnit: weight === null ? null : (s.weightUnit ?? 'lbs'), durationSeconds: (s.durationSeconds ?? 0) > 0 ? s.durationSeconds : null };
  });
}

const findIn = (session: RoutineSession | undefined, ref: string) => session?.exercises.find(e => refOf(e) === ref);

export interface PreviewRow {
  ref: string;
  name: string;
  scheme: string;
  kind: ValueKind;
  /** What the exercise will be prefilled with for the chosen "Start with". */
  start: string;
  /** The top value from the last session of this routine; null when it was not done then. */
  last: string | null;
  /** Last beat the saved value: green, with an up arrow. */
  lastUp: boolean;
  /** Done in the last session but not in the routine: listed at the end with a "NEW" tag. */
  isNew: boolean;
  /** The last session's sets as chips. */
  lastSets: string[];
  /** The top value for each of the last six sessions that had it, OLDEST first. */
  history: Array<{ id: string; day: string; amount: number; text: string; frac: number }>;
  historyLabel: string;
  /** Task D: "Target 2 to 4 left · 5+ on last set, up 4% to 105" — a lift whose last session had a rated set (or missed reps). */
  reason?: string;
}

// ── Task D: "Suggested" ─────────────────────────────────────────────────────

export interface ExerciseSuggestion {
  /** The weight the rated set was done at, and its unit. */
  from: number;
  unit: 'lbs' | 'kg';
  weight: number;
  percent: number;
  rir: number | null;
  missedReps: number;
  reason: string;
}

/**
 * Between sessions (PRODUCT DECISION — the study did not adjust week to week
 * by formula): rules 1 to 6 on the LAST rated set of the exercise in the
 * routine's previous workout. Null: not a lift, not done then, nothing rated,
 * or that set was over 12 reps. `weightStep` is a number of `liftUnit`, the
 * athlete's lifting unit (weight-unit.ts stepForSet): a rated set in the
 * other unit moves by that unit's default step.
 */
export function suggestionFor(e: Pick<EntryExercise, 'exerciseKey' | 'name' | 'category'>, last: RoutineSession | undefined, weightStep: number | null = null, liftUnit: LiftUnit | null = null): ExerciseSuggestion | null {
  if (!isLiftExercise(e)) return null;
  const did = findIn(last, refOf(e));
  if (!did) return null;
  const rated = [...did.sets].reverse().find(s => s.setType !== 'warmup' && (s.weight ?? 0) > 0 && (typeof s.rir === 'number' || (s.missedReps ?? 0) > 0));
  if (!rated || rated.weight === null || (rated.reps ?? 0) > MAX_SUGGESTION_REPS) return null;
  const rir = typeof rated.rir === 'number' ? rated.rir : null;
  const missedReps = rated.missedReps ?? 0;
  const unit = rated.weightUnit ?? 'lbs';
  const out = suggest({ weight: rated.weight, step: stepForSet(weightStep, liftUnit, unit), range: rangeOfExercise(e), rir, missedReps });
  return { from: rated.weight, unit, weight: out.weight, percent: out.percent, rir, missedReps, reason: out.reason };
}

/**
 * The sets a "Suggested" start fills: last time's sets (the saved ones when it was skipped), with the working sets at the
 * suggested weight. A set lighter than 70 % of the rated one is a warm up and keeps its weight and its unit.
 * Both sides are compared in pounds (Dec 11 2026): the sets of one exercise can be logged in lb and in kg, and the raw
 * numbers raised a 95 lb warm up to 105 kg under a 100 kg rated set.
 */
function suggestedSets(base: RoutineSet[], s: ExerciseSuggestion): RoutineSet[] {
  const cutoffLbs = 0.7 * toLbs(s.from, s.unit);
  return base.map(set => (set.weight !== null && toLbs(set.weight, set.weightUnit) >= cutoffLbs ? { ...set, weight: s.weight, weightUnit: s.unit } : set));
}

/**
 * The plan a start materializes for "Suggested": `lastFill`, with each lift
 * that has a suggestion moved to its suggested weight. `notes[i]` is that
 * exercise's suggestion (null where there is none): the start marks the wells
 * it filled so they read as suggested.
 */
export function suggestedFill(exercises: RoutineExercise[], last: RoutineSession | undefined, weightStep: number | null = null, liftUnit: LiftUnit | null = null): { exercises: RoutineExercise[]; notes: Array<ExerciseSuggestion | null> } {
  const filled = lastFill(exercises, last);
  const notes = exercises.map(e => suggestionFor(e, last, weightStep, liftUnit));
  return { exercises: filled.map((e, i) => (notes[i] && e.sets ? { ...e, sets: suggestedSets(e.sets, notes[i]!) } : e)), notes };
}

/**
 * The suggested MARK on a workout started with "Suggested": the sets that hold the suggested weight IN ITS UNIT carry it
 * and its reason (the gold well). The unit counts (Dec 11 2026): a 68 lb warm up is not the suggested 68 kg.
 */
export function markSuggested<T extends { weight: number | null; weightUnit: 'lbs' | 'kg' | null }>(sets: T[], note: ExerciseSuggestion | null | undefined): Array<T & { suggestedWeight?: number; suggestionReason?: string }> {
  if (!note) return sets;
  return sets.map(s => (s.weight === note.weight && (s.weightUnit ?? 'lbs') === note.unit ? { ...s, suggestedWeight: note.weight, suggestionReason: note.reason } : s));
}

/** The rows: the routine's exercises in order, then what the last session added. */
export function previewRows(routine: WorkoutRoutine, sessions: RoutineSession[], startWith: StartWith, weightStep: number | null = null, liftUnit: LiftUnit | null = null): PreviewRow[] {
  const recent = sessions.slice(0, PREVIEW_SESSIONS);
  const last = recent[0];
  const row = (e: { exerciseKey: string | null; name: string; category: EntryExercise['category'] }, planned: RoutineSet[], targetSets: number, isNew: boolean): PreviewRow => {
    const ref = refOf(e);
    const lastEntry = findIn(last, ref);
    const lastSets = sessionSets(lastEntry);
    const kind = valueKindOf(e.exerciseKey, [...planned, ...lastSets]);
    // Dec 11 2026: no unit chosen and the row's weights are in lb AND kg (the saved sets, any of the sessions drawn).
    // Then every weight in the row says its unit, lbs too, and the label is "Top weight": "Top lbs" over a "100 kg"
    // bar, or a bare "95" beside "100 kg", read as either.
    const sayLbs = !liftUnit && kind === 'weight' && bothUnits([...planned, ...recent.flatMap(s => sessionSets(findIn(s, ref)))]);
    const saved = topValue(kind, planned, liftUnit, sayLbs);
    const lastTop = topValue(kind, lastSets, liftUnit, sayLbs);
    const suggestion = isNew ? null : suggestionFor(e, last, weightStep, liftUnit);
    const lastOrSaved = lastSets.length > 0 ? lastSets : planned;
    const startSets = startWith === 'empty' ? [] : startWith === 'last' ? lastOrSaved : startWith === 'suggested' ? (suggestion ? suggestedSets(lastOrSaved, suggestion) : lastOrSaved) : planned;
    // The chips: each set of the last session, with its rating ("5 × 100 · 3 left") or its missed reps.
    const chips = (lastEntry?.sets ?? []).filter(setHasData).map(s => {
      const chip = setChip({ reps: (s.reps ?? 0) > 0 ? s.reps : null, weight: (s.weight ?? 0) > 0 ? s.weight : null, weightUnit: s.weightUnit, durationSeconds: (s.durationSeconds ?? 0) > 0 ? s.durationSeconds : null }, liftUnit, sayLbs);
      if (chip === null) return null;
      const note = (s.missedReps ?? 0) > 0 ? missedNote(s.missedReps ?? 0) : typeof s.rir === 'number' ? ratedNote(s.rir) : null;
      return note ? `${chip} · ${note}` : chip;
    });
    const points = recent.map(s => ({ s, top: topValue(kind, sessionSets(findIn(s, ref)), liftUnit, sayLbs) })).filter(p => p.top.amount > 0).reverse();
    const max = Math.max(0, ...points.map(p => p.top.amount));
    const unit = liftUnit ? storedUnitOf(liftUnit) : sayLbs ? 'both' : ([...lastSets, ...planned].find(s => s.weightUnit)?.weightUnit ?? 'lbs');
    // The suggestion is worked out in the unit the set was logged in; the line says it in the reader's, as the start will load it.
    const shownSuggestion = suggestion && liftUnit ? { ...suggestion, weight: setInUnit({ weight: suggestion.weight, weightUnit: suggestion.unit }, liftUnit, weightStep ?? defaultStepFor(liftUnit)).weight ?? suggestion.weight } : suggestion;
    // The reason names its weight as the row does: kg always says its unit, lbs only when the row holds both.
    const suggestionUnit = suggestion ? (liftUnit ? storedUnitOf(liftUnit) : suggestion.unit) : 'lbs';
    const reasonUnit = suggestionUnit === 'kg' ? 'kg' : sayLbs ? 'lbs' : '';
    return {
      ref,
      name: e.name,
      scheme: schemeOf(targetSets, planned.length > 0 ? planned : lastSets),
      kind,
      start: isNew ? '—' : topValue(kind, liftUnit ? startSets.map(s => setInUnit(s, liftUnit, weightStep ?? defaultStepFor(liftUnit))) : startSets, liftUnit, sayLbs).text,
      last: lastSets.length > 0 ? lastTop.text : null,
      lastUp: !isNew && lastTop.amount > saved.amount && saved.amount > 0,
      isNew,
      lastSets: chips.filter((c): c is string => c !== null),
      history: points.map(p => ({ id: p.s.id, day: shortDay(p.s.startedAt), amount: p.top.amount, text: p.top.text, frac: max > 0 ? p.top.amount / max : 0 })),
      historyLabel: historyLabel(kind, unit),
      ...(shownSuggestion ? { reason: previewReason(rangeOfExercise(e), shownSuggestion, reasonUnit) } : {}),
    };
  };
  const rows = routine.exercises.map(e => row(e, e.sets ?? [], e.targetSets, false));
  const known = new Set(rows.map(r => r.ref));
  for (const e of last?.exercises ?? []) {
    const ref = refOf(e);
    if (known.has(ref) || sessionSets(e).length === 0) continue;
    known.add(ref);
    rows.push(row(e, [], Math.max(1, sessionSets(e).length), true));
  }
  return rows;
}

// ── "Update routine" ────────────────────────────────────────────────────────

export interface RoutineDiff {
  weightsUp: number;
  weightsDown: number;
  /** Sets or reps differ while the top weight does not. */
  setsChanged: number;
  newExercises: number;
}

const sameSets = (a: RoutineSet[], b: RoutineSet[]) => a.length === b.length && a.every((s, i) => s.reps === b[i].reps && s.weight === b[i].weight && (s.weight === null || s.weightUnit === b[i].weightUnit) && s.durationSeconds === b[i].durationSeconds);

/** How the last session differs from the saved routine. An "Empty" routine only ever gains exercises. */
export function routineDiff(routine: WorkoutRoutine, last: RoutineSession | undefined): RoutineDiff {
  const diff: RoutineDiff = { weightsUp: 0, weightsDown: 0, setsChanged: 0, newExercises: 0 };
  if (!last) return diff;
  const known = new Set<string>();
  for (const e of routine.exercises) {
    const ref = refOf(e);
    known.add(ref);
    if (routine.weightsMode !== 'weights') continue;
    const did = sessionSets(findIn(last, ref));
    if (did.length === 0) continue;
    const planned = e.sets ?? [];
    const kind = valueKindOf(e.exerciseKey, [...planned, ...did]);
    const before = topValue(kind, planned).amount;
    const after = topValue(kind, did).amount;
    if (kind === 'weight' && after > before) diff.weightsUp++;
    else if (kind === 'weight' && after < before) diff.weightsDown++;
    else if (!sameSets(fitRoutineSets(did, Math.min(MAX_TARGET_SETS, did.length)), planned)) diff.setsChanged++;
  }
  const seen = new Set<string>();
  for (const e of last.exercises) {
    const ref = refOf(e);
    if (known.has(ref) || seen.has(ref) || sessionSets(e).length === 0) continue;
    seen.add(ref);
    diff.newExercises++;
  }
  return diff;
}

export const hasDiff = (d: RoutineDiff) => d.weightsUp + d.weightsDown + d.setsChanged + d.newExercises > 0;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 weights up · 1 new exercise". */
export function routineDiffText(d: RoutineDiff): string {
  const parts: string[] = [];
  if (d.weightsUp) parts.push(`${count(d.weightsUp, 'weight', 'weights')} up`);
  if (d.weightsDown) parts.push(`${count(d.weightsDown, 'weight', 'weights')} down`);
  if (d.setsChanged) parts.push(`${count(d.setsChanged, 'exercise', 'exercises')} changed`);
  if (d.newExercises) parts.push(count(d.newExercises, 'new exercise', 'new exercises'));
  return parts.join(' · ');
}

/**
 * The routine after "Update routine": a "With weights" routine takes the last
 * session's sets for every exercise it did (a group member keeps its rounds),
 * and both kinds gain the exercises the session added — at the end, ungrouped,
 * reps only for an "Empty" routine. An exercise the session skipped is kept.
 */
export function applyLastToRoutine(routine: WorkoutRoutine, last: RoutineSession | undefined): RoutineExercise[] {
  if (!last) return routine.exercises;
  const weights = routine.weightsMode === 'weights';
  const known = new Set<string>();
  const next: RoutineExercise[] = routine.exercises.map(e => {
    const ref = refOf(e);
    known.add(ref);
    const did = sessionSets(findIn(last, ref));
    if (!weights || did.length === 0) return e;
    const targetSets = e.groupId ? e.targetSets : Math.min(MAX_TARGET_SETS, Math.max(1, did.length));
    return { ...e, targetSets, sets: fitRoutineSets(did, targetSets) };
  });
  for (const e of last.exercises) {
    const ref = refOf(e);
    const did = sessionSets(e);
    if (known.has(ref) || did.length === 0 || next.length >= MAX_ROUTINE_EXERCISES) continue;
    known.add(ref);
    const targetSets = Math.min(MAX_TARGET_SETS, Math.max(1, did.length));
    const sets = fitRoutineSets(did, targetSets);
    next.push({ name: e.name, exerciseKey: e.exerciseKey, category: e.category, notes: null, targetSets, sets: weights ? sets : stripRoutineWeights(sets) });
  }
  return next;
}

// ── "Start with: Last" ──────────────────────────────────────────────────────

/**
 * The plan a start materializes for "Last": the ROUTINE's exercises, each with
 * the last session's sets where it was done (the weights included, whatever
 * the routine's mode — "Start with" fills one workout and saves nothing). An
 * exercise the session skipped keeps its saved sets.
 */
export function lastFill(exercises: RoutineExercise[], last: RoutineSession | undefined): RoutineExercise[] {
  if (!last) return exercises;
  return exercises.map(e => {
    const did = sessionSets(findIn(last, refOf(e)));
    if (did.length === 0) return e;
    const sets = Array.from({ length: e.targetSets }, (_, i) => did[i] ?? did[did.length - 1] ?? { ...EMPTY_ROUTINE_SET });
    return { ...e, sets };
  });
}
