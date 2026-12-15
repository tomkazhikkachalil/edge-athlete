import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  calendarSearch, dayDots, dayEntries, dayHeading, defaultDay, entriesInMonth, entryDay, isFutureDay, logPastDay, monthGrid, monthWindow, otherEntries,
  parseCalendarAddress, shiftMonth,
  type CalendarEntry,
} from '@/lib/training/calendar';
import { measureDisplay } from '@/lib/training/calendar-server';
import { VISITOR_HIDDEN_EXERCISE_FIELDS, VISITOR_HIDDEN_SESSION_FIELDS, VISITOR_HIDDEN_SET_FIELDS, projectWorkoutForVisitor, projectWorkoutsFor } from '@/lib/workouts/visitor-projection';

// Training tab redesign, Task D (Dec 15 2026): the Calendar's rules and what a visitor receives of a workout.

const TODAY = new Date(2026, 11, 15, 10); // Tue Dec 15 2026, local
const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h).toISOString();
const workout = (id: string, when: string, extra: Partial<Extract<CalendarEntry, { kind: 'workout' }>> = {}): CalendarEntry => ({ kind: 'workout', id, at: when, title: 'Push', seconds: 1800, sets: 5, volumeLbs: 2500, best: false, clip: null, ...extra });
const activity = (id: string, when: string): CalendarEntry => ({ kind: 'activity', id, at: when, title: 'Run', type: 'run', seconds: 1200, distanceM: 5000, credit: null });
const test = (id: string, day: string): CalendarEntry => ({ kind: 'test', id, at: day, key: '40_yard_dash', label: '40-Yard Dash', display: '4.95 sec' });
const weighIn = (id: string, day: string): CalendarEntry => ({ kind: 'weighin', id, at: day, display: '182 lbs' });

describe('the Calendar address', () => {
  it('reads a month and a day; the day is kept only inside the month', () => {
    expect(parseCalendarAddress({ month: '2026-11', day: '2026-11-09' }, TODAY)).toEqual({ month: { year: 2026, month: 11 }, day: '2026-11-09' });
    expect(parseCalendarAddress({ month: '2026-11', day: '2026-12-01' }, TODAY)).toEqual({ month: { year: 2026, month: 11 }, day: null });
    expect(parseCalendarAddress({ day: '2026-10-03' }, TODAY)).toEqual({ month: { year: 2026, month: 10 }, day: '2026-10-03' });
  });
  it('nothing, or nonsense, is the current month with no day', () => {
    const now = { month: { year: 2026, month: 12 }, day: null };
    expect(parseCalendarAddress({}, TODAY)).toEqual(now);
    expect(parseCalendarAddress({ month: '2026-13', day: '2026-02-30' }, TODAY)).toEqual(now);
    expect(parseCalendarAddress({ month: 'x', day: '<script>' }, TODAY)).toEqual(now);
  });
  it('an old History address names its month: a week its own, a year its December (this month when it is this year)', () => {
    expect(parseCalendarAddress({ week: '2026-11-30' }, TODAY).month).toEqual({ year: 2026, month: 11 });
    expect(parseCalendarAddress({ year: '2025' }, TODAY).month).toEqual({ year: 2025, month: 12 });
    expect(parseCalendarAddress({ year: '2026' }, TODAY).month).toEqual({ year: 2026, month: 12 });
  });
  it('writes nothing for the current month and no day', () => {
    expect(calendarSearch({ year: 2026, month: 12 }, null, TODAY)).toBe('?tab=training&view=calendar');
    expect(calendarSearch({ year: 2026, month: 12 }, '2026-12-03', TODAY)).toBe('?tab=training&view=calendar&day=2026-12-03');
    expect(calendarSearch({ year: 2026, month: 11 }, null, TODAY)).toBe('?tab=training&view=calendar&month=2026-11');
    expect(calendarSearch({ year: 2026, month: 11 }, '2026-11-09', TODAY)).toBe('?tab=training&view=calendar&month=2026-11&day=2026-11-09');
  });
  it('steps a month across a year end', () => {
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
  });
});

