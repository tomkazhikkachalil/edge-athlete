/**
 * The fields migration 336 added to a set and to an exercise (the gym
 * redesign's Tasks C, D and E), in ONE place: the vocabularies, the check of
 * what a client sends, and the two builders that turn an entry into database
 * columns and a database row back into an entry. Zero imports.
 *
 * EVERY FIELD IS OPTIONAL AND OMITTED AT ITS DEFAULT. A set that is normal,
 * unrated and unsuggested has exactly the keys it had before 336, so an old
 * draft, an old client's payload and every pinned shape are unchanged.
 */

export const SET_TYPES = ['warmup', 'drop', 'failure'] as const;
export type SetType = (typeof SET_TYPES)[number];

/**
 * The 20 muscles the app counts (Tom, Dec 9 2026: individual muscles
 * everywhere), in the body's order. The database check in 337 lists the same
 * twenty plus the four retired names below.
 */
export const MUSCLE_GROUPS = [
  'upper_chest', 'lower_chest',
  'front_delts', 'side_delts', 'rear_delts',
  'triceps', 'biceps', 'forearms',
  'abs', 'obliques',
  'lats', 'upper_traps', 'mid_back', 'lower_back',
  'glutes', 'abductors', 'adductors', 'quads', 'hamstrings', 'calves',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/**
 * The four names of the first day (336) that were split. A stored choice or a
 * post's stored count may still hold one: it reads as the muscles it became.
 */
export const LEGACY_MUSCLES = {
  chest: ['upper_chest', 'lower_chest'],
  shoulders: ['front_delts', 'side_delts'],
  core: ['abs'],
  traps: ['upper_traps', 'mid_back'],
} as const satisfies Record<string, readonly MuscleGroup[]>;
export type LegacyMuscle = keyof typeof LEGACY_MUSCLES;
export const isLegacyMuscle = (m: string): m is LegacyMuscle => Object.prototype.hasOwnProperty.call(LEGACY_MUSCLES, m);

/** The picker's headings: every muscle under one region, in the body's order. */
export const MUSCLE_REGIONS: ReadonlyArray<{ label: string; muscles: readonly MuscleGroup[] }> = [
  { label: 'Chest', muscles: ['upper_chest', 'lower_chest'] },
  { label: 'Shoulders', muscles: ['front_delts', 'side_delts', 'rear_delts'] },
  { label: 'Arms', muscles: ['triceps', 'biceps', 'forearms'] },
  { label: 'Core', muscles: ['abs', 'obliques'] },
  { label: 'Back', muscles: ['lats', 'upper_traps', 'mid_back', 'lower_back'] },
  { label: 'Hips and legs', muscles: ['glutes', 'abductors', 'adductors', 'quads', 'hamstrings', 'calves'] },
];

/** Reps left: 0–5, where 5 means "5 or more". */
export const RIR_MAX = 5;
export const SUGGESTION_REASON_MAX = 80;

export interface SetExtras {
  /** Absent = a normal set. */
  setType?: SetType | null;
  /** The athlete chose the type: auto tagging never overwrites it. */
  setTypeManual?: boolean;
  /** This set beat the athlete's history when it was ticked. */
  isPb?: boolean;
  /** Reps left, 0–5 (5 = five or more). Absent = not rated. */
  rir?: number | null;
  /** Reps short of `targetReps`. */
  missedReps?: number;
  /** The weight the app prefilled; cleared when the athlete types their own. */
  suggestedWeight?: number | null;
  suggestionReason?: string | null;
  /** The routine's target reps for this set, kept when the reps well is typed over. */
  targetReps?: number | null;
}

export interface ExerciseExtras {
  /** The athlete's own muscle choice; absent = the catalog's tags (or the name match). */
  primaryMuscles?: MuscleGroup[] | null;
  secondaryMuscles?: MuscleGroup[] | null;
}

const int = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const absent = (v: unknown): boolean => v === undefined || v === null;

/** What a client sent for a set's extra fields: the cleaned extras (defaults omitted), or the first thing wrong. */
export function validateSetExtras(s: Record<string, unknown>): { ok: true; extras: SetExtras } | { ok: false; error: string } {
  const extras: SetExtras = {};
  if (!absent(s.setType)) {
    if (!SET_TYPES.includes(s.setType as SetType)) return { ok: false, error: 'invalid set type' };
    extras.setType = s.setType as SetType;
  }
  if (!absent(s.setTypeManual)) {
    if (typeof s.setTypeManual !== 'boolean') return { ok: false, error: 'invalid set type choice' };
    if (s.setTypeManual) extras.setTypeManual = true;
  }
  if (!absent(s.isPb)) {
    if (typeof s.isPb !== 'boolean') return { ok: false, error: 'invalid personal best flag' };
    if (s.isPb) extras.isPb = true;
  }
  if (!absent(s.rir)) {
    if (!int(s.rir, 0, RIR_MAX)) return { ok: false, error: 'reps left must be 0 to 5' };
    extras.rir = s.rir;
  }
  if (!absent(s.missedReps)) {
    if (!int(s.missedReps, 0, 1000)) return { ok: false, error: 'missed reps out of range' };
    if (s.missedReps > 0) extras.missedReps = s.missedReps;
  }
  if (!absent(s.suggestedWeight)) {
    if (!num(s.suggestedWeight, 0, 5000)) return { ok: false, error: 'suggested weight out of range' };
    extras.suggestedWeight = s.suggestedWeight;
  }
  if (!absent(s.suggestionReason)) {
    if (typeof s.suggestionReason !== 'string' || s.suggestionReason.length > SUGGESTION_REASON_MAX) return { ok: false, error: 'suggestion reason too long' };
    if (s.suggestionReason.trim()) extras.suggestionReason = s.suggestionReason.trim();
  }
  if (!absent(s.targetReps)) {
    if (!int(s.targetReps, 0, 1000)) return { ok: false, error: 'target reps out of range' };
    extras.targetReps = s.targetReps;
  }
  return { ok: true, extras };
}

/** A muscle list as sent or stored: known muscles only, no repeats, in the order given; a retired name becomes the muscles it was split into. `null` = not a list. */
export function cleanMuscles(raw: unknown): MuscleGroup[] | null {
  if (!Array.isArray(raw)) return null;
  const out: MuscleGroup[] = [];
  for (const m of raw) {
    if (typeof m !== 'string') return null;
    const now: readonly MuscleGroup[] | null = isLegacyMuscle(m) ? LEGACY_MUSCLES[m] : MUSCLE_GROUPS.includes(m as MuscleGroup) ? [m as MuscleGroup] : null;
    if (!now) return null;
    for (const x of now) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/** What a client sent for an exercise's extra fields. */
export function validateExerciseExtras(e: Record<string, unknown>): { ok: true; extras: ExerciseExtras } | { ok: false; error: string } {
  const extras: ExerciseExtras = {};
  for (const key of ['primaryMuscles', 'secondaryMuscles'] as const) {
    if (absent(e[key])) continue;
    const list = cleanMuscles(e[key]);
    if (!list) return { ok: false, error: 'invalid muscle group' };
    extras[key] = list;
  }
  // A muscle is primary or secondary, never both: primary wins.
  if (extras.primaryMuscles && extras.secondaryMuscles) {
    extras.secondaryMuscles = extras.secondaryMuscles.filter(m => !extras.primaryMuscles!.includes(m));
  }
  return { ok: true, extras };
}

/** The 336 columns of a set row, for the two direct insert paths (the RPC reads the same keys from JSON). */
export function setExtraColumns(set: SetExtras) {
  return {
    set_type: set.setType ?? null,
    set_type_manual: set.setTypeManual === true,
    is_pb: set.isPb === true,
    rir: set.rir ?? null,
    missed_reps: set.missedReps ?? 0,
    suggested_weight: set.suggestedWeight ?? null,
    suggestion_reason: set.suggestionReason ?? null,
    target_reps: set.targetReps ?? null,
  };
}

/** The 336 columns of an exercise row. */
export function exerciseExtraColumns(exercise: ExerciseExtras) {
  return {
    primary_muscles: exercise.primaryMuscles ?? null,
    secondary_muscles: exercise.secondaryMuscles ?? null,
  };
}

/** The select list of a set's 336 columns, for every reader that names its columns. */
export const SET_EXTRA_COLUMNS = 'set_type, set_type_manual, is_pb, rir, missed_reps, suggested_weight, suggestion_reason, target_reps';
export const EXERCISE_EXTRA_COLUMNS = 'primary_muscles, secondary_muscles';

export interface SetExtraRow {
  set_type?: string | null;
  set_type_manual?: boolean | null;
  is_pb?: boolean | null;
  rir?: number | null;
  missed_reps?: number | null;
  suggested_weight?: number | string | null;
  suggestion_reason?: string | null;
  target_reps?: number | null;
}
export interface ExerciseExtraRow {
  primary_muscles?: string[] | null;
  secondary_muscles?: string[] | null;
}

/** A set row's 336 columns back as entry fields: defaults omitted. */
export function setExtrasOfRow(row: SetExtraRow): SetExtras {
  const out: SetExtras = {};
  if (SET_TYPES.includes(row.set_type as SetType)) out.setType = row.set_type as SetType;
  if (row.set_type_manual === true) out.setTypeManual = true;
  if (row.is_pb === true) out.isPb = true;
  if (typeof row.rir === 'number') out.rir = row.rir;
  if (typeof row.missed_reps === 'number' && row.missed_reps > 0) out.missedReps = row.missed_reps;
  if (row.suggested_weight !== null && row.suggested_weight !== undefined && Number.isFinite(Number(row.suggested_weight))) out.suggestedWeight = Number(row.suggested_weight);
  if (row.suggestion_reason) out.suggestionReason = row.suggestion_reason;
  if (typeof row.target_reps === 'number') out.targetReps = row.target_reps;
  return out;
}

/** An exercise row's 336 columns back as entry fields. */
export function exerciseExtrasOfRow(row: ExerciseExtraRow): ExerciseExtras {
  const out: ExerciseExtras = {};
  const primary = cleanMuscles(row.primary_muscles);
  const secondary = cleanMuscles(row.secondary_muscles);
  if (primary) out.primaryMuscles = primary;
  if (secondary) out.secondaryMuscles = secondary;
  return out;
}

/** A warm up is not work: it is left out of volume, bests, the top set, the hard-set count and reps-left ratings. */
export function isWarmup(set: { setType?: SetType | null }): boolean {
  return set.setType === 'warmup';
}

/**
 * A copy of a set for "add set" / "copy round": the values carry over, but
 * what belongs to the ORIGINAL set does not — its rating, its PB, its missed
 * reps, the suggestion it was given, and a type the app (not the athlete) chose.
 */
export function carriedExtras(set: SetExtras): SetExtras {
  const out: SetExtras = {};
  if (set.setTypeManual && set.setType) {
    out.setType = set.setType;
    out.setTypeManual = true;
  }
  if (typeof set.targetReps === 'number') out.targetReps = set.targetReps;
  return out;
}

const EXTRA_KEYS = ['setType', 'setTypeManual', 'isPb', 'rir', 'missedReps', 'suggestedWeight', 'suggestionReason', 'targetReps'] as const;

/** `set` with its extras replaced by what a COPY may carry (`carriedExtras`). */
export function copyOfSet<S extends SetExtras>(set: S): S {
  const out = { ...set };
  for (const key of EXTRA_KEYS) delete out[key];
  return { ...out, ...carriedExtras(set) };
}

/** The sets that are work: every set but the warm ups. The SAME array when there is no warm up. */
export function workSets<S extends { setType?: SetType | null }>(sets: readonly S[]): readonly S[] {
  return sets.some(isWarmup) ? sets.filter(s => !isWarmup(s)) : sets;
}
