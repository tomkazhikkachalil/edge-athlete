import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { emptyEntrySet, type EntryExercise, type EntrySet } from '../workouts/entries';
import { plateStates } from '../workouts/muscles';
import {
  MUSCLE_HISTORY_DAYS,
  MUSCLE_PERIOD_DEFAULT,
  MUSCLE_PERIODS,
  leastWorked,
  mostWorked,
  muscleHistorySince,
  muscleSessionOf,
  muscleStats,
  periodWindow,
  regionChange,
  regionChangeText,
  regionStats,
  regionWeeks,
  setsText,
  statCounts,
  topLifts,
  type MuscleSession,
} from '../workouts/muscle-history';

// Training → Muscles (the change note of Dec 9 2026, Part 3): hard sets per muscle over a period, for the athlete alone.

const set = (n: number, reps: number | null, weight: number | null, extra: Partial<EntrySet> = {}): EntrySet => ({ ...emptyEntrySet(n), reps, weight, weightUnit: weight === null ? null : 'lbs', ...extra });
const ex = (name: string, key: string | null, sets: EntrySet[], extra: Partial<EntryExercise> = {}): EntryExercise => ({ clientId: `c-${name}`, name, exerciseKey: key, category: 'strength', notes: null, sets, ...extra });
const root = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

// Wednesday Dec 9 2026, 15:00 local. The week starts Monday Dec 7.
const NOW = new Date(2026, 11, 9, 15, 0, 0);
const at = (daysAgo: number, hour = 10) => new Date(2026, 11, 9 - daysAgo, hour, 0, 0).toISOString();
const bench = (n: number) => ({ name: 'Bench Press', main: ['upper_chest', 'lower_chest'], assist: ['front_delts', 'triceps'], sets: n }) as MuscleSession['lifts'][number];
const squat = (n: number) => ({ name: 'Squat', main: ['quads', 'glutes'], assist: ['adductors', 'lower_back', 'abs'], sets: n }) as MuscleSession['lifts'][number];
const dips = (n: number) => ({ name: 'Dips', main: ['triceps', 'lower_chest'], assist: ['front_delts'], sets: n }) as MuscleSession['lifts'][number];

describe('a finished workout reduced to its lifts', () => {
  it('keeps the sets that count and the muscles the card would count; untagged and empty exercises are left out', () => {
    const session = muscleSessionOf('2026-12-09T10:00:00Z', [
      ex('Bench Press', 'bench_press', [set(1, 10, 45, { setType: 'warmup' }), set(2, 5, 100), set(3, 5, 100), set(4, null, null)]),
      ex('Sled Push', null, [set(1, 5, 90)], { category: 'other' }),
      ex('Hammer Curl', null, [set(1, 10, 30)], { primaryMuscles: ['biceps'], secondaryMuscles: ['forearms'] }),
      ex('Run', 'run', [{ ...emptyEntrySet(1), distance: 5, durationSeconds: 1500 }], { category: 'cardio' }),
      ex('Squat', 'squat', [set(1, 10, 45, { setType: 'warmup' })]),
    ]);
    expect(session).toEqual({ startedAt: '2026-12-09T10:00:00Z', lifts: [
      { name: 'Bench Press', main: ['upper_chest', 'lower_chest'], assist: ['front_delts', 'triceps'], sets: 2 },
      { name: 'Hammer Curl', main: ['biceps'], assist: ['forearms'], sets: 1 },
    ] });
  });
});

