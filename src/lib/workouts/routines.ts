/**
 * Saved workout routines (presets) — a named, ordered exercise list with a
 * planned set count per exercise and, since 335, the planned SETS: each set's
 * reps, and its weight or hold time when the routine was saved "With weights"
 * (Tom's gym redesign, Task B, Dec 9 2026). Starting a session from a routine
 * MATERIALIZES it (copy-on-start): the routine and the session share no rows,
 * so in-session edits can never touch the preset; the session only remembers
 * WHICH routine it came from (workout_sessions.routine_id). Validation mirrors
 * the DB CHECK constraints (079, 335) so Postgres errors are never the first
 * line of defense.
 */

import { CATEGORIES, emptyEntrySet, GROUP_KINDS, healGroups, MAX_EXERCISES, MAX_GROUP_ROUNDS, type EntryExercise, type ExerciseGroupKind } from './entries';
import { isUuid } from '@/lib/uuid';
import { newId } from '@/lib/ids';

/** 335: how a routine was saved. `weights` keeps each set's weight (or hold time); `empty` keeps reps only. */
export type RoutineWeightsMode = 'weights' | 'empty';
export const ROUTINE_WEIGHTS_MODES: readonly RoutineWeightsMode[] = ['weights', 'empty'];

/** One planned set. Every value may be null (a routine made before 335 has no planned sets at all). */
export interface RoutineSet {
  reps: number | null;
  weight: number | null;
  weightUnit: 'lbs' | 'kg' | null;
  durationSeconds: number | null;
}

export const EMPTY_ROUTINE_SET: RoutineSet = { reps: null, weight: null, weightUnit: null, durationSeconds: null };

export interface RoutineExercise {
  name: string;
  exerciseKey: string | null; // catalog key; null = custom
  category: 'strength' | 'cardio' | 'mobility' | 'other';
  notes: string | null;
  /** Planned set count: starting a session seeds this many set rows. */
  targetSets: number;
  /** 335: the planned sets — absent or [] = `targetSets` empty sets (the pre-335 shape); otherwise exactly `targetSets` long. */
  sets?: RoutineSet[];
  /** 260: a routine keeps its supersets and circuits (Tom, Oct 12 2026). Absent = a single exercise. */
  groupId?: string | null;
  groupKind?: ExerciseGroupKind | null;
  groupRounds?: number | null;
}

export interface WorkoutRoutine {
  id: string;
  name: string;
  /** 335. A routine made before it reads `empty`. */
  weightsMode: RoutineWeightsMode;
  exercises: RoutineExercise[];
  /** 342: the athlete's favourite (Training → Routines lists these first). False on a row read before 342. */
  isFavourite: boolean;
  createdAt: string;
  updatedAt: string;
  /** The list route adds these two from the routine's finished workouts (workout_sessions.routine_id); absent elsewhere. */
  lastDoneAt?: string | null;
  sessionCount?: number;
}

/** The spec's list "has no limit"; one account still cannot grow without bound (it was 30 until Task E, Dec 15 2026). */
export const MAX_ROUTINES = 200;
/** A planned set's reps in the builder: 1 to 50. */
export const MAX_ROUTINE_REPS = 50;
export const MAX_ROUTINE_EXERCISES = MAX_EXERCISES;
export const MAX_TARGET_SETS = 10;
export const MAX_ROUTINE_NAME = 120;

const intIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const numIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** One planned set off the wire: null on anything that is not a clean value (the same limits as workout_sets, 045). `null` = malformed. */
function readRoutineSet(raw: unknown): RoutineSet | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  const bad = (v: unknown, ok: boolean) => v !== null && v !== undefined && !ok;
  if (bad(s.reps, intIn(s.reps, 0, 1000)) || bad(s.weight, numIn(s.weight, 0, 5000)) || bad(s.durationSeconds, intIn(s.durationSeconds, 0, 86400))) return null;
  if (bad(s.weightUnit, s.weightUnit === 'lbs' || s.weightUnit === 'kg')) return null;
  const weight = typeof s.weight === 'number' ? s.weight : null;
  return {
    reps: typeof s.reps === 'number' ? s.reps : null,
    weight,
    weightUnit: weight === null ? null : ((s.weightUnit as 'lbs' | 'kg' | null | undefined) ?? 'lbs'),
    durationSeconds: typeof s.durationSeconds === 'number' ? s.durationSeconds : null,
  };
}

/** The planned sets at exactly `count` long ([] stays [] — "no planned sets"). */
export function fitRoutineSets(sets: RoutineSet[] | undefined, count: number): RoutineSet[] {
  if (!sets || sets.length === 0) return [];
  return Array.from({ length: count }, (_, i) => sets[i] ?? { ...EMPTY_ROUTINE_SET });
}

