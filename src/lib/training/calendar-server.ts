// ── The Calendar's reader (server) — Training tab redesign, Task D, Dec 15 2026 ──
// One month's entries as narrow rows: each workout (name, how long, sets,
// volume, whether a best was set, its first clip), each activity, each fitness
// test and each weigh-in. Admin client; the ROUTE decides who may read
// (resolveActivityAccess + the `workouts` aspect). The row rules are the other
// Training readers': a non-owner never receives a workout the owner hid or has
// not decided, nor an "Only me" activity; a visitor's tests follow the
// `records` switch, and a weigh-in is the owner's side's alone (the spec's
// privacy table: "Weigh in history: Never").

import type { SupabaseClient } from '@supabase/supabase-js';
import { isActivityType } from '@/lib/activities/catalog';
import { sourceName } from '@/lib/activities/connections';
import type { ActivityAudience } from '@/lib/activities/visibility';
import type { TrainingPrivacy } from '@/lib/training-privacy';
import { sessionSeconds } from '@/lib/workouts/dashboard';
import { proxyWorkoutMedia, sortNestedWorkouts } from '@/lib/workouts/read-server';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import { computeSummary } from '@/lib/workouts/summary';
import type { CalendarClip, CalendarEntry } from './calendar';

/** A month never holds more: a row past this is dropped and the answer says so. */
export const CALENDAR_MAX = 400;

const WORKOUT_SELECT =
  'id, profile_id, title, status, source, started_at, ended_at, duration_seconds, timed, post_id, share_decided_at, last_activity_at, updated_at, notes, exercises:workout_exercises ( *, sets:workout_sets (*) )';

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** The first clip of a workout in the order it was done (exercise by position, set by number, media as attached). */
function firstClip(session: ServerWorkoutSession): CalendarClip | null {
  for (const exercise of session.exercises ?? []) {
    for (const set of exercise.sets ?? []) {
      for (const m of set.media ?? []) {
        if (!m || typeof m.url !== 'string' || !m.url) continue;
        if (m.type !== 'image' && m.type !== 'video') continue;
        return { url: m.url, type: m.type, thumbnailUrl: typeof m.thumbnailUrl === 'string' && m.thumbnailUrl ? m.thumbnailUrl : null };
      }
    }
  }
  return null;
}

/**
 * A test's or a weigh-in's value in words. The stored words win when they already say everything ("181 lbs",
 * "6:30"); a bare number — the stored words, or the stored value when there are none — gets its unit ("25.5 in").
 */
export function measureDisplay(valueDisplay: unknown, value: unknown, unit: unknown): string {
  const words = typeof valueDisplay === 'string' ? valueDisplay.trim() : '';
  const n = num(value);
  const shown = words || (n === null ? '' : String(n));
  const u = typeof unit === 'string' ? unit.trim() : '';
  return /^-?\d+(\.\d+)?$/.test(shown) && u ? `${shown} ${u}` : shown;
}

export interface CalendarWindow {
  /** ISO instants: the reader's month, first midnight to the next month's. */
  from: string;
  to: string;
  /** The same month as calendar days (tests and weigh-ins are stored by day). */
  firstDay: string;
  lastDay: string;
}

