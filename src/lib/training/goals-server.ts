// The ONE reader and the ONE writer of `training_goals` (migration 343; Training tab redesign, Task F,
// Dec 15 2026). The table is service role only. A goal's value "now" is never stored: it is read from the
// same sources the tab's own numbers come from, so a goal and the lift's page can never disagree:
//   a lift            the athlete's best for it (bests-server: logged sets and tested maxes, warm-ups out)
//   a fitness test    the best recorded value, in the test's direction (athlete_vitals)
//   body weight       the latest weigh-in, in the unit it was entered in (athlete_vitals)
//   workouts a week   workouts and activities since the Monday the reader's browser names
// The rules (progress, reached, the checks) are goals.ts's.

import type { SupabaseClient } from '@supabase/supabase-js';
import { BODY_METRIC_MAP } from '@/lib/body-metrics-config';
import { EXERCISE_MAP } from '@/lib/workout-config';
import { readLiftUnit } from '@/lib/activities/unit-prefs-server';
import { readBestsSources } from '@/lib/workouts/bests-server';
import { describeExercise, sessionBests } from '@/lib/workouts/exercise-list';
import { foldBests, workoutUnit } from '@/lib/workouts/prs';
import { readSessionStarts } from './timeline-server';
import {
  GOAL_SELECT,
  MAX_ACTIVE_GOALS,
  checkTarget,
  goalItemKey,
  goalOfRow,
  goalReached,
  type GoalInput,
  type GoalOption,
  type GoalRow,
  type TrainingGoal,
} from './goals';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is untyped across the app
type Admin = SupabaseClient<any, 'public', any>;

const LB_PER_KG = 2.20462;
const round1 = (n: number) => Math.round(n * 10) / 10;

interface Sources {
  options: GoalOption[];
  byItem: Map<string, GoalOption>;
}

/** Every item a goal can be for, with its value today. `weekStart` is the reader's Monday (ISO), or null. */
async function readSources(admin: Admin, profileId: string, weekStart: string | null): Promise<Sources | null> {
  const [bests, chosenUnit, measured, starts] = await Promise.all([
    readBestsSources(admin, profileId, { visitor: false }),
    readLiftUnit(admin, profileId),
    admin.from('athlete_vitals').select('metric_key, value, value_display, unit, recorded_at').eq('profile_id', profileId).order('recorded_at', { ascending: false }).limit(2000),
    readSessionStarts(admin, profileId, 'owner'),
  ]);
  if (!bests.ok || measured.error || !starts) return null;
  const options: GoalOption[] = [];

  // Lifts: weight when the lift has one, else the longest hold, else the most reps.
  const unit = chosenUnit ?? workoutUnit(bests.workouts.flatMap(s => s.exercises));
  for (const [ref, b] of foldBests(bests.sessions.map(sessionBests))) {
    const name = describeExercise(ref, b.name).name;
    if (b.heaviest !== null && b.heaviest > 0) options.push({ kind: 'lift', itemRef: ref, name, recordKind: 'weight', unit: unit === 'kg' ? 'kg' : 'lbs', current: round1(unit === 'kg' ? b.heaviest / LB_PER_KG : b.heaviest), lowerIsBetter: false, taken: false });
    else if (b.duration !== null && b.duration > 0) options.push({ kind: 'lift', itemRef: ref, name, recordKind: 'duration', unit: 'time', current: Math.round(b.duration), lowerIsBetter: false, taken: false });
    else if (b.reps !== null && b.reps > 0) options.push({ kind: 'lift', itemRef: ref, name, recordKind: 'reps', unit: 'reps', current: Math.round(b.reps), lowerIsBetter: false, taken: false });
  }
  options.sort((a, b) => a.name.localeCompare(b.name));

  // Fitness tests: the best value in the test's direction. A tested max of a lift is that lift's best above.
  type Measured = { metric_key: string; value: number | string | null; value_display: string | null; unit: string | null; recorded_at: string };
  const rows = (measured.data ?? []) as Measured[];
  const tests = new Map<string, number>();
  for (const row of rows) {
    const metric = BODY_METRIC_MAP[row.metric_key];
    if (!metric || metric.lower_is_better === null || EXERCISE_MAP[row.metric_key]) continue;
    const value = row.value === null ? NaN : Number(row.value);
    if (!Number.isFinite(value)) continue;
    const best = tests.get(row.metric_key);
    if (best === undefined || (metric.lower_is_better ? value < best : value > best)) tests.set(row.metric_key, value);
  }
  for (const [key, best] of tests) {
    const metric = BODY_METRIC_MAP[key];
    options.push({ kind: 'test', itemRef: key, name: metric.label, recordKind: null, unit: metric.time_format === 'mm:ss' ? 'time' : metric.time_format === 'decimal_seconds' ? 'sec' : metric.unit, current: best, lowerIsBetter: metric.lower_is_better === true, taken: false });
  }

  // Body weight: the latest weigh-in (rows are newest first), in the unit it was entered in.
  const weighIn = rows.find(r => r.metric_key === 'weight');
  const shown = weighIn ? Number(weighIn.value_display) : NaN;
  const weight = weighIn ? (Number.isFinite(shown) ? shown : Number(weighIn.value)) : NaN;
  options.push({ kind: 'body_weight', itemRef: null, name: 'Body weight', recordKind: null, unit: weighIn?.unit || (unit === 'kg' ? 'kg' : 'lbs'), current: Number.isFinite(weight) ? weight : null, lowerIsBetter: false, taken: false });

  // Workouts a week: this week's count. Without a Monday from the reader, the last seven days.
  const since = weekStart && !Number.isNaN(Date.parse(weekStart)) ? Date.parse(weekStart) : Date.now() - 7 * 86_400_000;
  options.push({ kind: 'workouts_per_week', itemRef: null, name: 'Workouts a week', recordKind: null, unit: 'workouts', current: starts.filter(s => Date.parse(s) >= since).length, lowerIsBetter: false, taken: false });

  return { options, byItem: new Map(options.map(o => [goalItemKey(o.kind, o.itemRef), o])) };
}