/** A routine saved "Empty" keeps reps only: the weight and the hold time are blanked, whatever was sent. */
export function stripRoutineWeights(sets: RoutineSet[]): RoutineSet[] {
  return sets.map(s => ({ reps: s.reps, weight: null, weightUnit: null, durationSeconds: null }));
}

export function validateRoutinePayload(
  raw: unknown
): { ok: true; name: string; weightsMode: RoutineWeightsMode; exercises: RoutineExercise[] } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'Malformed routine payload' };
  }
  const body = raw as Record<string, unknown>;
  if (
    typeof body.name !== 'string' ||
    body.name.trim().length === 0 ||
    body.name.trim().length > MAX_ROUTINE_NAME
  ) {
    return { ok: false, error: `Routine name must be 1–${MAX_ROUTINE_NAME} characters` };
  }
  if (body.weightsMode !== undefined && !ROUTINE_WEIGHTS_MODES.includes(body.weightsMode as RoutineWeightsMode)) {
    return { ok: false, error: 'Invalid weights mode' };
  }
  const weightsMode: RoutineWeightsMode = body.weightsMode === 'weights' ? 'weights' : 'empty';
  if (!Array.isArray(body.exercises)) {
    return { ok: false, error: 'Exercises must be an array' };
  }
  if (body.exercises.length === 0) {
    return { ok: false, error: 'A routine needs at least one exercise' };
  }
  if (body.exercises.length > MAX_ROUTINE_EXERCISES) {
    return { ok: false, error: `Too many exercises (max ${MAX_ROUTINE_EXERCISES})` };
  }

  const exercises: RoutineExercise[] = [];
  for (let i = 0; i < body.exercises.length; i++) {
    const e = body.exercises[i];
    if (typeof e !== 'object' || e === null) {
      return { ok: false, error: `Exercise ${i + 1} is malformed` };
    }
    const ex = e as Record<string, unknown>;
    if (typeof ex.name !== 'string' || ex.name.trim().length === 0 || ex.name.trim().length > 80) {
      return { ok: false, error: `Exercise ${i + 1}: name must be 1–80 characters` };
    }
    if (ex.exerciseKey !== null && ex.exerciseKey !== undefined && typeof ex.exerciseKey !== 'string') {
      return { ok: false, error: `Exercise ${i + 1}: invalid exercise key` };
    }
    if (!CATEGORIES.includes(ex.category as typeof CATEGORIES[number])) {
      return { ok: false, error: `Exercise ${i + 1}: invalid category` };
    }
    if (ex.notes !== null && ex.notes !== undefined && (typeof ex.notes !== 'string' || ex.notes.length > 500)) {
      return { ok: false, error: `Exercise ${i + 1}: notes must be 500 characters or fewer` };
    }
    if (
      typeof ex.targetSets !== 'number' ||
      !Number.isInteger(ex.targetSets) ||
      ex.targetSets < 1 ||
      ex.targetSets > MAX_TARGET_SETS
    ) {
      return { ok: false, error: `Exercise ${i + 1}: sets must be 1–${MAX_TARGET_SETS}` };
    }
    if (ex.groupId !== undefined && ex.groupId !== null && (typeof ex.groupId !== 'string' || !isUuid(ex.groupId))) {
      return { ok: false, error: `Exercise ${i + 1}: invalid group id` };
    }
    if (ex.groupKind !== undefined && ex.groupKind !== null && !GROUP_KINDS.includes(ex.groupKind as ExerciseGroupKind)) {
      return { ok: false, error: `Exercise ${i + 1}: invalid group kind` };
    }
    if (ex.groupRounds !== undefined && ex.groupRounds !== null && (typeof ex.groupRounds !== 'number' || !Number.isInteger(ex.groupRounds) || ex.groupRounds < 1 || ex.groupRounds > MAX_GROUP_ROUNDS)) {
      return { ok: false, error: `Exercise ${i + 1}: rounds must be 1–${MAX_GROUP_ROUNDS}` };
    }
    let sets: RoutineSet[] = [];
    if (ex.sets !== undefined && ex.sets !== null) {
      if (!Array.isArray(ex.sets) || ex.sets.length > MAX_TARGET_SETS) {
        return { ok: false, error: `Exercise ${i + 1}: invalid sets` };
      }
      for (const rawSet of ex.sets) {
        const set = readRoutineSet(rawSet);
        if (!set) return { ok: false, error: `Exercise ${i + 1}: invalid sets` };
        sets.push(set);
      }
      if (weightsMode === 'empty') sets = stripRoutineWeights(sets);
    }
    exercises.push({
      name: ex.name.trim(),
      exerciseKey: (ex.exerciseKey as string | null) ?? null,
      category: ex.category as RoutineExercise['category'],
      notes: (ex.notes as string | null) ?? null,
      targetSets: ex.targetSets,
      // Present only when the routine has planned sets: a routine without them keeps the pre-335 shape exactly.
      ...(sets.length > 0 ? { sets: fitRoutineSets(sets, ex.targetSets) } : {}),
      ...(typeof ex.groupId === 'string'
        ? {
            groupId: ex.groupId,
            groupKind: GROUP_KINDS.includes(ex.groupKind as ExerciseGroupKind) ? (ex.groupKind as ExerciseGroupKind) : null,
            groupRounds: typeof ex.groupRounds === 'number' ? ex.groupRounds : null,
          }
        : {}),
    });
  }

  return { ok: true, name: body.name.trim(), weightsMode, exercises: healRoutineGroups(exercises) };
}

