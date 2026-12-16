// Training goals (Training tab redesign, Task F, Dec 15 2026; table `training_goals`, migration 343).
// PURE: no imports. The reader and writer are goals-server.ts; every rule here is pinned by
// src/lib/__tests__/training-goals.test.ts.
//
// A goal is for a lift, a fitness test, body weight or workouts a week. It keeps the value on the day it was
// made (start), a target and an optional date. Progress is (current - start) / (target - start), held between
// 0 and 100%: the same formula serves a value that must rise and one that must fall (a time to beat, a
// weight to come down to), because the target then sits below the start. Goals are the athlete's alone.

export type GoalKind = 'lift' | 'test' | 'body_weight' | 'workouts_per_week';
export type GoalState = 'active' | 'reached' | 'removed';
/** What is measured for a lift. */
export type GoalRecordKind = 'weight' | 'reps' | 'duration';

export const GOAL_KINDS: ReadonlyArray<{ id: GoalKind; label: string }> = [
  { id: 'lift', label: 'A lift' },
  { id: 'test', label: 'A fitness test' },
  { id: 'body_weight', label: 'Body weight' },
  { id: 'workouts_per_week', label: 'Workouts a week' },
];

export function isGoalKind(v: unknown): v is GoalKind {
  return v === 'lift' || v === 'test' || v === 'body_weight' || v === 'workouts_per_week';
}

/** The most goals an athlete works toward at once: the card's three bars. */
export const MAX_ACTIVE_GOALS = 3;
/** How many reached goals stay on the card under the active ones, newest first, until removed. */
export const REACHED_GOALS_SHOWN = 3;

export interface TrainingGoal {
  id: string;
  kind: GoalKind;
  /** The lift's ref or the test's key; null for body weight and workouts a week. */
  itemRef: string | null;
  itemName: string;
  recordKind: GoalRecordKind | null;
  /** lbs, kg, reps, time (seconds, written m:ss), sec, a test's own unit, or workouts. */
  unit: string;
  startValue: number;
  targetValue: number;
  lowerIsBetter: boolean;
  /** YYYY-MM-DD, or null. */
  targetDate: string | null;
  state: GoalState;
  createdAt: string;
  reachedAt: string | null;
  /** The value now, from the same sources the tab's own numbers come from; null when there is none yet. */
  current: number | null;
}

export interface GoalRow {
  id: string;
  kind: string;
  item_ref: string | null;
  item_name: string;
  record_kind: string | null;
  unit: string;
  start_value: number | string;
  target_value: number | string;
  lower_is_better: boolean | null;
  target_date: string | null;
  state: string;
  created_at: string;
  reached_at: string | null;
}

export const GOAL_SELECT = 'id, kind, item_ref, item_name, record_kind, unit, start_value, target_value, lower_is_better, target_date, state, created_at, reached_at';

export function goalOfRow(row: GoalRow, current: number | null): TrainingGoal {
  return {
    id: row.id,
    kind: isGoalKind(row.kind) ? row.kind : 'lift',
    itemRef: row.item_ref,
    itemName: row.item_name,
    recordKind: row.record_kind === 'weight' || row.record_kind === 'reps' || row.record_kind === 'duration' ? row.record_kind : null,
    unit: row.unit,
    startValue: Number(row.start_value),
    targetValue: Number(row.target_value),
    lowerIsBetter: row.lower_is_better === true,
    targetDate: row.target_date ? row.target_date.slice(0, 10) : null,
    state: row.state === 'reached' || row.state === 'removed' ? row.state : 'active',
    createdAt: row.created_at,
    reachedAt: row.reached_at,
    current,
  };
}

/** The item a goal is for, as one word: one ACTIVE goal per item. */
export function goalItemKey(kind: GoalKind, itemRef: string | null): string {
  return `${kind}:${itemRef ?? ''}`;
}

/** Progress as a whole percent, 0 to 100. No value yet is 0. */
export function goalProgress(start: number, target: number, current: number | null): number {
  if (current === null || !Number.isFinite(current) || target === start) return 0;
  const done = ((current - start) / (target - start)) * 100;
  return Math.round(Math.min(100, Math.max(0, done)));
}

/** Met: at the target or past it, in the goal's direction. */
export function goalReached(target: number, current: number | null, lowerIsBetter: boolean): boolean {
  if (current === null || !Number.isFinite(current)) return false;
  return lowerIsBetter ? current <= target : current >= target;
}

/** One press of the plus or minus key, in the goal's unit. */
export function goalStep(unit: string): number {
  if (unit === 'lbs') return 5;
  if (unit === 'kg') return 2.5;
  if (unit === 'time') return 5;
  if (unit === 'sec') return 0.05;
  return 1;
}

const trim = (n: number) => (Math.round(n * 100) / 100).toString();

/** "225 lbs", "12 reps", "6:45", "4.95 sec", "4 workouts", "1 workout". */
export function formatGoalValue(value: number, unit: string): string {
  if (unit === 'time') {
    const total = Math.max(0, Math.round(value));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }
  if (unit === 'workouts') return `${trim(value)} ${value === 1 ? 'workout' : 'workouts'}`;
  if (unit === 'reps') return `${trim(value)} ${value === 1 ? 'rep' : 'reps'}`;
  return `${trim(value)} ${unit}`;
}