describe('periods', () => {
  it('Week, Month, 3 months — Month by default; each is that many days ending today, and the same number before', () => {
    expect(MUSCLE_PERIODS.map(p => [p.label, p.days])).toEqual([['Week', 7], ['Month', 30], ['3 months', 90]]);
    expect(MUSCLE_PERIOD_DEFAULT).toBe('month');
    const week = periodWindow('week', NOW);
    expect(new Date(week.from)).toEqual(new Date(2026, 11, 3));
    expect(new Date(week.to)).toEqual(new Date(2026, 11, 10));
    expect(new Date(week.prevFrom)).toEqual(new Date(2026, 10, 26));
    const quarter = periodWindow('quarter', NOW);
    expect(Math.round((quarter.to - quarter.from) / 86_400_000)).toBe(90);
    expect(Math.round((quarter.from - quarter.prevFrom) / 86_400_000)).toBe(90);
    // The server reads far enough back for the longest period and the one before it.
    expect(MUSCLE_HISTORY_DAYS).toBe(180);
    expect(Date.parse(muscleHistorySince(NOW))).toBeLessThanOrEqual(quarter.prevFrom);
  });

  it('every number follows the period: a workout 10 days ago is in the month, not in the week', () => {
    const sessions: MuscleSession[] = [{ startedAt: at(0), lifts: [bench(3)] }, { startedAt: at(10), lifts: [bench(4)] }, { startedAt: at(6, 1), lifts: [dips(2)] }];
    const week = periodWindow('week', NOW);
    const month = periodWindow('month', NOW);
    const upper = (w: { from: number; to: number }) => muscleStats(sessions, w.from, w.to).find(s => s.group === 'upper_chest')!.sets;
    expect(upper(week)).toBe(3);
    expect(upper(month)).toBe(7);
    // The first day of the week window counts from its midnight (six days ago, 01:00).
    expect(muscleStats(sessions, week.from, week.to).find(s => s.group === 'triceps')).toEqual({ group: 'triceps', sets: 3.5, main: 2, assist: 3 });
  });
});

describe('per muscle', () => {
  const sessions: MuscleSession[] = [{ startedAt: at(1), lifts: [bench(4), dips(3)] }, { startedAt: at(3), lifts: [squat(5)] }];
  const win = periodWindow('month', NOW);
  const stats = muscleStats(sessions, win.from, win.to);

  it('all 20 muscles, each with its main sets, the sets it helped in, and the total (main + half the assist)', () => {
    expect(stats).toHaveLength(20);
    const of = (g: string) => stats.find(s => s.group === g)!;
    expect(of('lower_chest')).toEqual({ group: 'lower_chest', sets: 7, main: 7, assist: 0 });
    expect(of('triceps')).toEqual({ group: 'triceps', sets: 5, main: 3, assist: 4 });
    expect(of('front_delts')).toEqual({ group: 'front_delts', sets: 3.5, main: 0, assist: 7 });
    expect(of('calves')).toEqual({ group: 'calves', sets: 0, main: 0, assist: 0 });
    expect(setsText(3.5)).toBe('3.5');
    expect(setsText(7)).toBe('7');
  });

  it('the figure: levels across all 20 for the period; a muscle that only helped is an outline', () => {
    const counts = statCounts(stats);
    expect(counts[0]).toEqual({ group: 'lower_chest', sets: 7, main: 7 });
    expect(plateStates(counts)).toMatchObject({ lower_chest: 'targeted', triceps: 'targeted', front_delts: 'assisted', adductors: 'assisted', calves: 'untrained' });
  });

  it('most worked: the top three; least worked: up to four of the lowest, zeros included, in the body\'s order, never one of the top', () => {
    expect(mostWorked(stats).map(s => [s.group, s.sets])).toEqual([['lower_chest', 7], ['triceps', 5], ['glutes', 5]]);
    expect(leastWorked(stats)).toEqual(['side_delts', 'rear_delts', 'biceps', 'forearms']);
    // With one muscle trained there is one "most"; with nothing, none — and the least are the first four of the body.
    const one = muscleStats([{ startedAt: at(1), lifts: [{ name: 'Curl', main: ['biceps'], assist: [], sets: 2 }] }], win.from, win.to);
    expect(mostWorked(one).map(s => s.group)).toEqual(['biceps']);
    expect(leastWorked(one)).not.toContain('biceps');
    expect(statCounts(muscleStats([], win.from, win.to))).toEqual([]);
  });
});