export interface GoalsAnswer {
  goals: TrainingGoal[];
  /** What a new goal can be for (the athlete's own asks only). */
  options: GoalOption[];
  activeCount: number;
}

/**
 * The profile's goals that are active or reached, each with its value now. A goal seen at its target for the
 * first time is marked reached here (the one place that happens). null = a read failed.
 */
export async function readGoals(admin: Admin, profileId: string, weekStart: string | null): Promise<GoalsAnswer | null> {
  const [{ data, error }, sources] = await Promise.all([
    admin.from('training_goals').select(GOAL_SELECT).eq('profile_id', profileId).in('state', ['active', 'reached']).order('created_at', { ascending: false }).limit(200),
    readSources(admin, profileId, weekStart),
  ]);
  if (error || !sources) {
    if (error) console.error('[training-goals] read failed:', error.message);
    return null;
  }
  const goals: TrainingGoal[] = [];
  const reachedNow: string[] = [];
  for (const row of (data ?? []) as GoalRow[]) {
    let goal = goalOfRow(row, null);
    const current = sources.byItem.get(goalItemKey(goal.kind, goal.itemRef))?.current ?? null;
    goal = { ...goal, current };
    if (goal.state === 'active' && goalReached(goal.targetValue, current, goal.lowerIsBetter)) {
      reachedNow.push(goal.id);
      goal = { ...goal, state: 'reached', reachedAt: new Date().toISOString() };
    }
    goals.push(goal);
  }
  if (reachedNow.length > 0) {
    const { error: markError } = await admin.from('training_goals').update({ state: 'reached', reached_at: new Date().toISOString() }).in('id', reachedNow).eq('profile_id', profileId).eq('state', 'active');
    if (markError) console.error('[training-goals] mark reached failed:', markError.message);
  }
  const active = new Set(goals.filter(g => g.state === 'active').map(g => goalItemKey(g.kind, g.itemRef)));
  return {
    goals,
    options: sources.options.map(o => ({ ...o, taken: active.has(goalItemKey(o.kind, o.itemRef)) })),
    activeCount: active.size,
  };
}

export type CreateGoalResult = { ok: true; id: string } | { ok: false; status: 400 | 404 | 409 | 500; error: string };

/** A new goal for the profile. The start value, the unit and the direction are read here, never taken from the caller. */
export async function createGoal(admin: Admin, profileId: string, input: GoalInput, weekStart: string | null): Promise<CreateGoalResult> {
  const [sources, { count, error: countError }] = await Promise.all([
    readSources(admin, profileId, weekStart),
    admin.from('training_goals').select('id', { count: 'exact', head: true }).eq('profile_id', profileId).eq('state', 'active'),
  ]);
  if (!sources || countError) return { ok: false, status: 500, error: 'The goal could not be saved. Try again.' };
  if ((count ?? 0) >= MAX_ACTIVE_GOALS) return { ok: false, status: 409, error: `${MAX_ACTIVE_GOALS} goals at a time. Remove one to add another.` };
  const option = sources.byItem.get(goalItemKey(input.kind, input.itemRef));
  if (!option) return { ok: false, status: 404, error: input.kind === 'lift' ? 'That lift has no recorded set yet' : 'That fitness test has no result yet' };
  // Workouts a week counts up from nothing every week; everything else starts where the athlete is today.
  const start = input.kind === 'workouts_per_week' ? 0 : option.current ?? 0;
  const checked = checkTarget(input.kind, start, input.targetValue, option.lowerIsBetter);
  if (!checked.ok) return { ok: false, status: 400, error: checked.error };
  const { data, error } = await admin
    .from('training_goals')
    .insert({
      profile_id: profileId,
      kind: input.kind,
      item_ref: input.itemRef,
      item_name: option.name,
      record_kind: option.recordKind,
      unit: option.unit,
      start_value: start,
      target_value: input.targetValue,
      lower_is_better: checked.lowerIsBetter,
      target_date: input.targetDate,
    })
    .select('id')
    .single();
  if (error) {
    // 23505: the one-active-goal-per-item index.
    if (error.code === '23505') return { ok: false, status: 409, error: 'You already have a goal for that. Remove it to set a new one.' };
    console.error('[training-goals] insert failed:', error.message);
    return { ok: false, status: 500, error: 'The goal could not be saved. Try again.' };
  }
  return { ok: true, id: (data as { id: string }).id };
}

/** Remove a goal: the row stays (state = removed). false = not this profile's, or already removed. */
export async function removeGoal(admin: Admin, profileId: string, goalId: string): Promise<boolean | null> {
  const { data, error } = await admin
    .from('training_goals')
    .update({ state: 'removed', removed_at: new Date().toISOString() })
    .eq('id', goalId)
    .eq('profile_id', profileId)
    .neq('state', 'removed')
    .select('id');
  if (error) {
    console.error('[training-goals] remove failed:', error.message);
    return null;
  }
  return (data ?? []).length > 0;
}
