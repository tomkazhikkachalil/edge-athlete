// ── "Still working out?" — the check-in on a quiet workout (Dec 17 2026) — pure ──
// A workout left open kept counting: Finish recorded everything up to the tap,
// so a session forgotten on Saturday and finished on Monday read 45 hours.
// Tom: marathons and 24-hour races are real, nothing past about 32 hours is,
// and the app can ask whether they are still working out. So nothing is cut
// short: after CHECK_IN_AFTER_MS with nothing logged the athlete is asked
// (one bell per quiet stretch, and the same question on the workout), and a
// Finish after FINISH_ASK_AFTER_MS of quiet asks WHEN it ended. The 32-hour
// ceiling is timing.ts MAX_WORKOUT_S. The 7-day sweep is unchanged.

import { isTimed, MAX_WORKOUT_S } from './timing';

/** Nothing logged for this long → ask whether they are still working out. */
export const CHECK_IN_AFTER_MS = 3 * 60 * 60 * 1000;

/** Finish after this much quiet asks when the workout ended, instead of assuming "now". */
export const FINISH_ASK_AFTER_MS = 60 * 60 * 1000;

/**
 * Quiet hours (Tom, Dec 17 2026: "best practice"): the bell is a reminder the
 * app makes itself, and every bell buzzes the phone within a minute, so it is
 * held from 22:00 to 08:00 in the zone the workout was started in (347) and
 * sent at 08:00 if the workout is still quiet. Only the bell: the question on
 * the workout and on Finish are asked at any hour.
 */
export const QUIET_FROM_HOUR = 22;
export const QUIET_UNTIL_HOUR = 8;

export interface CheckInFacts {
  status: string;
  timed?: boolean | null;
  paused_at?: string | null;
  last_activity_at: string | null;
  /** IANA zone of the start (347). Null = unknown: no hold. */
  time_zone?: string | null;
}

/** The hour (0–23) on the wall clock of `timeZone`, or null when the zone cannot be read. */
export function localHour(timeZone: string | null | undefined, now: number): number | null {
  if (!timeZone) return null;
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(now)).find(p => p.type === 'hour');
    const hour = part ? Number(part.value) : Number.NaN;
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
  } catch {
    return null;
  }
}

/** Night where the workout is. An unknown zone is never night: the bell is not lost to a guess. */
export function inQuietHours(timeZone: string | null | undefined, now: number): boolean {
  const hour = localHour(timeZone, now);
  return hour !== null && (hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR);
}

/** A running clock with nothing logged for `afterMs`. Paused or untimed: no time is being counted, nothing to ask. */
export function isQuiet(s: CheckInFacts, now: number, afterMs: number = CHECK_IN_AFTER_MS): boolean {
  if (s.status !== 'active' || !isTimed(s) || s.paused_at || !s.last_activity_at) return false;
  const last = Date.parse(s.last_activity_at);
  return !Number.isNaN(last) && now - last >= afterMs;
}

/** Quiet, but not for longer than a workout can last (older ones belong to the 7-day reminder). */
export function checkInWanted(s: CheckInFacts, now: number): boolean {
  return isQuiet(s, now) && now - Date.parse(s.last_activity_at as string) <= MAX_WORKOUT_S * 1000;
}

/** The bell: wanted, and not night where the workout is. Held, it is due again at 08:00 if still quiet. */
export function checkInDue(s: CheckInFacts, now: number): boolean {
  return checkInWanted(s, now) && !inQuietHours(s.time_zone, now);
}

export interface CheckInWorkout {
  id: string;
  profile_id: string;
  title: string | null;
  last_activity_at: string;
}

/** One bell per quiet stretch: "yes" or a new set moves last_activity_at, which starts a new one. */
export function checkInKey(id: string, from: string): string {
  return `${id}:${from}`;
}

/** Its OWN metadata key: the day-before reminder dedupes on `workout_session_id`, and a check-in must never silence it. */
export function checkInMetadata(w: CheckInWorkout): { check_in_workout_id: string; check_in_from: string } {
  return { check_in_workout_id: w.id, check_in_from: w.last_activity_at };
}

export function checkInCopy(w: Pick<CheckInWorkout, 'id' | 'title'>): { type: 'session_reminder'; title: string; message: string; action_url: string } {
  const name = w.title?.trim();
  const named = name && name !== 'Workout' ? ` in “${name}”` : '';
  return {
    type: 'session_reminder',
    title: 'Still working out?',
    message: `Nothing has been logged${named} for 3 hours and the clock is running. Keep going, or finish it with the right time.`,
    action_url: `/app/workout/${w.id}`,
  };
}

/** Hours and minutes typed by a person → seconds, or null when it is not a time a workout can have. */
export function parseWorkoutTime(hours: string, minutes: string): number | null {
  const part = (v: string) => (v.trim() === '' ? 0 : /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : Number.NaN);
  const seconds = (part(hours) * 60 + part(minutes)) * 60;
  return Number.isNaN(seconds) || seconds < 60 || seconds > MAX_WORKOUT_S ? null : seconds;
}