/** The line under a goal's bar: "Reached", or how far there is to go ("20 lbs to go", "0:15 to go"). */
export function goalStatusLine(goal: Pick<TrainingGoal, 'state' | 'targetValue' | 'current' | 'lowerIsBetter' | 'unit' | 'startValue'>): string {
  if (goal.state === 'reached' || goalReached(goal.targetValue, goal.current, goal.lowerIsBetter)) return 'Reached';
  const from = goal.current ?? goal.startValue;
  return `${formatGoalValue(Math.abs(goal.targetValue - from), goal.unit)} to go`;
}

/** "Bench Press", "1-Mile Run", "Body weight", "Workouts a week". */
export function goalTitle(goal: Pick<TrainingGoal, 'kind' | 'itemName'>): string {
  if (goal.kind === 'body_weight') return 'Body weight';
  if (goal.kind === 'workouts_per_week') return 'Workouts a week';
  return goal.itemName;
}

/** The card's list: the active goals (newest first), then the latest reached ones. A removed goal is never listed. */
export function goalsForCard<T extends Pick<TrainingGoal, 'state' | 'createdAt' | 'reachedAt'>>(goals: readonly T[]): T[] {
  const by = (pick: (g: T) => string | null) => (a: T, b: T) => Date.parse(pick(b) ?? '') - Date.parse(pick(a) ?? '');
  const active = goals.filter(g => g.state === 'active').sort(by(g => g.createdAt)).slice(0, MAX_ACTIVE_GOALS);
  const reached = goals.filter(g => g.state === 'reached').sort(by(g => g.reachedAt ?? g.createdAt)).slice(0, REACHED_GOALS_SHOWN);
  return [...active, ...reached];
}

/** The first target offered in "New goal": one step past the current value in the goal's direction. */
export function suggestedTarget(current: number, unit: string, lowerIsBetter: boolean): number {
  const step = goalStep(unit);
  const next = lowerIsBetter ? current - step : current + step;
  return Math.max(step, Math.round(next / step) * step);
}

/** The target after a press of plus (+1) or minus (-1): never below one step. */
export function steppedTarget(target: number, unit: string, direction: 1 | -1): number {
  const step = goalStep(unit);
  const next = Math.round((target + direction * step) / step) * step;
  return Math.max(step, Math.round(next * 100) / 100);
}

export interface GoalInput {
  kind: GoalKind;
  itemRef: string | null;
  targetValue: number;
  targetDate: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What a POST body asks for, checked. The start value, the unit and the direction are the SERVER's (it reads them). */
export function validateGoalInput(raw: unknown, today: string): { ok: true; input: GoalInput } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Invalid goal' };
  const b = raw as Record<string, unknown>;
  if (!isGoalKind(b.kind)) return { ok: false, error: 'Choose what the goal is for' };
  const needsItem = b.kind === 'lift' || b.kind === 'test';
  const itemRef = typeof b.itemRef === 'string' ? b.itemRef.trim() : null;
  if (needsItem && (!itemRef || itemRef.length > 80)) return { ok: false, error: b.kind === 'lift' ? 'Choose a lift' : 'Choose a fitness test' };
  if (typeof b.targetValue !== 'number' || !Number.isFinite(b.targetValue) || b.targetValue <= 0 || b.targetValue > 100000) return { ok: false, error: 'Set a target above zero' };
  if (b.kind === 'workouts_per_week' && (!Number.isInteger(b.targetValue) || b.targetValue > 14)) return { ok: false, error: 'Workouts a week is a whole number, 14 at most' };
  let targetDate: string | null = null;
  if (b.targetDate !== undefined && b.targetDate !== null && b.targetDate !== '') {
    if (typeof b.targetDate !== 'string' || !DAY.test(b.targetDate) || Number.isNaN(Date.parse(`${b.targetDate}T00:00:00Z`))) return { ok: false, error: 'The date is not a day' };
    if (b.targetDate < today) return { ok: false, error: 'The date is in the past' };
    targetDate = b.targetDate;
  }
  return { ok: true, input: { kind: b.kind, itemRef: needsItem ? itemRef : null, targetValue: b.targetValue, targetDate } };
}

/**
 * A target against the value today. A lift, a count of workouts and a test where more is better must go up; a
 * time to beat must go down; body weight may go either way (the direction is then the target's side of today).
 */
export function checkTarget(kind: GoalKind, start: number, target: number, itemLowerIsBetter: boolean): { ok: true; lowerIsBetter: boolean } | { ok: false; error: string } {
  if (target === start) return { ok: false, error: 'The target is where you are now' };
  if (kind === 'body_weight') return { ok: true, lowerIsBetter: target < start };
  if (itemLowerIsBetter) return target < start ? { ok: true, lowerIsBetter: true } : { ok: false, error: 'Set a target below your best' };
  return target > start ? { ok: true, lowerIsBetter: false } : { ok: false, error: 'Set a target above where you are now' };
}

/** An item the athlete can set a goal for, with its value today. */
export interface GoalOption {
  kind: GoalKind;
  itemRef: string | null;
  name: string;
  recordKind: GoalRecordKind | null;
  unit: string;
  /** null: nothing recorded yet (a lift never done starts at zero). */
  current: number | null;
  lowerIsBetter: boolean;
  /** An active goal for this item exists already. */
  taken: boolean;
}
