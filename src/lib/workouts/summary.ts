/**
 * Workout summary computation + display formatting. Pure — used by the
 * finish screen, workout cards, and the denormalized posts.stats_data chip.
 */

import type { EntryExercise, EntrySet, SetMedia } from './entries';
import { exerciseRefOf } from '@/lib/workout-config';
import { workSets } from './set-fields';
import { muscleSets, type MuscleCount } from './muscles';
import { LBS_PER_KG, shownUnit, shownVolume, shownWeight, unitWord, type LiftUnit } from './weight-unit';

const KG_TO_LBS = LBS_PER_KG;

/** Max media items attachable to a shared workout post. */
export const MAX_POST_MEDIA = 10;

export interface WorkoutSummary {
  exerciseCount: number;
  /** Sets that carry any data (reps, weight, duration, or distance). */
  totalSets: number;
  /** Σ reps × weight across all sets, kg converted to lbs. */
  totalVolumeLbs: number;
  /** Headline set, e.g. "Bench Press 185 lbs × 5" — heaviest weighted set. */
  topLine: string | null;
  /** Keyed by exercise_key when present, else normalized name — free-text
   *  "Bench Press" and catalog bench_press must not fork one lift. */
  perExerciseBest: Record<string, { maxWeightLbs: number | null; maxReps: number | null }>;
  // ── Workout screen PR 5 (Oct 12 2026) — optional: callers before it built literals without them. ──
  /** Volume per exercise, in order (the exercises with any volume). */
  perExerciseVolume?: Array<{ clientId: string; name: string; volumeLbs: number }>;
  /** Σ of the sets' recorded rests (260 `restSeconds`) — derived, never stored on the session. */
  restSeconds?: number;
  /** How many rests were recorded. */
  restCount?: number;
  /** restSeconds / restCount, rounded; null when no rest was recorded. */
  avgRestS?: number | null;
  /** The supersets and circuits, in order, with the rounds every member completed. */
  groups?: Array<{ groupId: string; kind: 'superset' | 'circuit'; rounds: number; completed: number; names: string[] }>;
  /** 336 (Task C): how many sets were personal bests when ticked. */
  pbCount?: number;
  /** 336: the exercises (by name, in order) that had one. */
  pbExercises?: string[];
  /** The most notable personal best, as the card's label says it ("Bench Press 105 lbs × 5"): heaviest weight first, then most reps, then longest hold. */
  pbLine?: string;
  /** 336 (Task E): hard sets per muscle, highest first — only when an exercise has muscle tags. */
  muscles?: MuscleCount[];
}

/** A set with something in it (reps, weight, a time or a distance above 0). Rest is never data. */
export function setHasData(s: EntryExercise['sets'][number]): boolean {
  return (
    (s.reps !== null && s.reps > 0) ||
    (s.weight !== null && s.weight > 0) ||
    (s.durationSeconds !== null && s.durationSeconds > 0) ||
    (s.distance !== null && s.distance > 0)
  );
}

/** Canonical weight conversion — the ONE source of truth (also used by
 *  the dashboard stats). */
export function toLbs(weight: number, unit: 'lbs' | 'kg' | null): number {
  return unit === 'kg' ? weight * KG_TO_LBS : weight;
}

/**
 * How notable a personal-best set is, for the card's one label (Dec 9 2026):
 * a weighted set before a reps-only set before a hold (`kind` 0, 1, 2); within
 * a kind the heavier / the more reps / the longer wins, reps breaking a tie on weight.
 */
interface PbRank { kind: 0 | 1 | 2; value: number; tie: number; text: string }

function pbRankOf(set: EntrySet): PbRank | null {
  const reps = set.reps !== null && set.reps > 0 ? set.reps : 0;
  if (set.weight !== null && set.weight > 0) {
    return { kind: 0, value: toLbs(set.weight, set.weightUnit), tie: reps, text: `${set.weight} ${set.weightUnit === 'kg' ? 'kg' : 'lbs'}${reps > 0 ? ` × ${reps}` : ''}` };
  }
  if (reps > 0) return { kind: 1, value: reps, tie: 0, text: `× ${reps}` };
  const hold = set.durationSeconds !== null && set.durationSeconds > 0 ? set.durationSeconds : 0;
  if (hold > 0) return { kind: 2, value: hold, tie: 0, text: `${Math.floor(hold / 60)}:${String(Math.floor(hold % 60)).padStart(2, '0')}` };
  return null;
}