/** The group invariants on a routine, healed the same way as a workout's (entries.ts healGroups): a member's planned sets = the rounds. */
export function healRoutineGroups(exercises: RoutineExercise[]): RoutineExercise[] {
  if (!exercises.some(e => e.groupId || e.groupKind || e.groupRounds)) return exercises;
  const asEntries: EntryExercise[] = exercises.map((e, i) => ({
    clientId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    name: e.name,
    exerciseKey: e.exerciseKey,
    category: e.category,
    notes: e.notes,
    sets: Array.from({ length: e.targetSets }, (_, k) => emptyEntrySet(k + 1)),
    groupId: e.groupId ?? null,
    groupKind: e.groupKind ?? null,
    groupRounds: e.groupRounds ?? null,
  }));
  const healed = healGroups(asEntries);
  return healed.map(h => {
    const original = exercises[Number(h.clientId.slice(-12))];
    const grouped = !!h.groupId;
    const targetSets = Math.min(MAX_TARGET_SETS, Math.max(1, grouped ? (h.groupRounds ?? h.sets.length) : original.targetSets));
    return {
      name: original.name,
      exerciseKey: original.exerciseKey,
      category: original.category,
      notes: original.notes,
      targetSets,
      ...(original.sets ? { sets: fitRoutineSets(original.sets, targetSets) } : {}),
      ...(grouped ? { groupId: h.groupId!, groupKind: h.groupKind!, groupRounds: h.groupRounds! } : {}),
    };
  });
}

/**
 * Finish-flow conversion: the count is the plan (a group member's plan is its rounds), and since 335 each set keeps
 * its reps — plus its weight or hold time when the routine is saved "With weights" (the fix: the weight used to be
 * dropped). Distance, rest, media and the tick are never part of a routine.
 */
export function entriesToRoutineExercises(exercises: EntryExercise[], mode: RoutineWeightsMode = 'empty'): RoutineExercise[] {
  return exercises.map(exercise => {
    const targetSets = Math.min(Math.max(exercise.groupId ? (exercise.groupRounds ?? exercise.sets.length) : exercise.sets.length, 1), MAX_TARGET_SETS);
    const planned: RoutineSet[] = exercise.sets.slice(0, targetSets).map(set => {
      const weight = typeof set.weight === 'number' && set.weight > 0 ? set.weight : null;
      return {
        reps: typeof set.reps === 'number' && set.reps > 0 ? set.reps : null,
        weight,
        weightUnit: weight === null ? null : (set.weightUnit ?? 'lbs'),
        durationSeconds: typeof set.durationSeconds === 'number' && set.durationSeconds > 0 ? set.durationSeconds : null,
      };
    });
    const sets = fitRoutineSets(planned.length > 0 ? planned : [{ ...EMPTY_ROUTINE_SET }], targetSets);
    return {
      name: exercise.name,
      exerciseKey: exercise.exerciseKey,
      category: exercise.category,
      notes: exercise.notes,
      targetSets,
      sets: mode === 'weights' ? sets : stripRoutineWeights(sets),
      ...(exercise.groupId ? { groupId: exercise.groupId, groupKind: exercise.groupKind ?? null, groupRounds: exercise.groupRounds ?? null } : {}),
    };
  });
}

/** What a start fills the wells with: `saved` = the routine's planned sets as stored; `empty` = reps only, no weight or hold time. */
export type RoutineFill = 'saved' | 'empty';
export const ROUTINE_FILLS: readonly RoutineFill[] = ['saved', 'empty'];

/**
 * Materialization: each exercise becomes targetSets set rows, with a
 * fresh client id (copy-on-start: the routine and the session share no ids)
 * and the group carried under a FRESH group id per start. Since 335 a set row
 * is PREFILLED from the routine's planned set (never ticked: `completedAt`
 * stays null); a routine with no planned sets seeds empty rows, as before.
 */
