/**
 * Muscle tags and the hard-set count per muscle (Tom's gym redesign, Task E,
 * Dec 9 2026) — pure.
 *
 * Individual muscles since Dec 9 2026 (Tom): 20 of them, not 13 groups. The
 * four group names that were split ('chest', 'shoulders', 'core', 'traps')
 * are still read: a stored choice becomes the muscles it was split into
 * (set-fields.ts cleanMuscles), and an older post's stored count keeps its
 * name and paints every plate it became (platesOf).
 *
 * Every catalog LIFT carries primary and secondary muscles (MUSCLE_TAGS).
 * Cardio and mobility carry none: a run is not "sets" for the legs. A custom
 * exercise copies the tags of the closest catalog exercise (matchMuscles), or
 * the athlete's own choice ("Set muscles", stored on the exercise row — 336
 * primary_muscles / secondary_muscles), which always wins.
 *
 * Counting: every set that counts as work (not a warm up, with something in
 * it — the same sets the "Sets" readout counts) adds 1 to each primary muscle
 * and 0.5 to each secondary. The level a figure is painted at is the share of
 * the highest muscle in view, in three steps.
 *
 * The word for what this shows is "hard sets per muscle". It makes no claim
 * about too much or too little.
 */

import { EXERCISE_CATALOG, EXERCISE_MAP, exerciseRefOf, type CatalogExercise } from '@/lib/workout-config';
import type { EntryExercise } from './entries';
import { LEGACY_MUSCLES, MUSCLE_GROUPS, MUSCLE_REGIONS, isLegacyMuscle, workSets, type LegacyMuscle, type MuscleGroup } from './set-fields';

export interface MuscleTags {
  primary: readonly MuscleGroup[];
  secondary: readonly MuscleGroup[];
}

/** A name a count can carry: one of the 20 muscles, or a retired group name on a post made before the split. */
export type MuscleKey = MuscleGroup | LegacyMuscle;

/** The 20 muscles' names, in the body's order, then the four retired group names (still on older posts). */
export const MUSCLE_LABELS: Record<MuscleKey, string> = {
  upper_chest: 'Upper chest',
  lower_chest: 'Lower chest',
  front_delts: 'Front delts',
  side_delts: 'Side delts',
  rear_delts: 'Rear delts',
  triceps: 'Triceps',
  biceps: 'Biceps',
  forearms: 'Forearms',
  abs: 'Abs',
  obliques: 'Obliques',
  lats: 'Lats',
  upper_traps: 'Upper traps',
  mid_back: 'Mid back',
  lower_back: 'Lower back',
  glutes: 'Glutes',
  abductors: 'Hip abductors',
  adductors: 'Adductors',
  quads: 'Quads',
  hamstrings: 'Hamstrings',
  calves: 'Calves',
  chest: 'Chest',
  shoulders: 'Shoulders',
  core: 'Core',
  traps: 'Traps',
};

const t = (primary: MuscleGroup[], secondary: MuscleGroup[] = []): MuscleTags => ({ primary, secondary });

/**
 * The catalog's tags, by exercise key. An exercise that is not here has none.
 * Not split on purpose: the heads of the biceps, triceps and quads — no
 * catalog exercise separates them reliably.
 */
