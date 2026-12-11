// A place with a clock change, set BEFORE any date is made: CI runs in UTC, where a
// week is always 168 hours and the streak bug below could never show.
process.env.TZ = 'America/Toronto';

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { sessionsActiveDays, sessionsStreakWeeks, sessionsWeeklySummary, type TrainingSession } from '../training/session-math';
import { formatDuration } from '../workouts/summary';
import { formatHeight } from '../formatters';
import { computeMetricStats, type BodyMetricEntry } from '../../components/training/metric-stats';

// The Training tab report of Dec 10 2026: four numbers the screen got wrong.

const session = (y: number, m: number, d: number, h = 17, over: Partial<TrainingSession> = {}): TrainingSession => ({
  id: `${y}-${m}-${d}-${h}`, kind: 'workout', startedAt: new Date(y, m - 1, d, h).toISOString(), seconds: 3600, volumeLbs: 1000, title: 'Push day', ...over,
});

describe('a week is a calendar week, even when the clocks change', () => {
  it('this test runs where the clocks change', () => {
    // Nov 1 2026, Toronto: the week of Mon Oct 26 is 169 hours long.
    expect(new Date(2026, 10, 2).getTime() - new Date(2026, 9, 26).getTime()).toBe(169 * 3_600_000);
  });

  it('a streak runs through the autumn clock change', () => {
    // One session in each of ten weeks, Mon Oct 5 … Mon Dec 7. It read 6 (stopped at Nov 2).
    const mondays = [[10, 5], [10, 12], [10, 19], [10, 26], [11, 2], [11, 9], [11, 16], [11, 23], [11, 30], [12, 7]];
    const sessions = mondays.map(([m, d]) => session(2026, m, d + 1));
    expect(sessionsStreakWeeks(sessions, new Date(2026, 11, 10, 9))).toBe(10);
  });

  it('a streak runs through the spring clock change', () => {
    // Mar 8 2026: the week of Mon Mar 2 is 167 hours long.
    const sessions = [session(2026, 2, 24), session(2026, 3, 3), session(2026, 3, 10), session(2026, 3, 17)];
    expect(sessionsStreakWeeks(sessions, new Date(2026, 2, 18, 9))).toBe(4);
  });

  it('a gap still ends a streak', () => {
    const sessions = [session(2026, 11, 3), session(2026, 11, 17), session(2026, 11, 24)];
    expect(sessionsStreakWeeks(sessions, new Date(2026, 10, 25, 9))).toBe(2);
  });

  it('a streak longer than a year is counted whole, from when every session started', () => {
    // 80 weeks in a row, one session each Wednesday back from Dec 9 2026. The Overview's own
    // list is the last 52 weeks (500 rows a table), so this read 52 or 53.
    const starts = Array.from({ length: 80 }, (_, i) => ({ startedAt: new Date(2026, 11, 9 - 7 * i, 18).toISOString() }));
    expect(sessionsStreakWeeks(starts, new Date(2026, 11, 10, 9))).toBe(80);
    // The year's list alone stops at its edge.
    expect(sessionsStreakWeeks(starts.slice(0, 52), new Date(2026, 11, 10, 9))).toBe(52);
    // The tab counts from the all-time starts when the route sent them; the route reads them with the timeline's row rules.
    const src = (p: string) => fs.readFileSync(path.join(process.cwd(), 'src', p), 'utf8');
    expect(src('components/TrainingTab.tsx')).toContain('sessionsStreakWeeks(streakStarts ? streakStarts.map(startedAt => ({ startedAt })) : sessions)');
    expect(src('app/api/profile/[profileId]/training/history/route.ts')).toContain('readSessionStarts(admin, profileId, access.audience)');
    const reader = src('lib/training/timeline-server.ts');
    const starter = reader.slice(reader.indexOf('export async function readSessionStarts'), reader.indexOf('export async function readTrainingTimeline'));
    expect(starter).toContain(".select('started_at')");
    expect(starter).toContain(".is('profile_hidden_at', null).not('share_decided_at', 'is', null)");
    expect(starter).toContain(".eq('only_me', false)");
  });

  it('"last week" is the whole week before, from its Monday midnight', () => {
    // Now: Wed Nov 4 2026. Last week began Mon Oct 26 00:00; a fixed 168 hours began it at 01:00.
    const early = session(2026, 10, 26, 0, { startedAt: new Date(2026, 9, 26, 0, 30).toISOString() });
    const summary = sessionsWeeklySummary([early, session(2026, 11, 3)], new Date(2026, 10, 4, 9));
    expect(summary.workouts).toBe(1);
    expect(summary.prior.workouts).toBe(1);
  });

  it('the last hour of a 167-hour week is still this week', () => {
    // Now: Wed Mar 4 2026; the week ends Sun Mar 8 at midnight, 167 hours after it began.
    const now = new Date(2026, 2, 4, 9);
    const late = session(2026, 3, 8, 23, { startedAt: new Date(2026, 2, 8, 23, 30).toISOString() });
    const nextMonday = session(2026, 3, 9, 0, { startedAt: new Date(2026, 2, 9, 0, 30).toISOString() });
    expect(sessionsActiveDays([late], now)).toBe(1);
    expect(sessionsActiveDays([nextMonday], now)).toBe(0);
  });
});