/**
 * This workout's volume against the previous session of the SAME routine
 * (Dec 9 2026): what the card's progress line says. Null when there is no
 * earlier session, no routine name, or the two are equal — then no line.
 * Volume only: nothing personal (rest, reps left, suggestions) is in it.
 */
export interface RoutineProgress { routine: string; diffLbs: number }

export function routineProgress(volumeLbs: number, previousLbs: number | null | undefined, routine: string | null | undefined): RoutineProgress | null {
  const name = routine?.trim();
  if (!name || typeof previousLbs !== 'number' || !Number.isFinite(previousLbs)) return null;
  const diffLbs = Math.round(volumeLbs - previousLbs);
  return diffLbs === 0 ? null : { routine: name, diffLbs };
}

/**
 * The volume of the routine's session BEFORE this one, from the routine's
 * finished sessions given newest first: the first that is not this workout
 * and (when this workout's start is known) started earlier. Null with none.
 */
export function previousSessionVolume(
  sessions: ReadonlyArray<{ id: string; startedAt: string; exercises: EntryExercise[] }>,
  currentId: string,
  currentStartedAt?: string | null
): number | null {
  const before = currentStartedAt ? Date.parse(currentStartedAt) : NaN;
  const previous = sessions.find(s => s.id !== currentId && (Number.isNaN(before) || Date.parse(s.startedAt) < before));
  return previous ? computeSummary(previous.exercises).totalVolumeLbs : null;
}

/** "▲ 495 lbs vs last Push day" / "▼ 120 lbs vs last Push day". The arrow says the direction, not the colour alone. */
export function routineProgressText(p: RoutineProgress, unit: LiftUnit = 'lb'): string {
  return `${p.diffLbs > 0 ? '▲' : '▼'} ${formatVolume(Math.abs(p.diffLbs), unit)} vs last ${p.routine}`;
}

/** What a post stored (`stats_data.routine_progress`) back as the rule's shape; anything else is null. */
export function routineProgressOf(raw: unknown): RoutineProgress | null {
  const r = raw as { routine?: unknown; diff_lbs?: unknown } | null;
  if (!r || typeof r.routine !== 'string' || !r.routine.trim() || typeof r.diff_lbs !== 'number' || !Number.isFinite(r.diff_lbs) || Math.round(r.diff_lbs) === 0) return null;
  return { routine: r.routine.trim(), diffLbs: Math.round(r.diff_lbs) };
}