export const MUSCLE_TAGS: Readonly<Record<string, MuscleTags>> = {
  bench_press: t(['upper_chest', 'lower_chest'], ['front_delts', 'triceps']),
  incline_bench_press: t(['upper_chest'], ['lower_chest', 'front_delts', 'triceps']),
  squat: t(['quads', 'glutes'], ['adductors', 'lower_back', 'abs']),
  front_squat: t(['quads'], ['glutes', 'adductors', 'abs', 'lower_back']),
  deadlift: t(['hamstrings', 'glutes', 'lower_back'], ['upper_traps', 'mid_back', 'lats', 'forearms', 'quads']),
  romanian_deadlift: t(['hamstrings', 'glutes'], ['lower_back', 'forearms']),
  overhead_press: t(['front_delts'], ['side_delts', 'triceps', 'upper_traps', 'abs']),
  pull_ups: t(['lats'], ['biceps', 'forearms', 'mid_back', 'rear_delts']),
  chin_ups: t(['lats', 'biceps'], ['forearms', 'mid_back']),
  push_ups: t(['upper_chest', 'lower_chest'], ['front_delts', 'triceps', 'abs']),
  dips: t(['triceps', 'lower_chest'], ['front_delts']),
  barbell_row: t(['lats', 'mid_back'], ['rear_delts', 'biceps', 'lower_back', 'forearms']),
  dumbbell_row: t(['lats', 'mid_back'], ['rear_delts', 'biceps', 'forearms']),
  lat_pulldown: t(['lats'], ['biceps', 'forearms', 'mid_back']),
  bicep_curl: t(['biceps'], ['forearms']),
  tricep_extension: t(['triceps']),
  lateral_raise: t(['side_delts'], ['upper_traps']),
  lunge: t(['quads', 'glutes'], ['hamstrings', 'adductors', 'abductors']),
  leg_press: t(['quads'], ['glutes', 'adductors']),
  leg_curl: t(['hamstrings'], ['calves']),
  calf_raise: t(['calves']),
  hip_thrust: t(['glutes'], ['hamstrings']),
  kettlebell_swing: t(['glutes', 'hamstrings'], ['lower_back', 'abs', 'front_delts']),
  clean: t(['glutes', 'quads', 'upper_traps'], ['hamstrings', 'lower_back', 'front_delts']),
  snatch: t(['glutes', 'quads', 'upper_traps'], ['front_delts', 'hamstrings', 'lower_back']),
  med_ball_slam: t(['abs', 'lats'], ['obliques', 'front_delts']),
  sit_ups: t(['abs'], ['obliques']),
  // The one hold that is tagged: a plank is core work. Stretching, yoga and foam rolling are not counted.
  plank: t(['abs'], ['obliques']),
};

const NONE: MuscleTags = { primary: [], secondary: [] };

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(w => w.length > 2)
    .map(w => (w.endsWith('s') ? w.slice(0, -1) : w));

/**
 * How close a typed name is to a catalog exercise: the words they share, plus
 * one when the name says its body area ("shoulder press"), plus a half when
 * the name holds the WHOLE label ("split squat" is a squat, not a front squat).
 */
function closeness(nameWords: string[], e: CatalogExercise): number {
  const label = words(e.label);
  const shared = nameWords.filter(w => label.includes(w)).length;
  if (shared === 0) return 0;
  const area = words(e.bodyArea.replace('_', ' '));
  return shared + (nameWords.some(w => area.includes(w)) ? 1 : 0) + (label.every(w => nameWords.includes(w)) ? 0.5 : 0);
}

/**
 * The catalog exercise a custom name is closest to: the existing slug and
 * alias match first ("Bench" is the bench press), then shared words. Two
 * exercises equally close is no match — a guess is worse than no tags, and
 * the athlete can set the muscles.
 */
export function matchExercise(name: string): string | null {
  const ref = exerciseRefOf(null, name);
  // A name that IS a catalog exercise is that exercise — tagged or not ("Run" typed by hand is the run: no tags).
  if (EXERCISE_MAP[ref]) return MUSCLE_TAGS[ref] ? ref : null;
  const nameWords = words(name);
  if (nameWords.length === 0) return null;
  let best: string | null = null;
  let bestScore = 0;
  let tie = false;
  for (const e of EXERCISE_CATALOG) {
    if (!MUSCLE_TAGS[e.key]) continue;
    const score = closeness(nameWords, e);
    if (score > bestScore) {
      best = e.key;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) {
      tie = true;
    }
  }
  // One shared word alone is not a match ("Sled Push" is not a push-up): it takes two, the body area, or the whole label.
  return bestScore > 1 && !tie ? best : null;
}

/** A custom exercise's tags from its name; none when nothing is close. */
export function matchMuscles(name: string): MuscleTags {
  const key = matchExercise(name);
  return key ? MUSCLE_TAGS[key] : NONE;
}

type Tagged = Pick<EntryExercise, 'exerciseKey' | 'name' | 'category' | 'primaryMuscles' | 'secondaryMuscles'>;