export async function readTrainingCalendar(
  admin: SupabaseClient,
  profileId: string,
  audience: ActivityAudience,
  privacy: TrainingPrivacy,
  window: CalendarWindow
): Promise<{ ok: true; entries: CalendarEntry[]; capped: boolean } | { ok: false }> {
  const isOwner = audience === 'owner';
  let workoutsQ = admin
    .from('workout_sessions')
    .select(WORKOUT_SELECT)
    .eq('profile_id', profileId)
    .eq('status', 'completed')
    .gte('started_at', window.from)
    .lt('started_at', window.to)
    .order('started_at', { ascending: false })
    .limit(CALENDAR_MAX);
  if (!isOwner) workoutsQ = workoutsQ.is('profile_hidden_at', null).not('share_decided_at', 'is', null);
  let activitiesQ = admin
    .from('activities')
    .select('id, name, activity_type, source, started_at, elapsed_s, moving_s, distance_m')
    .eq('profile_id', profileId)
    .gte('started_at', window.from)
    .lt('started_at', window.to)
    .order('started_at', { ascending: false })
    .limit(CALENDAR_MAX);
  if (!isOwner) activitiesQ = activitiesQ.eq('only_me', false);
  // A visitor with personal bests hidden (or the whole tab) gets no test; nobody but the owner's side gets a weigh-in.
  const wantsTests = isOwner || (!privacy.hidden && !privacy.records);
  const measuresQ = wantsTests
    ? admin
        .from('athlete_vitals')
        .select('id, metric_key, metric_category, metric_label, value, value_display, unit, recorded_at')
        .eq('profile_id', profileId)
        .gte('recorded_at', window.firstDay)
        .lte('recorded_at', window.lastDay)
        .order('recorded_at', { ascending: false })
        .limit(CALENDAR_MAX)
    : null;

  const [workouts, activities, measures] = await Promise.all([workoutsQ, activitiesQ, measuresQ ?? Promise.resolve({ data: [], error: null })]);
  if (workouts.error || activities.error || measures.error) {
    console.error('[training/calendar] read failed:', workouts.error?.message ?? activities.error?.message ?? measures.error?.message);
    return { ok: false };
  }

  const sessions = (workouts.data ?? []) as unknown as ServerWorkoutSession[];
  sortNestedWorkouts(sessions as unknown as Parameters<typeof sortNestedWorkouts>[0]);
  proxyWorkoutMedia(sessions as unknown as Parameters<typeof proxyWorkoutMedia>[0], profileId);

  const entries: CalendarEntry[] = [];
  for (const session of sessions) {
    const exercises = serverToEntries(session);
    const summary = computeSummary(exercises);
    entries.push({
      kind: 'workout',
      id: session.id,
      at: session.started_at,
      title: session.title || 'Workout',
      // The Overview's rule (sessionSeconds): the stored duration, else end minus start, 0 when untimed.
      seconds: sessionSeconds({ timed: typeof session.timed === 'boolean' ? session.timed : null, duration_seconds: num(session.duration_seconds), ended_at: session.ended_at, started_at: session.started_at }),
      sets: summary.totalSets,
      volumeLbs: Math.round(summary.totalVolumeLbs),
      best: (summary.pbCount ?? 0) > 0,
      clip: firstClip(session),
      // The athlete's side: a finished workout still waiting for its "post it or not" answer says so on its row.
      ...(isOwner && !(session as unknown as { share_decided_at?: string | null }).share_decided_at ? { unposted: true } : {}),
    });
  }
  for (const r of (activities.data ?? []) as Array<Record<string, unknown>>) {
    entries.push({
      kind: 'activity',
      id: r.id as string,
      at: r.started_at as string,
      title: (r.name as string) ?? '',
      type: isActivityType(r.activity_type) ? r.activity_type : 'other',
      seconds: num(r.moving_s) ?? num(r.elapsed_s) ?? 0,
      distanceM: num(r.distance_m),
      // A provider's terms require its credit wherever its data is shown (Polar's 3.1.5).
      credit: sourceName(typeof r.source === 'string' ? r.source : null),
    });
  }
  for (const r of (measures.data ?? []) as Array<Record<string, unknown>>) {
    const body = r.metric_category === 'body';
    const display = measureDisplay(r.value_display, r.value, r.unit);
    if (body) {
      // A weigh-in is a weight entry; any other body measurement has no dot. The owner's side only.
      if (isOwner && r.metric_key === 'weight') entries.push({ kind: 'weighin', id: r.id as string, at: r.recorded_at as string, display });
    } else {
      entries.push({ kind: 'test', id: r.id as string, at: r.recorded_at as string, key: r.metric_key as string, label: (r.metric_label as string) ?? '', display });
    }
  }
  const capped = sessions.length >= CALENDAR_MAX || (activities.data ?? []).length >= CALENDAR_MAX || (measures.data ?? []).length >= CALENDAR_MAX;
  return { ok: true, entries, capped };
}