export function computeSummary(exercises: EntryExercise[]): WorkoutSummary {
  let totalSets = 0;
  let totalVolumeLbs = 0;
  let topLine: string | null = null;
  let topWeightLbs = 0;
  let pbCount = 0;
  const pbExercises: string[] = [];
  let pbBest: PbRank | null = null;
  let pbLine: string | null = null;
  const perExerciseBest: WorkoutSummary['perExerciseBest'] = {};

  for (const exercise of exercises) {
    let maxWeightLbs: number | null = null;
    let maxReps: number | null = null;

    // 336: a warm up is not work — it is left out of the count, the volume, the top set and the bests.
    for (const set of workSets(exercise.sets)) {
      if (!setHasData(set)) continue;
      totalSets++;
      if (set.isPb && set.completedAt) {
        pbCount += 1;
        if (!pbExercises.includes(exercise.name)) pbExercises.push(exercise.name);
        const rank = pbRankOf(set);
        if (rank && (pbBest === null || rank.kind < pbBest.kind || (rank.kind === pbBest.kind && (rank.value > pbBest.value || (rank.value === pbBest.value && rank.tie > pbBest.tie))))) {
          pbBest = rank;
          pbLine = `${exercise.name} ${rank.text}`;
        }
      }

      if (set.reps !== null && set.reps > 0 && (maxReps === null || set.reps > maxReps)) {
        maxReps = set.reps;
      }
      if (set.weight !== null && set.weight > 0) {
        const lbs = toLbs(set.weight, set.weightUnit);
        if (maxWeightLbs === null || lbs > maxWeightLbs) maxWeightLbs = lbs;
        if (set.reps !== null && set.reps > 0) {
          totalVolumeLbs += set.reps * lbs;
        }
        if (lbs > topWeightLbs) {
          topWeightLbs = lbs;
          const unitLabel = set.weightUnit === 'kg' ? 'kg' : 'lbs';
          const repsPart = set.reps !== null && set.reps > 0 ? ` × ${set.reps}` : '';
          topLine = `${exercise.name} ${set.weight} ${unitLabel}${repsPart}`;
        }
      }
    }

    if (maxWeightLbs !== null || maxReps !== null) {
      const key = exerciseRefOf(exercise.exerciseKey, exercise.name);
      const existing = perExerciseBest[key];
      perExerciseBest[key] = existing
        ? {
            maxWeightLbs:
              maxWeightLbs === null ? existing.maxWeightLbs
                : existing.maxWeightLbs === null ? maxWeightLbs
                  : Math.max(existing.maxWeightLbs, maxWeightLbs),
            maxReps:
              maxReps === null ? existing.maxReps
                : existing.maxReps === null ? maxReps
                  : Math.max(existing.maxReps, maxReps),
          }
        : { maxWeightLbs, maxReps };
    }
  }

  // PR 5: volume per exercise, the rests, the groups' rounds completed.
  const perExerciseVolume: NonNullable<WorkoutSummary['perExerciseVolume']> = [];
  let restSeconds = 0;
  let restCount = 0;
  for (const exercise of exercises) {
    let volume = 0;
    for (const set of exercise.sets) {
      if (set.setType !== 'warmup' && set.weight !== null && set.weight > 0 && set.reps !== null && set.reps > 0) volume += set.reps * toLbs(set.weight, set.weightUnit);
      if (typeof set.restSeconds === 'number' && set.restSeconds > 0) {
        restSeconds += set.restSeconds;
        restCount += 1;
      }
    }
    if (volume > 0) perExerciseVolume.push({ clientId: exercise.clientId, name: exercise.name, volumeLbs: Math.round(volume) });
  }
  const groups: NonNullable<WorkoutSummary['groups']> = [];
  let i = 0;
  while (i < exercises.length) {
    const e = exercises[i];
    if (!e.groupId) { i += 1; continue; }
    let j = i;
    while (j < exercises.length && exercises[j].groupId === e.groupId) j += 1;
    if (j - i >= 2) {
      const members = exercises.slice(i, j);
      const rounds = e.groupRounds ?? Math.max(1, ...members.map(m => m.sets.length));
      let completed = 0;
      for (let k = 0; k < rounds; k++) if (members.every(m => m.sets[k] && setHasData(m.sets[k]))) completed += 1;
      groups.push({ groupId: e.groupId, kind: e.groupKind ?? 'circuit', rounds, completed, names: members.map(m => m.name) });
    }
    i = j;
  }

  const muscles = muscleSets(exercises);

  return {
    exerciseCount: exercises.length,
    totalSets,
    totalVolumeLbs: Math.round(totalVolumeLbs),
    topLine,
    perExerciseBest,
    perExerciseVolume,
    restSeconds,
    restCount,
    avgRestS: restCount > 0 ? Math.round(restSeconds / restCount) : null,
    groups,
    // Only when there is one: a summary without a best keeps the keys it always had.
    ...(pbCount > 0 ? { pbCount, pbExercises, ...(pbLine ? { pbLine } : {}) } : {}),
    ...(muscles.length > 0 ? { muscles } : {}),
  };
}