/** Whether the athlete chose this exercise's muscles ("Set muscles"). An empty choice is a choice: not counted. */
export const hasOwnMuscles = (e: Pick<EntryExercise, 'primaryMuscles' | 'secondaryMuscles'>) => Array.isArray(e.primaryMuscles) || Array.isArray(e.secondaryMuscles);

/** The muscles an exercise works: the athlete's own choice, else the catalog's, else the closest catalog exercise's. Cardio and mobility customs have none. */
export function musclesOf(e: Tagged): MuscleTags {
  if (hasOwnMuscles(e)) {
    const primary = e.primaryMuscles ?? [];
    return { primary, secondary: (e.secondaryMuscles ?? []).filter(m => !primary.includes(m)) };
  }
  if (e.exerciseKey) return MUSCLE_TAGS[e.exerciseKey] ?? NONE;
  if (e.category === 'cardio' || e.category === 'mobility') return NONE;
  return matchMuscles(e.name);
}

export interface MuscleCount {
  /** One of the 20 muscles; on a post made before the split, maybe a retired group name. */
  group: MuscleKey;
  sets: number;
  /** The sets in which it was a MAIN muscle. Absent on a post made before the plate states (Dec 9 2026). */
  main?: number;
}

/** The plates a count paints: its own, or — for a retired group name — every muscle it was split into. */
export const platesOf = (group: MuscleKey): readonly MuscleGroup[] => (isLegacyMuscle(group) ? LEGACY_MUSCLES[group] : [group]);

const hasData = (s: EntryExercise['sets'][number]) => (s.reps ?? 0) > 0 || (s.weight ?? 0) > 0 || (s.durationSeconds ?? 0) > 0 || (s.distance ?? 0) > 0;

/** An exercise's sets that count: not a warm up, with something in them. */
export const hardSetCount = (e: Pick<EntryExercise, 'sets'>): number => workSets(e.sets).filter(hasData).length;

/** Hard sets per muscle, highest first (ties in the body's order): 1 per primary, 0.5 per secondary; warm ups and empty sets are not counted. */
export function muscleSets(exercises: EntryExercise[]): MuscleCount[] {
  const totals = new Map<MuscleGroup, number>();
  const mains = new Map<MuscleGroup, number>();
  for (const e of exercises) {
    const n = workSets(e.sets).filter(hasData).length;
    if (n === 0) continue;
    const tags = musclesOf(e);
    for (const m of tags.primary) {
      totals.set(m, (totals.get(m) ?? 0) + n);
      mains.set(m, (mains.get(m) ?? 0) + n);
    }
    for (const m of tags.secondary) totals.set(m, (totals.get(m) ?? 0) + n * 0.5);
  }
  return MUSCLE_GROUPS.filter(g => (totals.get(g) ?? 0) > 0)
    .map(group => ({ group, sets: totals.get(group)!, main: mains.get(group) ?? 0 }))
    .sort((a, b) => b.sets - a.sets);
}

/**
 * What a plate says besides its level (Dec 9 2026): a muscle that only ever
 * HELPED is drawn as an outline, one that was a main muscle in at least one
 * counted set is filled. A count with no `main` (a post made before this, or
 * a retired group name) is targeted, so that post looks as it did.
 */
export type PlateState = 'untrained' | 'assisted' | 'targeted';

export function plateStates(counts: ReadonlyArray<MuscleCount>): Record<MuscleGroup, PlateState> {
  const out = Object.fromEntries(MUSCLE_GROUPS.map(g => [g, 'untrained'])) as Record<MuscleGroup, PlateState>;
  for (const c of counts) {
    if (!(c.sets > 0)) continue;
    const state: PlateState = c.main === undefined || c.main > 0 ? 'targeted' : 'assisted';
    for (const m of platesOf(c.group)) if (out[m] !== 'targeted') out[m] = state;
  }
  return out;
}

export type MuscleLevel = 0 | 1 | 2 | 3;

/** The level a muscle is painted at: the ceiling of 3 × its share of the highest in view; 0 when it has none. */
export function muscleLevel(sets: number, highest: number): MuscleLevel {
  if (!(sets > 0) || !(highest > 0)) return 0;
  return Math.min(3, Math.ceil((3 * sets) / highest)) as MuscleLevel;
}

