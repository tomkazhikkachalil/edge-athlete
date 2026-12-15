import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PROGRESS_RANGE, filterRecords, liftInRange, orderLifts, parseProgressRange, parseRecordsFilter, PROGRESS_RANGES, rangeStart, RECORDS_FILTERS, thenAndNow } from '../training/progress';
import { liftClips, type LiftClipRow } from '../training/clips';
import { summarizeExercises, type ExerciseSession } from '../workouts/exercise-list';
import { isStaleTrainingQuery, parseTrainingAddress, trainingViewSearch } from '../training/views';
import type { EntryExercise } from '../workouts/entries';

// Training → Progress (Training tab redesign, Task B, Dec 15 2026): the range, a lift over a range,
// the picker's order, "Then and now", the Records filters, and the address that names them.

const DAY = 86_400_000;
const now = new Date(2026, 11, 15, 12).getTime();
const ago = (days: number) => new Date(now - days * DAY).toISOString();
const pt = (days: number, value: number) => ({ startedAt: ago(days), value });

describe('the range', () => {
  it('is 1M, 3M, 1Y, All — 30, 90 and 365 days back, or everything; 3M when the address names none', () => {
    expect(PROGRESS_RANGES.map(r => [r.label, r.days])).toEqual([['1M', 30], ['3M', 90], ['1Y', 365], ['All', null]]);
    expect(DEFAULT_PROGRESS_RANGE).toBe('3m');
    expect(rangeStart('1m', now)).toBe(now - 30 * DAY);
    expect(rangeStart('1y', now)).toBe(now - 365 * DAY);
    expect(rangeStart('all', now)).toBeNull();
    for (const v of ['1m', '3m', '1y', 'all']) expect(parseProgressRange(v)).toBe(v);
    for (const v of [null, undefined, '', '6m', '1M', 'constructor']) expect(parseProgressRange(v)).toBe('3m');
  });
});

describe('a lift over a range', () => {
  // Oldest first, as the chart reads them.
  const points = [pt(400, 135), pt(100, 155), pt(60, 185), pt(20, 200), pt(5, 195)];
  const v = (p: { value: number }) => p.value;

  it('keeps the sessions inside the range; the large number is the heaviest of them', () => {
    expect(liftInRange(points, v, '3m', now).points.map(v)).toEqual([185, 200, 195]);
    expect(liftInRange(points, v, '3m', now).top).toBe(200);
    expect(liftInRange(points, v, '1m', now).points.map(v)).toEqual([200, 195]);
    expect(liftInRange(points, v, '1y', now).points.map(v)).toEqual([155, 185, 200, 195]);
    expect(liftInRange(points, v, 'all', now).points).toHaveLength(5);
  });

  it('the change is the latest session minus the first in range (never the best minus the first)', () => {
    expect(liftInRange(points, v, '3m', now).change).toBe(10); // 195 − 185
    expect(liftInRange(points, v, '1m', now).change).toBe(-5); // 195 − 200
    expect(liftInRange(points, v, 'all', now).change).toBe(60); // 195 − 135
    expect(liftInRange([pt(3, 100), pt(1, 102.5)], v, '1m', now).change).toBe(2.5);
  });

  it('one session has a number and no change; none has neither', () => {
    expect(liftInRange([pt(3, 100)], v, '1m', now)).toEqual({ points: [pt(3, 100)], top: 100, topIndex: 0, change: null });
    expect(liftInRange([pt(400, 135), pt(100, 155)], v, '1m', now)).toEqual({ points: [], top: null, topIndex: -1, change: null });
    expect(liftInRange([], v, 'all', now)).toEqual({ points: [], top: null, topIndex: -1, change: null });
  });

  it('the gold point is the FIRST session to reach the best (a later one that equals it did not set it)', () => {
    const tied = [pt(80, 185), pt(40, 200), pt(10, 200)];
    expect(liftInRange(tied, v, '3m', now).topIndex).toBe(1);
    expect(liftInRange(points, v, '3m', now).topIndex).toBe(1);
  });

  it('a session on the range\'s first instant is inside it', () => {
    expect(liftInRange([{ startedAt: new Date(now - 30 * DAY).toISOString(), value: 1 }], v, '1m', now).points).toHaveLength(1);
    expect(liftInRange([{ startedAt: new Date(now - 30 * DAY - 1).toISOString(), value: 1 }], v, '1m', now).points).toHaveLength(0);
  });
});

describe('the picker row', () => {
  it('lists the most trained lift first; then the most recently trained; then by name', () => {
    const list = [
      { name: 'Squat', sessions: 4, lastAt: ago(3) },
      { name: 'Bench Press', sessions: 9, lastAt: ago(10) },
      { name: 'Row', sessions: 4, lastAt: ago(1) },
      { name: 'Curl', sessions: 4, lastAt: ago(1) },
    ];
    expect(orderLifts(list).map(l => l.name)).toEqual(['Bench Press', 'Curl', 'Row', 'Squat']);
  });
  it('with the sessions private (no counts, no dates) the order is the name\'s; the list is not changed in place', () => {
    const list = [{ name: 'Squat', sessions: null, lastAt: null }, { name: 'Bench Press', sessions: null, lastAt: null }];
    expect(orderLifts(list).map(l => l.name)).toEqual(['Bench Press', 'Squat']);
    expect(list[0].name).toBe('Squat');
  });
});