describe('per region', () => {
  it('the change against the period before: up, down, Same under 3 %, New from nothing, nothing for nothing', () => {
    expect(regionChange(28, 25)).toEqual({ kind: 'up', pct: 12 });
    expect(regionChange(15, 20)).toEqual({ kind: 'down', pct: 25 });
    expect(regionChange(20.5, 20)).toEqual({ kind: 'same' });
    expect(regionChange(19.5, 20)).toEqual({ kind: 'same' });
    expect(regionChange(20.6, 20)).toEqual({ kind: 'up', pct: 3 });
    expect(regionChange(4, 0)).toEqual({ kind: 'new' });
    expect(regionChange(0, 6)).toEqual({ kind: 'down', pct: 100 });
    expect(regionChange(0, 0)).toBeNull();
    expect([regionChange(28, 25), regionChange(15, 20), regionChange(20, 20), regionChange(4, 0), regionChange(0, 0)].map(regionChangeText)).toEqual(['▲ 12%', '▼ 25%', 'Same', 'New', '']);
  });

  it('all six are listed, highest first, with their bar, their level and every muscle of the region', () => {
    const sessions: MuscleSession[] = [{ startedAt: at(1), lifts: [bench(4), squat(5)] }, { startedAt: at(40), lifts: [bench(5)] }];
    const win = periodWindow('month', NOW);
    const regions = regionStats(muscleStats(sessions, win.from, win.to), muscleStats(sessions, win.prevFrom, win.from));
    // Hips and legs: quads 5, glutes 5, adductors 2.5. Chest 8. Core (abs) 2.5 and Back (lower back) 2.5 tie in the body's order.
    expect(regions.map(r => [r.region, r.sets])).toEqual([['Hips and legs', 12.5], ['Chest', 8], ['Shoulders', 2], ['Arms', 2], ['Core', 2.5], ['Back', 2.5]].sort((a, b) => (b[1] as number) - (a[1] as number)));
    expect(regions.map(r => r.region)).toEqual(['Hips and legs', 'Chest', 'Core', 'Back', 'Shoulders', 'Arms']);
    expect(regions[0]).toMatchObject({ level: 3, frac: 1, change: { kind: 'new' } });
    // Chest was 10 in the 30 days before (5 sets × 2 muscles), 8 now.
    expect(regions[1]).toMatchObject({ level: 2, change: { kind: 'down', pct: 20 } });
    expect(regions[1].muscles.map(m => m.group)).toEqual(['upper_chest', 'lower_chest']);
    expect(regions.find(r => r.region === 'Hips and legs')!.muscles.map(m => m.group)).toEqual(['glutes', 'abductors', 'adductors', 'quads', 'hamstrings', 'calves']);
    // Nothing in the period: six rows at 0, no change said when the period before was empty too.
    const none = regionStats(muscleStats([], win.from, win.to), muscleStats([], win.prevFrom, win.from));
    expect(none.map(r => [r.region, r.sets, r.change, r.level, r.frac])).toEqual(['Chest', 'Shoulders', 'Arms', 'Core', 'Back', 'Hips and legs'].map(r => [r, 0, null, 0, 0]));
  });

  it('by week: six calendar weeks from Monday, oldest first, the latest marked — whatever the period', () => {
    const sessions: MuscleSession[] = [
      { startedAt: at(0), lifts: [bench(3)] }, // Wed Dec 9 — this week
      { startedAt: at(2, 23), lifts: [bench(2)] }, // Mon Dec 7, 23:00 — this week
      { startedAt: at(3), lifts: [dips(4)] }, // Sun Dec 6 — last week
      { startedAt: at(36), lifts: [bench(1)] }, // Tue Nov 3 — the oldest of the six weeks (Nov 2)
      { startedAt: at(40), lifts: [bench(9)] }, // Oct 30 — before the six weeks
    ];
    const weeks = regionWeeks(sessions, 'Chest', NOW);
    expect(weeks.map(w => w.label)).toEqual(['Nov 2', 'Nov 9', 'Nov 16', 'Nov 23', 'Nov 30', 'Dec 7']);
    // Bench: 2 chest muscles per set. Dips: lower chest only.
    expect(weeks.map(w => w.sets)).toEqual([2, 0, 0, 0, 4, 10]);
    expect(weeks.map(w => w.isCurrent)).toEqual([false, false, false, false, false, true]);
    expect(regionWeeks(sessions, 'Arms', NOW).map(w => w.sets)).toEqual([0.5, 0, 0, 0, 4, 2.5]);
  });

  it('top lifts: up to three exercises that gave the region the most hard sets in the period, names folded', () => {
    const win = periodWindow('month', NOW);
    const sessions: MuscleSession[] = [
      { startedAt: at(1), lifts: [bench(4), dips(3), { name: 'Incline Bench Press', main: ['upper_chest'], assist: ['lower_chest', 'front_delts', 'triceps'], sets: 3 }] },
      { startedAt: at(5), lifts: [{ ...bench(2), name: 'bench  press' }, { name: 'Push-Ups', main: ['upper_chest', 'lower_chest'], assist: ['front_delts', 'triceps', 'abs'], sets: 1 }] },
      { startedAt: at(50), lifts: [{ name: 'Old Press', main: ['upper_chest'], assist: [], sets: 30 }] },
    ];
    // Bench 6 sets × 2 = 12; incline 3 + 1.5 = 4.5; dips 3; push-ups 2.
    expect(topLifts(sessions, 'Chest', win.from, win.to)).toEqual(['Bench Press', 'Incline Bench Press', 'Dips']);
    expect(topLifts(sessions, 'Hips and legs', win.from, win.to)).toEqual([]);
    expect(topLifts(sessions, 'Core', win.from, win.to)).toEqual(['Push-Ups']);
  });
});