export function routineToEntries(exercises: RoutineExercise[], mint: () => string = newId, fill: RoutineFill = 'saved'): EntryExercise[] {
  const groupIds = new Map<string, string>();
  return exercises.map(exercise => {
    const clientId = mint();
    const groupId = exercise.groupId ? (groupIds.get(exercise.groupId) ?? (groupIds.set(exercise.groupId, mint()), groupIds.get(exercise.groupId)!)) : null;
    return {
      clientId,
      name: exercise.name,
      exerciseKey: exercise.exerciseKey,
      category: exercise.category,
      notes: exercise.notes,
      sets: Array.from({ length: exercise.targetSets }, (_, i) => {
        const planned = exercise.sets?.[i];
        if (!planned) return emptyEntrySet(i + 1);
        const keep = fill === 'saved';
        const weight = keep ? planned.weight : null;
        // 336 (Task D): the planned reps are also the set's TARGET — kept when the reps well is typed over, so missed reps can be counted.
        const target = typeof planned.reps === 'number' && planned.reps > 0 ? { targetReps: planned.reps } : {};
        return { ...emptyEntrySet(i + 1), reps: planned.reps, weight, weightUnit: weight === null ? null : (planned.weightUnit ?? 'lbs'), durationSeconds: keep ? planned.durationSeconds : null, ...target };
      }),
      groupId,
      groupKind: groupId ? (exercise.groupKind ?? null) : null,
      groupRounds: groupId ? (exercise.groupRounds ?? exercise.targetSets) : null,
    };
  });
}

/** Supabase select for a routine with nested exercises (routes share it). */
export const ROUTINE_SELECT = `
  id, name, weights_mode, is_favourite, created_at, updated_at,
  exercises:workout_routine_exercises (
    name, exercise_key, category, position, notes, target_sets, group_id, group_kind, group_rounds, sets
  )
`;

/** The routine exercise ROW a route inserts — one spelling for POST, PATCH and PATCH's retry (the retry used to drop the group columns). */
export function routineExerciseRow(routineId: string, profileId: string, exercise: RoutineExercise, position: number): Record<string, unknown> {
  return {
    routine_id: routineId,
    profile_id: profileId,
    name: exercise.name,
    exercise_key: exercise.exerciseKey,
    category: exercise.category,
    position,
    notes: exercise.notes,
    target_sets: exercise.targetSets,
    group_id: exercise.groupId ?? null,
    group_kind: exercise.groupKind ?? null,
    group_rounds: exercise.groupRounds ?? null,
    sets: fitRoutineSets(exercise.sets, exercise.targetSets),
  };
}

export interface ServerRoutineExerciseRow {
  name: string;
  exercise_key: string | null;
  category: 'strength' | 'cardio' | 'mobility' | 'other';
  position: number;
  notes: string | null;
  target_sets: number;
  group_id?: string | null;
  group_kind?: ExerciseGroupKind | null;
  group_rounds?: number | null;
  /** 335. Absent on a select that predates it, and on an event's frozen snapshot made before it. */
  sets?: unknown;
}

/** The planned sets off a row, at exactly `count` long ([] when the row has none, or holds anything malformed). */
export function routineRowSets(raw: unknown, count: number): RoutineSet[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const sets: RoutineSet[] = [];
  for (const one of raw) {
    const set = readRoutineSet(one);
    if (!set) return [];
    sets.push(set);
  }
  return fitRoutineSets(sets, count);
}

/** The routine row's group fields as the RoutineExercise carries them (absent when ungrouped — the pre-260 shape). */
export function routineGroupFields(row: Pick<ServerRoutineExerciseRow, 'group_id' | 'group_kind' | 'group_rounds'>): Pick<RoutineExercise, 'groupId' | 'groupKind' | 'groupRounds'> | Record<string, never> {
  return row.group_id ? { groupId: row.group_id, groupKind: row.group_kind ?? null, groupRounds: row.group_rounds ?? null } : {};
}

export interface ServerRoutineRow {
  id: string;
  name: string;
  weights_mode?: RoutineWeightsMode | null;
  is_favourite?: boolean | null;
  created_at: string;
  updated_at: string;
  exercises?: ServerRoutineExerciseRow[];
}

export function serverToRoutine(row: ServerRoutineRow): WorkoutRoutine {
  return {
    id: row.id,
    name: row.name,
    weightsMode: row.weights_mode === 'weights' ? 'weights' : 'empty',
    isFavourite: row.is_favourite === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    exercises: [...(row.exercises ?? [])]
      .sort((a, b) => a.position - b.position)
      .map(exercise => ({
        name: exercise.name,
        exerciseKey: exercise.exercise_key,
        category: exercise.category,
        notes: exercise.notes,
        targetSets: exercise.target_sets,
        ...(Array.isArray(exercise.sets) && exercise.sets.length > 0 ? { sets: routineRowSets(exercise.sets, exercise.target_sets) } : {}),
        ...routineGroupFields(exercise),
      })),
  };
}