/** Every muscle's level for a figure. A retired group name paints each muscle it became (the higher level wins). */
export function muscleLevels(counts: ReadonlyArray<MuscleCount>): Record<MuscleGroup, MuscleLevel> {
  const highest = Math.max(0, ...counts.map(c => c.sets));
  const out = Object.fromEntries(MUSCLE_GROUPS.map(g => [g, 0])) as Record<MuscleGroup, MuscleLevel>;
  for (const c of counts) {
    const level = muscleLevel(c.sets, highest);
    for (const m of platesOf(c.group)) if (level > out[m]) out[m] = level;
  }
  return out;
}

// ── Regions (Dec 9 2026): the 20 muscles rolled up into six, for the card's bars and the Muscles view ──

/** The region a retired group name's sets belong to. */
const LEGACY_REGION: Record<LegacyMuscle, string> = { chest: 'Chest', shoulders: 'Shoulders', core: 'Core', traps: 'Back' };

export interface RegionTotal {
  region: string;
  /** The sum of its muscles' hard sets. */
  sets: number;
  /** Its counts with any sets, highest first. */
  muscles: MuscleCount[];
}

/** Every region with its total, in the body's order (all six, zeros included). */
export function regionTotals(counts: ReadonlyArray<MuscleCount>): RegionTotal[] {
  return MUSCLE_REGIONS.map(r => {
    const muscles = counts.filter(c => c.sets > 0 && (isLegacyMuscle(c.group) ? LEGACY_REGION[c.group] === r.label : r.muscles.includes(c.group)));
    return { region: r.label, sets: muscles.reduce((n, c) => n + c.sets, 0), muscles: [...muscles].sort((a, b) => b.sets - a.sets) };
  });
}

/** How many region bars the card shows. */
export const REGION_BARS_MAX = 4;

export interface RegionBar {
  region: string;
  /** The row's words: the region, or — for Arms with ONE muscle trained — that muscle ("Triceps"). */
  label: string;
  sets: number;
  /** The level rule, applied to region totals. */
  level: MuscleLevel;
  /** 0–1 of the highest region. */
  frac: number;
}

/** The card's bars: up to four regions, highest first (ties in the body's order); a region with nothing is not shown. */
export function regionBars(counts: ReadonlyArray<MuscleCount>): RegionBar[] {
  const totals = regionTotals(counts).filter(r => r.sets > 0).sort((a, b) => b.sets - a.sets);
  const highest = totals[0]?.sets ?? 0;
  return totals.slice(0, REGION_BARS_MAX).map(r => ({
    region: r.region,
    label: r.region === 'Arms' && r.muscles.length === 1 ? MUSCLE_LABELS[r.muscles[0].group] : r.region,
    sets: r.sets,
    level: muscleLevel(r.sets, highest),
    frac: highest > 0 ? r.sets / highest : 0,
  }));
}

/** "9 sets", "1 set", "4.5 sets". */
export function muscleSetsLabel(sets: number): string {
  const n = Math.round(sets * 2) / 2;
  return `${n} ${n === 1 ? 'set' : 'sets'}`;
}

/**
 * What a post stored (`stats_data.muscles`) back as counts: unknown names and
 * bad numbers are dropped. A post made before the split holds the retired
 * group names ('chest', 'shoulders', 'core', 'traps'): they are kept as they
 * are, so that post's list reads as it did the day it was made.
 */
export function muscleCountsOf(raw: unknown): MuscleCount[] {
  if (!Array.isArray(raw)) return [];
  const out: MuscleCount[] = [];
  for (const r of raw) {
    const group = (r as { group?: unknown } | null)?.group;
    const sets = Number((r as { sets?: unknown } | null)?.sets);
    const known = typeof group === 'string' && (MUSCLE_GROUPS.includes(group as MuscleGroup) || isLegacyMuscle(group));
    if (!known || !Number.isFinite(sets) || !(sets > 0) || out.some(o => o.group === group)) continue;
    const rawMain = (r as { main?: unknown }).main;
    const main = typeof rawMain === 'number' && Number.isFinite(rawMain) && rawMain >= 0 ? Math.min(rawMain, sets) : undefined;
    out.push({ group: group as MuscleKey, sets, ...(main === undefined ? {} : { main }) });
  }
  return out.sort((a, b) => b.sets - a.sets);
}
