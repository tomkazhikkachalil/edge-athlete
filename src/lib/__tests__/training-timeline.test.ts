import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  dayRangeLabel,
  historyScopeSearch,
  parseHistoryScope,
  scopeTrail,
  timelineDays,
  timelineMonths,
  timelineTotals,
  timelineWeeks,
  timelineYears,
  totalTimeLabel,
  weekKeyOf,
  weekRange,
  weekSessions,
  type TimelineSession,
} from '../training/timeline';
import { formatDuration } from '../workouts/summary';
import { sessionSeconds } from '../workouts/dashboard';

// Training's timeline ("one wave", phase 2, Nov 2026): Year → Month → Week → Session,
// grouped in the viewer's own calendar. Instants are built from LOCAL parts, so the
// pins hold in any time zone the tests run in.
const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h).toISOString();
const s = (id: string, startedAt: string, extra: Partial<TimelineSession> = {}): TimelineSession => ({ id, kind: 'workout', startedAt, seconds: 3600, distanceM: null, title: id, ...extra });

const sessions: TimelineSession[] = [
  s('dec-tue', at(2026, 12, 1), { kind: 'activity', type: 'run', distanceM: 5000, seconds: 1500, effort: 6 }),
  s('nov-mon-30', at(2026, 11, 30), { effort: 5 }), // the same WEEK as dec-tue, another month
  s('nov-sun-29', at(2026, 11, 29, 23)), // 11 pm Sunday: still that day, that week
  s('nov-9a', at(2026, 11, 9, 7)),
  s('nov-9b', at(2026, 11, 9, 18), { kind: 'activity', type: 'ride', distanceM: 20000 }),
  s('jan-1', at(2026, 1, 1)), // a Thursday: its week began Dec 29 2025
  s('dec-31-2025', at(2025, 12, 31)),
];