describe('the screen and its reader — source pins', () => {
  const screen = root('src/components/training/TrainingMuscles.tsx');
  const reader = root('src/lib/workouts/muscle-history-server.ts');

  it('one read of the athlete\'s own finished workouts; nothing personal beyond the sets is selected', () => {
    expect(reader).toMatch(/\.eq\('profile_id', profileId\)\s+\.eq\('status', 'completed'\)\s+\.gte\('started_at', since\)/);
    expect(reader).toMatch(/primary_muscles, secondary_muscles/);
    expect(reader).not.toMatch(/media|rest_seconds|rir|suggested_weight|missed_reps/);
    expect(screen.match(/fetch\(/g)?.length).toBe(1);
    expect(screen).toMatch(/fetch\('\/api\/workouts\/muscles', \{ credentials: 'include' \}\)/);
  });

  it('the screen: the period switch, the overview with 68 px figures, the legend by theme, the empty line; no goals or advice', () => {
    expect(screen).toMatch(/useState<MusclePeriod>\(MUSCLE_PERIOD_DEFAULT\)/);
    expect(screen).toMatch(/<MuscleFigures counts=\{view\.counts\} size=\{68\} gap=\{10\} \/>/);
    expect(screen).toMatch(/No workouts in this period/);
    expect(screen).toMatch(/theme === 'dark' \? 'Brighter = more sets' : 'Darker = more sets'/);
    expect(screen).toMatch(/Targeted/);
    expect(screen).toMatch(/Assisted only/);
    expect(screen).toMatch(/Most worked/);
    expect(screen).toMatch(/Least worked/);
    expect(screen).toMatch(/'Not trained'/);
    expect(screen).toMatch(/By week/);
    expect(screen).toMatch(/Top lifts/);
    // The first region is open until the athlete chooses; one at a time.
    expect(screen).toMatch(/const open = chosen === undefined \? view\.regions\[0\]\?\.region \?\? null : chosen;/);
    expect(screen).toMatch(/lg:grid-cols-2/);
    expect(screen.toLowerCase()).not.toMatch(/overtrain|undertrain|goal|target:|recommend|should|too little|too much/);
    expect(screen).not.toMatch(/#[0-9a-fA-F]{6}\b/);
  });
});