describe('a time is rounded whole, then split', () => {
  it('59:59 is an hour, never "60 min"', () => {
    expect(formatDuration(3599)).toBe('1 h');
    expect(formatDuration(3569)).toBe('59 min');
    expect(formatDuration(7170)).toBe('2 h');
    expect(formatDuration(7140)).toBe('1 h 59 min');
    expect(formatDuration(5430)).toBe('1 h 31 min');
  });
  it('what already read right still does', () => {
    expect(formatDuration(45)).toBe('1 min');
    expect(formatDuration(0)).toBe('1 min');
    expect(formatDuration(47 * 60)).toBe('47 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3720)).toBe('1 h 2 min');
  });
});

describe('a height is rounded to whole inches, then split', () => {
  it('182 cm is 6\'0", never 5\'12"', () => {
    expect(formatHeight(182)).toBe('6\'0"');
    expect(formatHeight(178)).toBe('5\'10"');
    expect(formatHeight(152)).toBe('5\'0"');
    expect(formatHeight(null)).toBe('—');
  });
});

describe('"since first recorded" is a readable number', () => {
  const entry = (key: string, unit: string, value: number, date: string): BodyMetricEntry => ({
    id: `${key}-${date}`, profile_id: 'p', metric_key: key, metric_category: 'speed', metric_label: key, value, value_display: null, unit, notes: null, source: 'manual', recorded_at: date, created_at: `${date}T12:00:00Z`, linked_post_id: null,
  });
  it('25.5 in after 24.2 in is +1.3 in', () => {
    const stats = computeMetricStats('vertical_jump', [entry('vertical_jump', 'in', 24.2, '2026-10-11'), entry('vertical_jump', 'in', 25.5, '2026-11-20')]);
    expect(stats?.deltaText).toBe('+1.3 in since first recorded');
  });
  it('a whole change stays whole; a mile time never reads "60s"', () => {
    const jump = computeMetricStats('broad_jump', [entry('broad_jump', 'in', 100, '2026-10-11'), entry('broad_jump', 'in', 104, '2026-11-20')]);
    expect(jump?.deltaText).toBe('+4 in since first recorded');
    const mile = computeMetricStats('mile_run', [entry('mile_run', 'min', 435.2, '2026-10-11'), entry('mile_run', 'min', 375.6, '2026-11-20')]);
    expect(mile?.deltaText).toBe('-1m 0s since first recorded');
  });
});

describe('the Training tab reads the names the route sends', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  it('height, weight and the saved privacy switches arrive', () => {
    const route = read('src/app/api/vitals/route.ts');
    const tab = read('src/components/TrainingTab.tsx');
    expect(route).toContain('currentBodyMetrics: {');
    expect(route).toContain('trainingPrivacy: privacy');
    expect(tab).toContain('setCurrentBodyMetrics(data.currentBodyMetrics || null)');
    expect(tab).toContain('setTrainingPrivacy(data.trainingPrivacy ?? null)');
  });
});
