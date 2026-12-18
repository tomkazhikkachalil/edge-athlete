import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CHECK_IN_AFTER_MS, checkInCopy, checkInDue, checkInMetadata, checkInWanted, FINISH_ASK_AFTER_MS, inQuietHours, isQuiet, localHour, parseWorkoutTime } from '../workouts/check-in';
import { runWorkoutCheckIns } from '../workouts/check-in-server';
import { finishDuration, MAX_WORKOUT_S, planTimeEdit, workoutElapsedS } from '../workouts/timing';
import { abandonFinalizeFields } from '../workouts/status';

// Dec 17 2026: a workout forgotten on Saturday and finished on Monday read 45
// hours. Nothing is cut short (marathons, 24-hour races); the athlete is
// asked, and 32 hours is the most one workout can record.

const H = 3600_000;
const T0 = Date.UTC(2026, 11, 12, 8, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
const live = { status: 'active', timed: true, paused_at: null, last_activity_at: iso(T0) };

describe('the 32-hour ceiling', () => {
  it('a 24-hour race is recorded whole; past 32 hours the workout ended where they did', () => {
    expect(MAX_WORKOUT_S).toBe(32 * 3600);
    expect(finishDuration({ started_at: iso(T0) }, T0 + 24 * H)).toEqual({ endedMs: T0 + 24 * H, durationSeconds: 24 * 3600 });
    expect(finishDuration({ started_at: iso(T0) }, T0 + 32 * H)).toEqual({ endedMs: T0 + 32 * H, durationSeconds: MAX_WORKOUT_S });
    expect(finishDuration({ started_at: iso(T0) }, T0 + 45 * H)).toEqual({ endedMs: T0 + 32 * H, durationSeconds: MAX_WORKOUT_S });
    // The pauses are not part of the 32 hours.
    expect(finishDuration({ started_at: iso(T0), paused_seconds: 3600 }, T0 + 45 * H)).toEqual({ endedMs: T0 + 33 * H, durationSeconds: MAX_WORKOUT_S });
  });
  it('the live clock stands at it; a finished workout keeps the time it has; the 7-day sweep obeys it', () => {
    expect(workoutElapsedS({ started_at: iso(T0) }, T0 + 45 * H)).toBe(MAX_WORKOUT_S);
    expect(workoutElapsedS({ started_at: iso(T0), ended_at: iso(T0 + 45 * H) }, T0 + 99 * H)).toBe(45 * 3600);
    expect(abandonFinalizeFields({ startedAt: iso(T0), lastActivityAt: iso(T0 + 45 * H) })).toMatchObject({ duration_seconds: MAX_WORKOUT_S, ended_at: iso(T0 + 32 * H) });
  });
});

describe('isQuiet / checkInDue', () => {
  it('asks after 3 hours with nothing logged; Finish asks after 1', () => {
    expect(isQuiet(live, T0 + CHECK_IN_AFTER_MS - 1)).toBe(false);
    expect(isQuiet(live, T0 + CHECK_IN_AFTER_MS)).toBe(true);
    expect(isQuiet(live, T0 + FINISH_ASK_AFTER_MS, FINISH_ASK_AFTER_MS)).toBe(true);
    expect(isQuiet(live, T0 + FINISH_ASK_AFTER_MS - 1, FINISH_ASK_AFTER_MS)).toBe(false);
  });
  it('never about a paused, untimed or finished workout, or one with no clock', () => {
    const late = T0 + 10 * H;
    expect(isQuiet({ ...live, paused_at: iso(T0) }, late)).toBe(false);
    expect(isQuiet({ ...live, timed: false }, late)).toBe(false);
    expect(isQuiet({ ...live, status: 'completed' }, late)).toBe(false);
    expect(isQuiet({ ...live, last_activity_at: null }, late)).toBe(false);
  });
  it('the bell stops where a workout does: older ones belong to the 7-day reminder', () => {
    expect(checkInDue(live, T0 + 32 * H)).toBe(true);
    expect(checkInDue(live, T0 + 32 * H + 1)).toBe(false);
  });
  it('its metadata never carries the key the 7-day reminder dedupes on', () => {
    expect(checkInMetadata({ id: 'w', profile_id: 'p', title: null, last_activity_at: iso(T0) })).toEqual({ check_in_workout_id: 'w', check_in_from: iso(T0) });
    expect(checkInCopy({ id: 'w', title: 'Push Day' })).toMatchObject({ type: 'session_reminder', title: 'Still working out?', action_url: '/app/workout/w' });
    expect(checkInCopy({ id: 'w', title: 'Workout' }).message).not.toContain('“');
  });
});

describe('quiet hours: the bell waits for morning where the workout is', () => {
  // Dec 12 2026: Toronto is UTC−5, Sydney UTC+11.
  const toronto = (hour: number, minute = 0) => Date.UTC(2026, 11, 12, hour + 5, minute);
  it('holds from 22:00 to 08:00 on that wall clock', () => {
    expect(inQuietHours('America/Toronto', toronto(21, 59))).toBe(false);
    expect(inQuietHours('America/Toronto', toronto(22, 0))).toBe(true);
    expect(inQuietHours('America/Toronto', toronto(24))).toBe(true);
    expect(inQuietHours('America/Toronto', toronto(31, 59))).toBe(true);
    expect(inQuietHours('America/Toronto', toronto(32, 0))).toBe(false);
  });
  it('one instant is night in one zone and day in another', () => {
    const at = toronto(23);
    expect(localHour('America/Toronto', at)).toBe(23);
    expect(localHour('Australia/Sydney', at)).toBe(15);
    expect(inQuietHours('Australia/Sydney', at)).toBe(false);
  });
  it('follows the clocks going forward and back', () => {
    // Mar 8 2026, Toronto: 02:00 EST becomes 03:00 EDT. 07:30 EDT is 11:30 UTC, 08:00 EDT is 12:00 UTC.
    expect(inQuietHours('America/Toronto', Date.UTC(2026, 2, 8, 11, 30))).toBe(true);
    expect(inQuietHours('America/Toronto', Date.UTC(2026, 2, 8, 12, 0))).toBe(false);
    // Nov 1 2026: back to EST. 22:00 EST is 03:00 UTC the next day.
    expect(inQuietHours('America/Toronto', Date.UTC(2026, 10, 2, 2, 59))).toBe(false);
    expect(inQuietHours('America/Toronto', Date.UTC(2026, 10, 2, 3, 0))).toBe(true);
  });
  it('an unknown or unreadable zone is never night', () => {
    for (const zone of [null, undefined, '', 'Mars/Olympus', 'x'.repeat(200)]) {
      expect(localHour(zone, toronto(23))).toBeNull();
      expect(inQuietHours(zone, toronto(23))).toBe(false);
    }
  });
  it('held at night, due again at 08:00 while it is still quiet; the question on the workout is not held', () => {
    // Last set at 19:00 Toronto: wanted from 22:00, sent at 08:00.
    const s = { ...live, last_activity_at: iso(toronto(19)), time_zone: 'America/Toronto' };
    expect(checkInWanted(s, toronto(22))).toBe(true);
    expect(checkInDue(s, toronto(22))).toBe(false);
    expect(checkInDue(s, toronto(31, 50))).toBe(false);
    expect(checkInDue(s, toronto(32))).toBe(true);
    expect(checkInDue({ ...s, time_zone: null }, toronto(22))).toBe(true);
    expect(isQuiet(s, toronto(24))).toBe(true);
  });
  it('the zone is stored only when it is a real one, and never refuses a start', () => {
    expect(read('src/app/api/workouts/route.ts')).toMatch(/typeof body\.timeZone === 'string' && isValidTimeZone\(body\.timeZone\) \? \{ time_zone: body\.timeZone \} : \{\}/);
    for (const f of ['src/hooks/useStartWorkout.ts', 'src/components/training/WorkoutPage.tsx', 'src/components/calendar/EventDetailModal.tsx']) expect(read(f)).toMatch(/timeZone: viewerTimeZone\(\)/);
  });
});

describe('a corrected time', () => {
  const done = { status: 'completed', timed: true, started_at: iso(T0), paused_seconds: 600 };
  it('moves the end, never the start; the pauses still lie between them', () => {
    expect(planTimeEdit(done, 3600)).toEqual({ ok: true, update: { duration_seconds: 3600, ended_at: iso(T0 + H + 600_000) } });
  });
  it('is refused on a live or untimed workout and outside 1 minute to 32 hours', () => {
    expect(planTimeEdit({ ...done, status: 'active' }, 3600)).toMatchObject({ status: 409 });
    expect(planTimeEdit({ ...done, timed: false }, 3600)).toMatchObject({ status: 409 });
    for (const bad of [59, MAX_WORKOUT_S + 1, 90.5, '3600', null, Number.NaN]) expect(planTimeEdit(done, bad)).toMatchObject({ status: 400 });
  });
  it('is read from hours and minutes', () => {
    expect(parseWorkoutTime('1', '15')).toBe(4500);
    expect(parseWorkoutTime('', '90')).toBe(5400);
    expect(parseWorkoutTime('32', '')).toBe(MAX_WORKOUT_S);
    for (const [h, m] of [['', ''], ['0', '0'], ['32', '1'], ['-1', '70'], ['x', '5'], ['1.5', '']]) expect(parseWorkoutTime(h, m)).toBeNull();
  });
});

function fakeAdmin(workouts: unknown[], bells: unknown[], bellsError: unknown = null) {
  const inserted: Array<{ user_id: string; metadata: Record<string, unknown> }> = [];
  const from = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'in', 'lte', 'gte', 'order', 'limit']) b[m] = () => b;
    b.insert = (rows: typeof inserted) => {
      inserted.push(...rows);
      return Promise.resolve({ error: null });
    };
    b.then = (resolve: (v: unknown) => void) => resolve(table === 'notifications' ? { data: bells, error: bellsError } : { data: workouts, error: null });
    return b;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { admin: { from } as any, inserted };
}

