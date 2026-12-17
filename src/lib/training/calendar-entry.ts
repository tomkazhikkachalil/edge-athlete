// ── One session as a Calendar row (pure) ─────────────────────────────────────
// Past workouts, Dec 17 2026. A workout is listed in two places — the month's
// own read (calendar-server.ts) and the sessions before it (EarlierWorkouts,
// from the History route). Both build the row HERE, so the same workout never
// shows two different times, set counts or volumes.

import type { ActivityView } from '@/lib/activities/visibility';
import { sessionSeconds } from '@/lib/workouts/dashboard';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import { computeSummary } from '@/lib/workouts/summary';
import type { CalendarActivity, CalendarClip, CalendarWorkout } from './calendar';

/** PostgREST may answer a numeric column as a string. */
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** A finished workout's row. `isOwner`: only the athlete's side is told that it still waits for its answer. */
export function calendarWorkout(session: ServerWorkoutSession, isOwner: boolean, clip: CalendarClip | null = null): CalendarWorkout {
  const summary = computeSummary(serverToEntries(session));
  return {
    kind: 'workout',
    id: session.id,
    at: session.started_at,
    title: session.title || 'Workout',
    // The Overview's rule (sessionSeconds): the stored duration, else end minus start, 0 when untimed.
    seconds: sessionSeconds({ timed: typeof session.timed === 'boolean' ? session.timed : null, duration_seconds: num(session.duration_seconds), ended_at: session.ended_at, started_at: session.started_at }),
    sets: summary.totalSets,
    volumeLbs: Math.round(summary.totalVolumeLbs),
    best: (summary.pbCount ?? 0) > 0,
    clip,
    // The athlete's side: a finished workout still waiting for its "post it or not" answer says so on its row.
    ...(isOwner && !session.share_decided_at ? { unposted: true } : {}),
  };
}

/** An activity's row, from what the History route answers. */
export function calendarActivity(activity: ActivityView): CalendarActivity {
  return {
    kind: 'activity',
    id: activity.id,
    at: activity.startedAt,
    title: activity.name ?? '',
    type: activity.type,
    seconds: activity.movingS ?? activity.elapsedS ?? 0,
    distanceM: activity.distanceM,
    credit: activity.credit,
  };
}

/** One item of the History route's answer as a row. */
export function calendarEntryOf(
  item: { kind: 'workout'; session: ServerWorkoutSession } | { kind: 'activity'; activity: ActivityView },
  isOwner: boolean
): CalendarWorkout | CalendarActivity {
  return item.kind === 'workout' ? calendarWorkout(item.session, isOwner) : calendarActivity(item.activity);
}