describe('training timeline', () => {
  it('years, newest first, each a full count', () => {
    const years = timelineYears(sessions);
    expect(years.map(y => [y.year, y.sessions])).toEqual([[2026, 6], [2025, 1]]);
    expect(years[0].activeDays).toBe(5); // two sessions on Nov 9 are one day
    expect(years[0].distanceM).toBe(25000);
  });

  it('a year\'s months add up to the year', () => {
    const months = timelineMonths(sessions, 2026);
    expect(months.map(m => [m.key, m.sessions])).toEqual([['2026-12', 1], ['2026-11', 4], ['2026-01', 1]]);
    expect(months.reduce((n, m) => n + m.sessions, 0)).toBe(timelineYears(sessions)[0].sessions);
  });

  it('a month\'s weeks count only the days inside the month, so they add up to it', () => {
    const nov = timelineWeeks(sessions, 2026, 11);
    expect(nov.map(w => [w.week, w.from, w.to, w.sessions])).toEqual([
      ['2026-11-30', '2026-11-30', '2026-11-30', 1],
      ['2026-11-23', '2026-11-23', '2026-11-29', 1],
      ['2026-11-09', '2026-11-09', '2026-11-15', 2],
    ]);
    const dec = timelineWeeks(sessions, 2026, 12);
    expect(dec.map(w => [w.week, w.from, w.to, w.sessions])).toEqual([['2026-11-30', '2026-12-01', '2026-12-06', 1]]);
    // January 1 2026 sits in the week of Monday Dec 29 2025 — shown from the 1st.
    expect(timelineWeeks(sessions, 2026, 1).map(w => [w.week, w.from, w.to])).toEqual([['2025-12-29', '2026-01-01', '2026-01-04']]);
  });

  it('a week is its seven days, whatever month or year they are in', () => {
    expect(weekSessions(sessions, '2026-11-30').map(x => x.id).sort()).toEqual(['dec-tue', 'nov-mon-30']);
    expect(weekSessions(sessions, '2025-12-29').map(x => x.id).sort()).toEqual(['dec-31-2025', 'jan-1']);
    expect(weekRange('2025-12-29')).toEqual({ from: '2025-12-29', to: '2026-01-04' });
    expect(weekKeyOf(new Date(2026, 10, 29, 23))).toBe('2026-11-23'); // Sunday belongs to the Monday before
  });

  it('days: newest day first, inside a day the order it happened', () => {
    const days = timelineDays(weekSessions(sessions, '2026-11-09'));
    expect(days).toHaveLength(1);
    expect(days[0].key).toBe('2026-11-09');
    expect(days[0].sessions.map(x => x.id)).toEqual(['nov-9a', 'nov-9b']);
    expect(timelineDays(weekSessions(sessions, '2026-11-30')).map(d => d.key)).toEqual(['2026-12-01', '2026-11-30']);
  });

  it('load is minutes × effort over the rated sessions only, and says how many', () => {
    const t = timelineTotals(weekSessions(sessions, '2026-11-30'));
    expect(t).toMatchObject({ sessions: 2, rated: 2, load: 25 * 6 + 60 * 5, seconds: 5100, distanceM: 5000, activeDays: 2 });
    expect(timelineTotals(weekSessions(sessions, '2026-11-09'))).toMatchObject({ rated: 0, load: 0 });
    expect(timelineTotals([])).toEqual({ sessions: 0, seconds: 0, activeDays: 0, distanceM: 0, load: 0, rated: 0 });
  });

  it('the address: the deepest level that reads wins; anything else is the whole History', () => {
    expect(parseHistoryScope({ year: '2026' })).toEqual({ level: 'year', year: 2026 });
    expect(parseHistoryScope({ month: '2026-11' })).toEqual({ level: 'month', year: 2026, month: 11 });
    expect(parseHistoryScope({ week: '2026-11-09' })).toEqual({ level: 'week', week: '2026-11-09' });
    expect(parseHistoryScope({ week: '2026-11-11' })).toEqual({ level: 'week', week: '2026-11-09' }); // a Wednesday is its week
    expect(parseHistoryScope({ year: '2026', month: '2026-11', week: '2026-11-09' }).level).toBe('week');
    for (const bad of [{ year: '26' }, { year: '2026; drop' }, { month: '2026-13' }, { week: '2026-02-30' }, { week: '<script>' }, {}]) {
      expect(parseHistoryScope(bad)).toEqual({ level: 'all' });
    }
    // History sits under the Calendar tab (Training tab redesign, Task A, Dec 14 2026).
    expect(historyScopeSearch({ level: 'all' })).toBe('?tab=training&view=calendar');
    expect(historyScopeSearch({ level: 'year', year: 2026 })).toBe('?tab=training&view=calendar&year=2026');
    expect(historyScopeSearch({ level: 'month', year: 2026, month: 3 })).toBe('?tab=training&view=calendar&month=2026-03');
    expect(historyScopeSearch({ level: 'week', week: '2026-11-09' })).toBe('?tab=training&view=calendar&week=2026-11-09');
  });

  it('the way up: a week → its Monday\'s month → the year → History', () => {
    expect(scopeTrail({ level: 'week', week: '2026-11-30' })).toEqual([{ level: 'all' }, { level: 'year', year: 2026 }, { level: 'month', year: 2026, month: 11 }]);
    expect(scopeTrail({ level: 'month', year: 2026, month: 11 })).toEqual([{ level: 'all' }, { level: 'year', year: 2026 }]);
    expect(scopeTrail({ level: 'all' })).toEqual([]);
  });

  it('a workout\'s own page: its address, and its week\'s way up once it has loaded', () => {
    const id = '0b1e7c1a-6f0e-4b7e-9a57-1d2c3b4a5f60';
    expect(parseHistoryScope({ session: id })).toEqual({ level: 'session', id });
    expect(parseHistoryScope({ session: id.toUpperCase(), week: '2026-11-09' })).toEqual({ level: 'session', id });
    expect(parseHistoryScope({ session: 'w:1' })).toEqual({ level: 'all' });
    expect(parseHistoryScope({ session: `${id}'--` })).toEqual({ level: 'all' });
    expect(historyScopeSearch({ level: 'session', id })).toBe(`?tab=training&view=calendar&session=${id}`);
    expect(scopeTrail({ level: 'session', id })).toEqual([{ level: 'all' }]);
    expect(scopeTrail({ level: 'session', id }, at(2026, 12, 1))).toEqual([
      { level: 'all' },
      { level: 'year', year: 2026 },
      { level: 'month', year: 2026, month: 11 },
      { level: 'week', week: '2026-11-30' },
    ]);
  });

  it('the single-workout route reads through the one gate and is never a shared cache\'s', () => {
    const route = readFileSync(join(__dirname, '../../app/api/workouts/[id]/route.ts'), 'utf8');
    const get = route.slice(route.indexOf('export async function GET'), route.indexOf('export async function', route.indexOf('export async function GET') + 10));
    expect(get).toContain('resolveActivityAccess(supabase, currentUserId, session.profile_id)');
    expect(get).not.toContain(".from('follows')");
    // Task D (Dec 15 2026): a visitor's copy is projected (no rest, effort, reps left, muscles or notes).
    expect(get).toContain("{ session: isOwner ? session : projectWorkoutForVisitor(session) }, { headers: NO_STORE }");
    expect(get).toContain("session.status !== 'completed' || session.profile_hidden_at || !session.share_decided_at");
  });

  it('the workouts list and the body-metrics read go through the one gate too, and every answer is no-store', () => {
    for (const file of ['api/workouts', 'api/vitals']) {
      const route = readFileSync(join(__dirname, '../../app', file, 'route.ts'), 'utf8');
      expect(route, file).toContain('await resolveActivityAccess(supabase, currentUserId, profileId)');
      expect(route, file).not.toContain(".from('follows')");
      expect(route, file).toMatch(/export async function GET\(request: NextRequest\) \{\n {2}const response = await \w+\(request\);\n {2}response\.headers\.set\('Cache-Control', 'private, no-store'\);/);
    }
  });

  it('the words', () => {
    expect(totalTimeLabel(2700)).toBe('45 min');
    expect(totalTimeLabel(5400)).toBe('1 h 30 min');
    expect(totalTimeLabel(7200)).toBe('2 h');
    expect(totalTimeLabel(96.4 * 3600)).toBe('96 h 24 min');
    // One spelling with the Overview (formatDuration): the minutes stay from 10 h up,
    // 59:59 is an hour, a few seconds are a minute, and nothing is "0 min".
    expect(totalTimeLabel(12 * 3600 + 5 * 60)).toBe(formatDuration(12 * 3600 + 5 * 60));
    expect(totalTimeLabel(3599)).toBe('1 h');
    expect(totalTimeLabel(20)).toBe('1 min');
    expect(totalTimeLabel(0)).toBe('0 min');
    expect(dayRangeLabel('2026-11-09', '2026-11-15')).toBe('Nov 9 – 15');
    expect(dayRangeLabel('2026-11-30', '2026-12-06')).toBe('Nov 30 – Dec 6');
    expect(dayRangeLabel('2026-11-30', '2026-11-30')).toBe('Nov 30');
  });

  it('a workout\'s time in History is the Overview\'s rule, not the stored duration alone (Dec 11 2026)', () => {
    const reader = readFileSync(join(__dirname, '../training/timeline-server.ts'), 'utf8');
    expect(reader).toContain("import { sessionSeconds } from '@/lib/workouts/dashboard';");
    expect(reader).toContain('seconds: sessionSeconds({');
    expect(reader).not.toContain('num(r.duration_seconds) ?? 0');
    expect(reader).toContain("'id, title, started_at, ended_at, duration_seconds, timed, effort'");
    // The rule itself, on the narrow row History reads.
    const row = { timed: true, duration_seconds: null, started_at: '2026-12-01T15:00:00Z', ended_at: '2026-12-01T15:47:00Z' };
    expect(sessionSeconds(row)).toBe(47 * 60);
    expect(sessionSeconds({ ...row, duration_seconds: 0 })).toBe(47 * 60);
    expect(sessionSeconds({ ...row, duration_seconds: 1800 })).toBe(1800);
    expect(sessionSeconds({ ...row, timed: false })).toBe(0);
    expect(sessionSeconds({ ...row, ended_at: null })).toBe(0);
  });

  it('the reader keeps History\'s row rules and the route its gate', () => {
    const reader = readFileSync(join(__dirname, '../training/timeline-server.ts'), 'utf8');
    expect(reader).toContain(".is('profile_hidden_at', null).not('share_decided_at', 'is', null)");
    expect(reader).toContain(".eq('only_me', false)");
    expect(reader).toContain(".eq('status', 'completed')");
    const route = readFileSync(join(__dirname, '../../app/api/profile/[profileId]/training/timeline/route.ts'), 'utf8');
    expect(route).toContain('resolveActivityAccess');
    expect(route).toContain("aspectHidden(await fetchTrainingPrivacy(admin, profileId), 'workouts', isOwner)");
    expect(route).toContain("'private, no-store'");
  });
});