/** Stopwatch display: "47:12", "1:02:45". */
export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, '0') : String(minutes);
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Human duration: "47 min", "1 h 2 min". */
export function formatDuration(totalSeconds: number): string {
  // Round the WHOLE time to minutes, then split it. Rounding the minutes on their own made
  // 59:59 read "60 min" and 1:59:50 read "1 h 60 min" (Dec 10 2026).
  const total = Math.round(Math.max(0, Math.floor(totalSeconds)) / 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${Math.max(1, minutes)} min`;
  if (minutes === 0) return `${hours} h`;
  return `${hours} h ${minutes} min`;
}

/** "12,450 lbs"; in the reader's lifting unit when one is given ("5,647 kg"). The total itself is always pounds. */
export function formatVolume(lbs: number, unit: LiftUnit = 'lb'): string {
  return `${shownVolume(lbs, unit)} ${unitWord(unit)}`;
}

/** "12,450 lbs" → the number and its unit apart, for a narrow readout whose label carries the unit; anything else is returned whole. */
export function splitUnit(text: string): { value: string; unit: string | null } {
  const m = /^([\d.,]+)\s+([a-z]+)$/i.exec(text.trim());
  return m ? { value: m[1], unit: m[2] } : { value: text, unit: null };
}

/** "5 reps × 185 lbs", "3:00", "3 mi × 24:00" — one set's data as a line. The weight is in the reader's lifting unit when one is given, else as it was logged. */
export function formatSetLine(set: EntrySet, unit?: LiftUnit | null): string {
  const parts: string[] = [];
  if (set.reps !== null && set.reps > 0) parts.push(`${set.reps} reps`);
  if (set.weight !== null && set.weight > 0) parts.push(`${shownWeight(set.weight, set.weightUnit, unit)} ${unitWord(shownUnit(set.weightUnit, unit))}`);
  if (set.durationSeconds !== null && set.durationSeconds > 0) parts.push(formatElapsed(set.durationSeconds));
  if (set.distance !== null && set.distance > 0) parts.push(`${set.distance} ${set.distanceUnit ?? 'mi'}`);
  return parts.join(' × ') || '—';
}

/**
 * One exercise as ONE line of a post's "Sets" list (the gym redesign, Dec 8
 * 2026, A6): "3 × 5 · 105" when every set is the same; otherwise the count
 * and the heaviest (or longest) set. Only sets that carry data count. The
 * weight's unit is written only for kg (lbs is the unmarked default).
 */
export function exerciseSummaryLine(sets: EntrySet[], unit?: LiftUnit | null): string {
  const done = workSets(sets).filter(setHasData); // 336: warm ups are not in the line
  if (done.length === 0) return '—';
  const n = done.length;
  // In the reader's lifting unit when one is given, else as logged. "Heaviest" is compared in pounds.
  const weightOf = (s: EntrySet) => `${shownWeight(s.weight ?? 0, s.weightUnit, unit)}${shownUnit(s.weightUnit, unit) === 'kg' ? ' kg' : ''}`;
  const lifted = done.filter(s => (s.reps ?? 0) > 0);
  if (lifted.length === n) {
    const first = done[0];
    const same = done.every(s => s.reps === first.reps && (s.weight ?? 0) === (first.weight ?? 0) && s.weightUnit === first.weightUnit);
    if (same) return (first.weight ?? 0) > 0 ? `${n} × ${first.reps} · ${weightOf(first)}` : `${n} × ${first.reps}`;
    const weighted = done.filter(s => (s.weight ?? 0) > 0);
    if (weighted.length > 0) {
      const top = weighted.reduce((a, b) => (toLbs(b.weight ?? 0, b.weightUnit) > toLbs(a.weight ?? 0, a.weightUnit) ? b : a));
      return `${n} sets · top ${top.reps} × ${weightOf(top)}`;
    }
    return `${n} sets`;
  }
  const held = done.filter(s => (s.durationSeconds ?? 0) > 0);
  if (held.length === n) {
    const first = done[0];
    if (done.every(s => s.durationSeconds === first.durationSeconds)) return `${n} × ${formatElapsed(first.durationSeconds ?? 0)}`;
    return `${n} sets · longest ${formatElapsed(Math.max(...done.map(s => s.durationSeconds ?? 0)))}`;
  }
  return n === 1 ? '1 set' : `${n} sets`;
}

export interface CollectedMedia extends SetMedia {
  exerciseName: string;
  setNumber: number;
  /** Where the clip lives (workout capture round PR 2, Oct 8 2026) — the
   *  share step edits and removes a clip IN its set by these. */
  exerciseIndex: number;
  setIndex: number;
  mediaIndex: number;
}

/** All set media across the workout, ordered by exercise then set number. */
export function collectWorkoutMedia(exercises: EntryExercise[]): CollectedMedia[] {
  const collected: CollectedMedia[] = [];
  exercises.forEach((exercise, exerciseIndex) => {
    exercise.sets.forEach((set, setIndex) => {
      (set.media ?? []).forEach((media, mediaIndex) => {
        collected.push({ ...media, exerciseName: exercise.name, setNumber: set.setNumber, exerciseIndex, setIndex, mediaIndex });
      });
    });
  });
  return collected;
}

/**
 * The denormalized `posts.stats_data` payload for a shared workout — the
 * shape WorkoutPostCard renders in the feed. Built here (not inline at the
 * share site) so the calendar's preview of an UNSHARED workout can render
 * the exact same card without the two ever drifting apart.
 */
export function buildWorkoutStatsData(input: {
  sessionId: string;
  title: string | null;
  /** NULL for an untimed workout (260): the key is OMITTED, never 0 ("1 min"). */
  durationSeconds: number | null;
  summary: WorkoutSummary;
  /** PRs the athlete confirmed at finish — display data only; the field is
   *  omitted entirely when empty so old posts' shape stays byte-identical. */
  prs?: Array<{ label: string; display: string }>;
  /** `routineProgress(...)`: the workout was started from a routine that has an earlier session with a different volume. */
  routineProgress?: RoutineProgress | null;
}): Record<string, unknown> {
  return {
    type: 'workout_session',
    workout_session_id: input.sessionId,
    title: input.title?.trim() || 'Workout',
    ...(input.durationSeconds === null ? {} : { duration_seconds: input.durationSeconds }),
    exercise_count: input.summary.exerciseCount,
    total_sets: input.summary.totalSets,
    total_volume_lbs: input.summary.totalVolumeLbs,
    top_line: input.summary.topLine,
    ...(input.prs && input.prs.length > 0
      ? { prs: input.prs.map(pr => ({ label: pr.label, display: pr.display })) }
      : {}),
    // PR 5: the rests, the active time and the groups — ONLY when present, so
    // an older workout's post keeps its shape byte-identical.
    ...(input.summary.restSeconds && input.summary.restSeconds > 0
      ? {
          rest_seconds: input.summary.restSeconds,
          ...(input.summary.avgRestS ? { avg_rest_seconds: input.summary.avgRestS } : {}),
          ...(input.durationSeconds !== null && input.durationSeconds > input.summary.restSeconds ? { active_seconds: input.durationSeconds - input.summary.restSeconds } : {}),
        }
      : {}),
    ...(input.summary.groups && input.summary.groups.length > 0
      ? { groups: input.summary.groups.map(g => ({ kind: g.kind, rounds: g.rounds, completed: g.completed, names: g.names })) }
      : {}),
    ...(input.summary.perExerciseVolume && input.summary.perExerciseVolume.length > 1
      ? { per_exercise_volume_lbs: input.summary.perExerciseVolume.map(v => ({ name: v.name, volume_lbs: v.volumeLbs })) }
      : {}),
    // 336 (Task C): personal bests — ONLY when there is one, so every older post keeps its shape.
    ...(input.summary.pbCount && input.summary.pbCount > 0
      ? { pb_count: input.summary.pbCount, pb_exercises: input.summary.pbExercises ?? [], ...(input.summary.pbLine ? { pb_line: input.summary.pbLine } : {}) }
      : {}),
    // Dec 9 2026: the volume against the routine's previous session — ONLY when there is a difference to say.
    ...(input.routineProgress ? { routine_progress: { routine: input.routineProgress.routine, diff_lbs: input.routineProgress.diffLbs } } : {}),
    // 336 (Task E): hard sets per muscle — ONLY when there are any.
    ...(input.summary.muscles && input.summary.muscles.length > 0 ? { muscles: input.summary.muscles.map(m => ({ group: m.group, sets: m.sets, ...(m.main === undefined ? {} : { main: m.main }) })) } : {}),
  };
}