describe('then and now', () => {
  const clip = (sessionId: string, days: number) => ({ sessionId, startedAt: ago(days) });
  it('is the first and the latest session in range that have a clip', () => {
    const clips = [clip('c', 5), clip('a', 200), clip('b', 60), clip('b', 60)];
    expect(thenAndNow(clips, '3m', now)?.map(c => c.sessionId)).toEqual(['b', 'c']);
    expect(thenAndNow(clips, 'all', now)?.map(c => c.sessionId)).toEqual(['a', 'c']);
  });
  it('hides with fewer than two sessions (two clips of one workout are one)', () => {
    expect(thenAndNow([clip('a', 5), clip('a', 5)], '3m', now)).toBeNull();
    expect(thenAndNow([clip('a', 200), clip('b', 5)], '3m', now)).toBeNull();
    expect(thenAndNow([], 'all', now)).toBeNull();
  });
});

describe('one clip per lift per workout', () => {
  const m = (url: string) => ({ url, type: 'video', thumbnailUrl: null });
  const rows: LiftClipRow[] = [
    { sessionId: 's1', startedAt: ago(30), ref: 'bench_press', name: 'Bench Press', sets: [{ setNumber: 2, media: [m('/b2')] }, { setNumber: 1, media: [m('/b1'), m('/b1b')] }] },
    { sessionId: 's1', startedAt: ago(30), ref: 'squat', name: 'Squat', sets: [{ setNumber: 1, media: [] }] },
    { sessionId: 's2', startedAt: ago(2), ref: 'bench_press', name: 'Bench Press', sets: [{ setNumber: 1, media: [m('/n1')] }] },
    // A second card of the same lift in one workout: the first card's clip stands.
    { sessionId: 's2', startedAt: ago(2), ref: 'bench_press', name: 'Bench Press', sets: [{ setNumber: 1, media: [m('/n2')] }] },
  ];
  it('is the first attached, in set order; newest workout first; a lift with no clip has none', () => {
    expect(liftClips(rows).map(c => [c.sessionId, c.ref, c.url])).toEqual([
      ['s2', 'bench_press', '/n1'],
      ['s1', 'bench_press', '/b1'],
    ]);
    expect(liftClips([])).toEqual([]);
  });
});