describe('the month grid', () => {
  it('is whole weeks, Monday first', () => {
    const dec = monthGrid({ year: 2026, month: 12 }); // Dec 1 2026 is a Tuesday
    expect(dec[0].map(d => d.key)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(dec[0][0].inMonth).toBe(false);
    expect(dec[0][1]).toEqual({ key: '2026-12-01', day: 1, inMonth: true });
    expect(dec.every(w => w.length === 7)).toBe(true);
    expect(dec.flat().filter(d => d.inMonth)).toHaveLength(31);
    expect(dec[dec.length - 1].some(d => d.key === '2026-12-31')).toBe(true);
  });
  it('a month that starts on a Monday has no days before it; February of a common year is four exact weeks when it does', () => {
    const feb = monthGrid({ year: 2027, month: 2 }); // Feb 1 2027 is a Monday, 28 days
    expect(feb).toHaveLength(4);
    expect(feb.flat().every(d => d.inMonth)).toBe(true);
  });
  it('the window asked of the server is the month in the reader\'s own time zone, and as days', () => {
    const w = monthWindow({ year: 2026, month: 12 });
    expect(w.from).toBe(new Date(2026, 11, 1).toISOString());
    expect(w.to).toBe(new Date(2027, 0, 1).toISOString());
    expect([w.firstDay, w.lastDay]).toEqual(['2026-12-01', '2026-12-31']);
  });
});

describe('entries on the calendar', () => {
  const entries: CalendarEntry[] = [
    workout('w1', at(2026, 12, 14, 7)),
    workout('w2', at(2026, 12, 14, 18), { best: true }),
    activity('a1', at(2026, 12, 14, 12)),
    test('t1', '2026-12-14'),
    weighIn('g1', '2026-12-14'),
    weighIn('g2', '2026-12-10'),
    workout('w0', at(2026, 12, 2)),
    workout('n1', at(2026, 11, 30, 23)),
  ];
  it('an entry falls on the reader\'s day: an instant by the clock, a stored day as it is', () => {
    expect(entryDay(workout('x', at(2026, 11, 30, 23)))).toBe('2026-11-30');
    expect(entryDay(test('x', '2026-12-14'))).toBe('2026-12-14');
    expect(entryDay({ at: 'nonsense' })).toBeNull();
  });
  it('dots: one per kind, in the fixed order, three at most', () => {
    const dots = dayDots(entries);
    expect(dots.get('2026-12-14')).toEqual(['workout', 'activity', 'test']);
    expect(dots.get('2026-12-10')).toEqual(['weighin']);
    expect(dots.get('2026-12-02')).toEqual(['workout']);
    expect(dots.has('2026-12-03')).toBe(false);
  });
  it('only the month\'s own entries count', () => {
    expect(entriesInMonth(entries, { year: 2026, month: 12 }).map(e => e.id)).not.toContain('n1');
    expect(entriesInMonth(entries, { year: 2026, month: 11 }).map(e => e.id)).toEqual(['n1']);
  });
  it('the default day: today in the current month; elsewhere the latest day with an entry; none when the month is empty', () => {
    expect(defaultDay(entries, { year: 2026, month: 12 }, TODAY)).toBe('2026-12-15');
    expect(defaultDay(entries, { year: 2026, month: 11 }, TODAY)).toBe('2026-11-30');
    expect(defaultDay(entries, { year: 2026, month: 10 }, TODAY)).toBeNull();
  });
  it('a day\'s entries newest first, the timed ones before the dated ones', () => {
    expect(dayEntries(entries, '2026-12-14').map(e => e.id)).toEqual(['w2', 'a1', 'w1', 't1', 'g1']);
    expect(dayEntries(entries, null)).toEqual([]);
  });
  it('"Earlier this month": every other day\'s entries, newest first', () => {
    expect(otherEntries(entries, { year: 2026, month: 12 }, '2026-12-14').map(e => e.id)).toEqual(['g2', 'w0']);
    expect(otherEntries(entries, { year: 2026, month: 12 }, '2026-12-15').map(e => e.id)).toEqual(['w2', 'a1', 'w1', 't1', 'g1', 'g2', 'w0']);
  });
  it('a day to come cannot be logged on; the "+" hands the editor a real past day or nothing', () => {
    expect(isFutureDay('2026-12-16', TODAY)).toBe(true);
    expect(isFutureDay('2026-12-15', TODAY)).toBe(false);
    expect(logPastDay('2026-12-03', TODAY)).toBe('2026-12-03');
    expect(logPastDay('2026-12-15', TODAY)).toBe('2026-12-15');
    expect(logPastDay('2026-12-16', TODAY)).toBeNull();
    expect(logPastDay('2026-02-30', TODAY)).toBeNull();
    expect(logPastDay('yesterday', TODAY)).toBeNull();
    expect(logPastDay(null, TODAY)).toBeNull();
  });
  it('says "Today" for the reader\'s own day, the weekday and date otherwise', () => {
    expect(dayHeading('2026-12-15', TODAY)).toBe('Today');
    expect(dayHeading('2026-12-14', TODAY)).toBe('Monday, December 14');
  });
});

describe('what a visitor receives of a workout', () => {
  const stored = {
    id: 's1', profile_id: 'p1', title: 'Push', notes: 'felt heavy', status: 'completed', started_at: '2026-12-14T10:00:00Z', duration_seconds: 1800,
    routine_id: 'r1', effort: 8, paused_seconds: 40, paused_at: null, profile_hidden_at: null, last_activity_at: '2026-12-14T10:30:00Z', share_decided_at: '2026-12-14T10:31:00Z', post_id: null,
    exercises: [{
      name: 'Bench Press', exercise_key: 'bench_press', category: 'strength', position: 0, notes: 'elbows in', primary_muscles: ['upper_chest'], secondary_muscles: ['triceps'],
      sets: [{
        set_number: 1, reps: 5, weight: 185, weight_unit: 'lbs', duration_seconds: null, distance: null, distance_unit: null, completed_at: '2026-12-14T10:05:00Z',
        media: [{ url: '/api/media/x', type: 'video' }], set_type: 'failure', is_pb: true,
        rest_seconds: 120, rir: 1, missed_reps: 2, target_reps: 7, suggested_weight: 190, suggestion_reason: 'up', set_type_manual: true,
      }],
    }],
  };
  it('loses rest, effort, reps left, the planner\'s fields, the muscles, the notes, the routine and the timer; keeps the rest', () => {
    const got = projectWorkoutForVisitor(stored);
    const text = JSON.stringify(got);
    for (const name of [...VISITOR_HIDDEN_SESSION_FIELDS, ...VISITOR_HIDDEN_EXERCISE_FIELDS, ...VISITOR_HIDDEN_SET_FIELDS]) expect(text).not.toContain(`"${name}"`);
    expect(got.title).toBe('Push');
    expect(got.duration_seconds).toBe(1800);
    expect(got.exercises[0].name).toBe('Bench Press');
    expect(got.exercises[0].sets[0]).toEqual({
      set_number: 1, reps: 5, weight: 185, weight_unit: 'lbs', duration_seconds: null, distance: null, distance_unit: null, completed_at: '2026-12-14T10:05:00Z',
      media: [{ url: '/api/media/x', type: 'video' }], set_type: 'failure', is_pb: true,
    });
    // The stored row is untouched.
    expect(stored.effort).toBe(8);
    expect(stored.exercises[0].sets[0].rest_seconds).toBe(120);
  });
  it('the lists name exactly what the spec\'s privacy table and the plan remove', () => {
    expect([...VISITOR_HIDDEN_SESSION_FIELDS]).toEqual(['notes', 'routine_id', 'effort', 'paused_seconds', 'paused_at', 'profile_hidden_at', 'last_activity_at']);
    expect([...VISITOR_HIDDEN_EXERCISE_FIELDS]).toEqual(['notes', 'primary_muscles', 'secondary_muscles']);
    expect([...VISITOR_HIDDEN_SET_FIELDS]).toEqual(['rest_seconds', 'rir', 'missed_reps', 'target_reps', 'suggested_weight', 'suggestion_reason', 'set_type_manual']);
  });
  it('the owner\'s side passes through whole', () => {
    expect(projectWorkoutsFor([stored], true)[0]).toBe(stored);
    expect(JSON.stringify(projectWorkoutsFor([stored], false))).not.toContain('"effort"');
  });
  it('a workout read without its exercises is still projected', () => {
    expect(projectWorkoutForVisitor({ id: 's', effort: 7, title: 'x' })).toEqual({ id: 's', title: 'x' });
  });
});

describe('a test\'s or a weigh-in\'s value in words', () => {
  it('stored words that say everything win; a bare number gets its unit', () => {
    expect(measureDisplay('181 lbs', 181, 'lbs')).toBe('181 lbs');
    expect(measureDisplay(null, 25.5, 'in')).toBe('25.5 in');
    expect(measureDisplay('4.95', 4.95, 'sec')).toBe('4.95 sec');
    expect(measureDisplay('6:30', 390, 'sec')).toBe('6:30');
    expect(measureDisplay(null, '32', 'in')).toBe('32 in');
    expect(measureDisplay(null, null, 'in')).toBe('');
  });
});

describe('every reader a visitor reaches is projected (source pins)', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  it('the single workout, the list, History, the week maths', () => {
    expect(read('src/app/api/workouts/[id]/route.ts')).toContain('session: isOwner ? session : projectWorkoutForVisitor(session)');
    expect(read('src/app/api/workouts/route.ts')).toContain('sessions: projectWorkoutsFor(sessions || [], isOwner)');
    expect(read('src/lib/training/history-server.ts')).toContain('projectWorkoutsFor(rows, isOwner)');
    expect(read('src/lib/workouts/read-server.ts')).toContain('projectWorkoutsFor((data ?? []) as unknown as ServerWorkoutSession[], isOwner)');
  });
  it('effort leaves the server for the owner\'s side only', () => {
    expect(read('src/lib/training/timeline-server.ts').match(/isOwner && typeof r\.effort === 'number'/g)).toHaveLength(2);
    expect(read('src/lib/activities/read-server.ts')).toContain("audience === 'owner' && typeof r.effort === 'number'");
    expect(read('src/lib/activities/visibility.ts')).toContain("effort: audience === 'owner' && typeof row.effort === 'number' ? row.effort : null");
  });
  it('the Calendar route: the one gate, hidden said as hidden, private and never stored; a weigh-in is the owner\'s side\'s', () => {
    const route = read('src/app/api/profile/[profileId]/training/calendar/route.ts');
    expect(route).toContain('resolveActivityAccess(admin, user?.id ?? null, profileId)');
    expect(route).toContain("hidden: 'workouts'");
    expect(route).toContain("'Cache-Control': 'private, no-store'");
    expect(route).toContain('if (error instanceof Response) return error;');
    const reader = read('src/lib/training/calendar-server.ts');
    expect(reader).toContain("if (isOwner && r.metric_key === 'weight')");
    expect(reader).toContain('const wantsTests = isOwner || (!privacy.hidden && !privacy.records);');
    expect(reader).toContain(".is('profile_hidden_at', null).not('share_decided_at', 'is', null)");
    expect(reader).toContain(".eq('only_me', false)");
  });
  it('"Do it again" starts only from the athlete\'s own finished workout', () => {
    expect(read('src/app/api/workouts/route.ts')).toContain("if (!pastRow || pastRow.profile_id !== user.id || pastRow.status !== 'completed')");
  });
});
