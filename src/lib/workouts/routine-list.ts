// ── Training → Routines: the list and the builder's rules (Training tab redesign, Task E, Dec 15 2026) — pure ──
// The athlete's own routines: searched by name, sorted by one of four keys with favourites always first, read
// twenty at a time. A routine's quick preview is one line an exercise ("3 × 8 · 185 lbs", or "no weight").
// The builder's steppers (sets 1–10, reps 1–50), its reorder, and its quick-add row. Nothing here reads or
// writes: the route sorts with these, the screen draws with these.

import type { RoutineExercise, RoutineSet, WorkoutRoutine } from './routines';

export type RoutineSort = 'all' | 'favourites' | 'recent' | 'az';
export const ROUTINE_SORTS: ReadonlyArray<{ id: RoutineSort; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'favourites', label: 'Favourites' },
  { id: 'recent', label: 'Recent' },
  { id: 'az', label: 'A to Z' },
];
export const isRoutineSort = (v: unknown): v is RoutineSort => ROUTINE_SORTS.some(s => s.id === v);

/** The list is read this many at a time. */
export const ROUTINE_PAGE = 20;

type Listed = Pick<WorkoutRoutine, 'id' | 'name' | 'isFavourite' | 'createdAt' | 'lastDoneAt'>;

/** The routines whose name holds the words typed (case and outer spaces ignored). Nothing typed = all of them. */
export function searchRoutines<T extends Listed>(routines: T[], query: string | null | undefined): T[] {
  const q = (query ?? '').trim().toLowerCase();
  return q ? routines.filter(r => r.name.toLowerCase().includes(q)) : routines;
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);
const byName = (a: Listed, b: Listed) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);
const byMade = (a: Listed, b: Listed) => time(b.createdAt) - time(a.createdAt) || byName(a, b);

/**
 * The list in order. Favourites are grouped first under every key.
 *   all         the newest made first (a routine keeps its place when it is edited or made a favourite)
 *   favourites  the favourites only
 *   recent      the last done first; a routine never done comes after every one that was
 *   az          by name
 */
export function sortRoutines<T extends Listed>(routines: T[], sort: RoutineSort): T[] {
  const list = sort === 'favourites' ? routines.filter(r => r.isFavourite) : [...routines];
  const order = sort === 'az' ? byName : sort === 'recent' ? (a: Listed, b: Listed) => time(b.lastDoneAt) - time(a.lastDoneAt) || byMade(a, b) : byMade;
  return list.sort((a, b) => Number(b.isFavourite) - Number(a.isFavourite) || order(a, b));
}

/** One page of the list, and where the next one starts (null at the end). */
export function pageRoutines<T>(list: T[], offset: number, limit: number = ROUTINE_PAGE): { items: T[]; next: number | null } {
  const from = Math.max(0, Math.floor(offset) || 0);
  const items = list.slice(from, from + limit);
  return { items, next: from + items.length < list.length ? from + items.length : null };
}

/** The row's colour tile: one of the workout look's six area colours, always the same one for a routine. Nothing is stored. */
export function routineColourIndex(id: string): number {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum = (sum * 31 + id.charCodeAt(i)) % 9973;
  return (sum % 6) + 1;
}

/** "5 exercises · 14 sets". */
export function routineCounts(exercises: Pick<RoutineExercise, 'targetSets'>[]): string {
  const sets = exercises.reduce((n, e) => n + e.targetSets, 0);
  return `${exercises.length} ${exercises.length === 1 ? 'exercise' : 'exercises'} · ${sets} ${sets === 1 ? 'set' : 'sets'}`;
}