describe('Records', () => {
  it('filters: All, Lifts, Tests, This month (the reader\'s calendar month; a best with no date is never this month\'s)', () => {
    expect(RECORDS_FILTERS.map(f => f.label)).toEqual(['All', 'Lifts', 'Tests', 'This month']);
    const today = new Date(2026, 11, 15, 12);
    const records = [
      { kind: 'lift' as const, id: 'a', at: new Date(2026, 11, 1, 0, 30).toISOString() },
      { kind: 'lift' as const, id: 'b', at: new Date(2026, 10, 30, 23, 30).toISOString() },
      { kind: 'lift' as const, id: 'c', at: null },
      { kind: 'test' as const, id: 'd', at: '2026-12-07' },
      { kind: 'test' as const, id: 'e', at: '2025-12-07' },
    ];
    expect(filterRecords(records, 'all', today).map(r => r.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(filterRecords(records, 'lifts', today).map(r => r.id)).toEqual(['a', 'b', 'c']);
    expect(filterRecords(records, 'tests', today).map(r => r.id)).toEqual(['d', 'e']);
    expect(filterRecords(records, 'month', today).map(r => r.id)).toEqual(['a', 'd']);
    for (const v of [null, '', 'week', 'ALL']) expect(parseRecordsFilter(v)).toBe('all');
    expect(parseRecordsFilter('month')).toBe('month');
  });

  const lift = (key: string, name: string, weight: number): EntryExercise =>
    ({ id: `${key}-${weight}`, name, exerciseKey: key, category: 'strength', notes: null, sets: [{ id: 's', reps: 5, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completed: true }] }) as unknown as EntryExercise;
  const session = (id: string, days: number, exercises: EntryExercise[], tested = false): ExerciseSession => ({ id, startedAt: ago(days), title: id, exercises, ...(tested ? { tested: true } : {}) });

  it('a best carries when it was set and in which workout: the FIRST session to reach it', () => {
    const list = summarizeExercises([session('a', 90, [lift('bench_press', 'Bench Press', 185)]), session('b', 40, [lift('bench_press', 'Bench Press', 200)]), session('c', 5, [lift('bench_press', 'Bench Press', 200)])]);
    expect(list[0]).toMatchObject({ ref: 'bench_press', headline: { kind: 'heaviest', value: 200 }, bestAt: ago(40), bestSession: 'b' });
  });
  it('a best that is a tested max has its day and no workout', () => {
    const list = summarizeExercises([session('a', 90, [lift('squat', 'Squat', 250)]), session('t', 10, [lift('squat', 'Squat', 300)], true)]);
    expect(list[0]).toMatchObject({ ref: 'squat', bestAt: ago(10), bestSession: null });
  });
});

describe('the address', () => {
  it('Progress names a lift or the muscle map with its range, or Records with its filter; the defaults are not written', () => {
    expect(trainingViewSearch('progress', { lift: 'bench_press', range: '3m' })).toBe('?tab=training&view=progress&lift=bench_press');
    expect(trainingViewSearch('progress', { lift: 'bench_press', range: '1y' })).toBe('?tab=training&view=progress&lift=bench_press&range=1y');
    expect(trainingViewSearch('progress', { range: 'all' })).toBe('?tab=training&view=progress&range=all');
    expect(trainingViewSearch('progress', { show: 'muscles', range: '1m' })).toBe('?tab=training&view=progress&show=muscles&range=1m');
    expect(trainingViewSearch('progress', { show: 'body', range: '1m' })).toBe('?tab=training&view=progress&show=body');
    expect(trainingViewSearch('progress', { show: 'records', filter: 'all', range: '1y' })).toBe('?tab=training&view=progress&show=records');
    expect(trainingViewSearch('progress', { show: 'records', filter: 'month' })).toBe('?tab=training&view=progress&show=records&filter=month');
    // The range is Progress's alone.
    expect(trainingViewSearch('calendar', { range: '1y' })).toBe('?tab=training&view=calendar');
  });
  it('Records is a shared place: anyone lands on it, and its address is never stale', () => {
    expect(parseTrainingAddress({ view: 'progress', show: 'records' }, false)).toEqual({ view: 'progress', show: 'records', lift: null });
    expect(parseTrainingAddress({ view: 'progress', show: 'records', lift: 'squat' }, true)).toEqual({ view: 'progress', show: 'records', lift: null });
    expect(isStaleTrainingQuery({ tab: 'training', view: 'progress', show: 'records' }, false)).toBe(false);
  });
});

describe('the screens', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), 'src', p), 'utf8');
  it('the rule file imports nothing; the lift card reads the range through it and opens a workout from a point', () => {
    expect(src('lib/training/progress.ts')).not.toMatch(/^import /m);
    const card = src('components/training/LiftCard.tsx');
    expect(card).toMatch(/liftInRange\(allPoints, p => p\.bests\[chartKind\]!, range, now\)/);
    expect(card).toMatch(/<LiftChart[\s\S]{0,700}onOpen=\{onOpenSession\}/);
    // Every weight carries its unit: the large number's unit is written beside it.
    expect(card).toMatch(/chartKind === 'reps' \? 'reps' : unit === 'kg' \? 'kg' : 'lbs'/);
    const chart = src('components/training/LiftChart.tsx');
    // A point is a 44 px target; the best is gold.
    expect(chart).toMatch(/h-11 w-11/);
    expect(chart).toMatch(/best \? 'var\(--mech-gold\)' : 'var\(--gym-primary\)'/);
  });
  it('the picker: Muscles for the athlete alone, then the lifts by sessions, then Body; it scrolls sideways with no bar', () => {
    const view = src('components/training/ProgressView.tsx');
    expect(view).toMatch(/const lifts = useMemo\(\(\) => orderLifts\(ready\?\.exercises \?\? \[\]\), \[ready\]\);/);
    expect(view).toMatch(/\{owner && \(\s*<button type="button" aria-pressed=\{show === 'muscles'\}/);
    expect(view.indexOf('data-training-progress-part="muscles"')).toBeLessThan(view.indexOf('data-progress-lift={l.ref}'));
    expect(view.indexOf('data-progress-lift={l.ref}')).toBeLessThan(view.indexOf('data-training-progress-part="body"'));
    expect(view).toMatch(/overflow-x-auto[^"]*\[scrollbar-width:none\][^"]*\[&::-webkit-scrollbar\]:hidden/);
    // Private is said in the reader's words.
    expect(view).toContain('keeps personal bests private');
  });
  it('the clips route answers per lift behind the same gate, and admits only an exercise identity', () => {
    const route = src('app/api/profile/[profileId]/training/clips/route.ts');
    expect(route).toMatch(/if \(query\.get\('by'\) === 'lift'\) \{/);
    expect(route).toMatch(/if \(ref !== null && !REF\.test\(ref\)\) return NextResponse\.json\(\{ error: 'Exercise not found' \}, \{ status: 404, headers: NO_STORE \}\);/);
    expect(route.indexOf("aspectHidden(await fetchTrainingPrivacy(admin, profileId), 'workouts', isOwner)")).toBeLessThan(route.indexOf("query.get('by') === 'lift'"));
    const reader = src('lib/training/clips-server.ts');
    expect(reader).toMatch(/if \(opts\.visitor\) q = q\.is\('session\.profile_hidden_at', null\)\.not\('session\.share_decided_at', 'is', null\);/);
    // With the sessions private, when a best was set is private too.
    expect(src('app/api/profile/[profileId]/training/bests/route.ts')).toMatch(/lastAt: null, sessions: null, bestAt: null, bestSession: null/);
  });
});