describe('runWorkoutCheckIns', () => {
  const w = (id: string, at: number) => ({ ...live, id, profile_id: `owner-${id}`, title: null, last_activity_at: iso(at) });
  const now = T0 + 10 * H;
  it('bells the owner once per quiet stretch: a "yes" or a set since then starts a new one', async () => {
    const { admin, inserted } = fakeAdmin(
      [w('new', T0), w('asked', T0), w('answered', T0 + 6 * H)],
      [{ metadata: { check_in_workout_id: 'asked', check_in_from: iso(T0) } }, { metadata: { check_in_workout_id: 'answered', check_in_from: iso(T0) } }],
    );
    expect(await runWorkoutCheckIns(admin, now)).toEqual({ due: 3, sent: 2, failed: 0, held: 0 });
    expect(inserted.map(r => r.user_id)).toEqual(['owner-new', 'owner-answered']);
  });
  it('holds the ones where it is night and sends the rest', async () => {
    // `now` is 18:00 UTC on Dec 12: 13:00 in Toronto, 05:00 the next day in Sydney.
    const { admin, inserted } = fakeAdmin([{ ...w('day', T0), time_zone: 'America/Toronto' }, { ...w('night', T0), time_zone: 'Australia/Sydney' }, w('unknown', T0)], []);
    expect(await runWorkoutCheckIns(admin, now)).toEqual({ due: 2, sent: 2, failed: 0, held: 1 });
    expect(inserted.map(r => r.user_id)).toEqual(['owner-day', 'owner-unknown']);
  });
  it('sends nothing when it cannot read what was already sent, and never throws', async () => {
    const { admin, inserted } = fakeAdmin([w('a', T0)], [], { message: 'down' });
    expect(await runWorkoutCheckIns(admin, now)).toMatchObject({ sent: 0, failed: 1 });
    expect(inserted).toEqual([]);
  });
  it('runs every 10 minutes, with the calendar reminders', () => {
    expect(read('src/app/api/cron/reminders/route.ts')).toMatch(/await runWorkoutCheckIns\(admin\)/);
  });
});

describe('the screen', () => {
  const screen = read('src/components/workouts/WorkoutEditorScreen.tsx');
  it('Finish asks first after a quiet stretch; leaving the screen re-sends only what the server lacks', () => {
    expect(screen).toMatch(/if \(!askIfQuiet\('finish'\)\) void finishLive\(\);/);
    expect(screen).toMatch(/if \(stateRef\.current\.exercises === syncedRef\.current\) return;/);
  });
  it('"yes" only ever moves the activity forward', () => {
    expect(read('src/app/api/workouts/[id]/route.ts')).toMatch(/update\(\{ last_activity_at: at, \.\.\.zone \}\)\.eq\('id', id\)\.eq\('status', 'active'\)\.lt\('last_activity_at', at\)/);
  });
});