export interface RoutineLine {
  name: string;
  /** "3 × 8", "3 × 0:45", "3 sets" (the reps differ, or none were planned). */
  scheme: string;
  /** "185 lbs", "80 kg", "0:45"; "no weight" when the routine holds none for this exercise. */
  weight: string;
  hasWeight: boolean;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const trimmed = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The quick preview: one line an exercise with its sets, reps and the saved weight (the heaviest planned set, in the
 * unit it was saved in). A routine saved without weights, and an exercise that has none, reads "no weight".
 */
export function routineLines(exercises: RoutineExercise[]): RoutineLine[] {
  return exercises.map(e => {
    const sets: RoutineSet[] = e.sets ?? [];
    const reps = sets.map(s => s.reps ?? 0);
    const holds = sets.map(s => s.durationSeconds ?? 0);
    const sameReps = reps.length > 0 && reps[0] > 0 && reps.every(r => r === reps[0]);
    const sameHold = holds.length > 0 && holds[0] > 0 && holds.every(h => h === holds[0]);
    const scheme = sameReps ? `${e.targetSets} × ${reps[0]}` : sameHold && !reps.some(r => r > 0) ? `${e.targetSets} × ${clock(holds[0])}` : `${e.targetSets} ${e.targetSets === 1 ? 'set' : 'sets'}`;
    let top: RoutineSet | null = null;
    for (const s of sets) {
      if ((s.weight ?? 0) <= 0) continue;
      const lbs = s.weightUnit === 'kg' ? s.weight! * 2.2046226218 : s.weight!;
      const topLbs = top ? (top.weightUnit === 'kg' ? top.weight! * 2.2046226218 : top.weight!) : 0;
      if (lbs > topLbs) top = s;
    }
    return {
      name: e.name,
      scheme,
      weight: top ? `${trimmed(top.weight!)} ${top.weightUnit === 'kg' ? 'kg' : 'lbs'}` : 'no weight',
      hasWeight: top !== null,
    };
  });
}

// ── The builder ──────────────────────────────────────────────────────────────

export const BUILDER_SETS = { min: 1, max: 10 } as const;
export const BUILDER_REPS = { min: 1, max: 50 } as const;
/** A new exercise starts at 3 sets of 8. */
export const BUILDER_DEFAULT = { sets: 3, reps: 8 } as const;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
const blank = (reps: number | null): RoutineSet => ({ reps, weight: null, weightUnit: null, durationSeconds: null });

/** The reps the stepper shows: the first planned set's, or null when the exercise has none (a hold, or a routine made before reps were kept). */
export function exerciseReps(e: Pick<RoutineExercise, 'sets'>): number | null {
  const first = e.sets?.find(s => (s.reps ?? 0) > 0);
  return first ? first.reps : null;
}

/** The set count stepped: a new set copies the last planned one (its reps and its weight), a removed one is the last. A grouped exercise's count is its rounds. */
export function withSetCount(e: RoutineExercise, count: number): RoutineExercise {
  const targetSets = clamp(count, BUILDER_SETS.min, BUILDER_SETS.max);
  const had = e.sets ?? [];
  const sets = had.length === 0 ? undefined : Array.from({ length: targetSets }, (_, i) => ({ ...(had[i] ?? had[had.length - 1]) }));
  return { ...e, targetSets, ...(sets ? { sets } : {}), ...(e.groupId ? { groupRounds: targetSets } : {}) };
}

/** The reps stepped: every planned set takes the number (their weights stay). */
export function withReps(e: RoutineExercise, reps: number): RoutineExercise {
  const next = clamp(reps, BUILDER_REPS.min, BUILDER_REPS.max);
  const had = e.sets ?? [];
  const sets = Array.from({ length: e.targetSets }, (_, i) => ({ ...(had[i] ?? blank(null)), reps: next }));
  return { ...e, sets };
}

/** A picked exercise as the builder adds it: 3 sets of 8, no weight. An exercise measured in time or distance gets no reps. */
export function builderExercise(picked: Pick<RoutineExercise, 'name' | 'exerciseKey' | 'category' | 'notes'>, counted: boolean): RoutineExercise {
  return {
    name: picked.name,
    exerciseKey: picked.exerciseKey,
    category: picked.category,
    notes: picked.notes ?? null,
    targetSets: BUILDER_DEFAULT.sets,
    ...(counted ? { sets: Array.from({ length: BUILDER_DEFAULT.sets }, () => blank(BUILDER_DEFAULT.reps)) } : {}),
  };
}

/** The row at `from` put at `to` (a drag, or one step with an arrow key). Out of range changes nothing. */
export function moveRow<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

/** "Remember my weights" off: every planned weight and hold time is dropped, the reps stay. */
export function withoutWeights(exercises: RoutineExercise[]): RoutineExercise[] {
  return exercises.map(e => (e.sets ? { ...e, sets: e.sets.map(s => blank(s.reps)) } : e));
}

/** Does any planned set hold a weight or a hold time? (The switch is only offered when there is something to remember.) */
export function hasWeights(exercises: RoutineExercise[]): boolean {
  return exercises.some(e => (e.sets ?? []).some(s => (s.weight ?? 0) > 0 || (s.durationSeconds ?? 0) > 0));
}

/**
 * "Build a routine for these" (the muscle map's least trained muscles): one catalog exercise a muscle, never the
 * same one for two. The most specific wins: an exercise that trains the muscle as a main muscle, the one with
 * the fewest main muscles first (a curl for the biceps before a chin-up); else one that assists it, the one
 * with the fewest muscles in all; ties go to the catalog's order. A muscle nothing trains is left out.
 */
export function exercisesForMuscles(
  muscles: readonly string[],
  catalog: ReadonlyArray<{ key: string; label: string; category: RoutineExercise['category'] }>,
  tags: Readonly<Record<string, { primary: readonly string[]; secondary: readonly string[] }>>
): Array<Pick<RoutineExercise, 'name' | 'exerciseKey' | 'category' | 'notes'>> {
  const picked = new Set<string>();
  const out: Array<Pick<RoutineExercise, 'name' | 'exerciseKey' | 'category' | 'notes'>> = [];
  for (const muscle of muscles) {
    const free = catalog.filter(c => !picked.has(c.key) && tags[c.key]);
    // Array.sort is stable: equal sizes keep the catalog's order.
    const main = free.filter(c => tags[c.key].primary.includes(muscle)).sort((a, b) => tags[a.key].primary.length - tags[b.key].primary.length);
    const size = (key: string) => tags[key].primary.length + tags[key].secondary.length;
    const one = main[0] ?? free.filter(c => tags[c.key].secondary.includes(muscle)).sort((a, b) => size(a.key) - size(b.key))[0];
    if (!one) continue;
    picked.add(one.key);
    out.push({ name: one.label, exerciseKey: one.key, category: one.category, notes: null });
  }
  return out;
}

export interface QuickAdd {
  ref: string;
  name: string;
  exerciseKey: string | null;
  category: RoutineExercise['category'];
}

/** The quick-add row: the athlete's most used exercises that are not in the routine yet, most used first, six at most. */
export function quickAdds(mostUsed: QuickAdd[], inRoutine: Array<{ ref: string }>, limit = 6): QuickAdd[] {
  const have = new Set(inRoutine.map(e => e.ref));
  const seen = new Set<string>();
  const out: QuickAdd[] = [];
  for (const one of mostUsed) {
    if (have.has(one.ref) || seen.has(one.ref)) continue;
    seen.add(one.ref);
    out.push(one);
    if (out.length >= limit) break;
  }
  return out;
}
