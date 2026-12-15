import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionsActiveDays, sessionsWeekDays } from '../training/session-math';
import { latestClips, LATEST_CLIPS, type ClipSession } from '../training/clips';
import { strongestLifts, summarizeExercises, type ExerciseSession } from '../workouts/exercise-list';
import type { EntryExercise } from '../workouts/entries';

// The Overview's new numbers (Training tab redesign, Task A, Dec 14 2026): the profile card's day tiles,
// the strongest lifts and the latest clips. Each is a fold over what the tab already reads.

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

describe('the profile card\'s day tiles', () => {
  // Monday Dec 14 2026 … Sunday Dec 20 2026.
  const now = new Date(2026, 11, 16, 9);
  it('are the week\'s seven days, Monday first: true where the day holds a session', () => {
    const days = sessionsWeekDays([{ startedAt: at(2026, 12, 14) }, { startedAt: at(2026, 12, 16, 7) }, { startedAt: at(2026, 12, 16, 19) }, { startedAt: at(2026, 12, 20, 23) }], now);
    expect(days).toEqual([true, false, true, false, false, false, true]);
  });
  it('leave last week and next week out', () => {
    expect(sessionsWeekDays([{ startedAt: at(2026, 12, 13, 23) }, { startedAt: at(2026, 12, 21, 0) }], now)).toEqual([false, false, false, false, false, false, false]);
    expect(sessionsWeekDays([], now)).toEqual([false, false, false, false, false, false, false]);
  });
  it('count the same days the "active days" number counts', () => {
    const sessions = [at(2026, 12, 14), at(2026, 12, 15), at(2026, 12, 15, 20), at(2026, 12, 19), at(2026, 12, 10)].map(startedAt => ({ startedAt }));
    const tiles = sessionsWeekDays(sessions, now).filter(Boolean).length;
    expect(tiles).toBe(3);
    expect(tiles).toBe(sessionsActiveDays(sessions as unknown as Parameters<typeof sessionsActiveDays>[0], now));
  });
  it('hold across the week the clocks change (a day is a calendar day, never 24 hours)', () => {
    // Nov 1 2026 is the US clock change; its week is Mon Oct 26 … Sun Nov 1.
    const change = new Date(2026, 10, 1, 12);
    expect(sessionsWeekDays([{ startedAt: at(2026, 10, 26, 0) }, { startedAt: at(2026, 11, 1, 23) }], change)).toEqual([true, false, false, false, false, false, true]);
  });
});

const lift = (key: string, name: string, sets: Array<[number, number]>, extra: Partial<EntryExercise['sets'][number]> = {}): EntryExercise =>
  ({
    id: `${key}-${Math.random()}`,
    name,
    exerciseKey: key,
    category: 'strength',
    notes: null,
    sets: sets.map(([reps, weight], i) => ({ id: `${key}-${i}`, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completed: true, ...extra })),
  }) as unknown as EntryExercise;

const session = (id: string, startedAt: string, exercises: EntryExercise[], tested = false): ExerciseSession => ({ id, startedAt, title: id, exercises, ...(tested ? { tested: true } : {}) });

describe('strongest lifts', () => {
  const now = Date.parse(at(2026, 12, 14));
  const sessions: ExerciseSession[] = [
    session('a', at(2026, 6, 1), [lift('bench_press', 'Bench Press', [[5, 155]]), lift('squat', 'Squat', [[5, 250]])]),
    session('b', at(2026, 10, 20), [lift('bench_press', 'Bench Press', [[5, 185]]), lift('deadlift', 'Deadlift', [[3, 345]])]),
    session('c', at(2026, 12, 10), [lift('bench_press', 'Bench Press', [[5, 200]]), lift('barbell_row', 'Barbell Row', [[8, 170]]), lift('overhead_press', 'Overhead Press', [[8, 107.5]]), lift('push_up', 'Push-Up', [[29, 0]])]),
  ];

  it('are the four weighted lifts with the heaviest best set, heaviest first', () => {
    const top = strongestLifts(sessions, now);
    expect(top.map(l => [l.ref, l.heaviest])).toEqual([
      ['deadlift', 345],
      ['squat', 250],
      ['bench_press', 200],
      ['barbell_row', 170],
    ]);
    // A lift with no weight (push-ups) is never one of them; a fifth weighted lift is cut.
    expect(top.some(l => l.ref === 'push_up' || l.ref === 'overhead_press')).toBe(false);
    expect(strongestLifts(sessions, now, 10).map(l => l.ref)).toEqual(['deadlift', 'squat', 'bench_press', 'barbell_row', 'overhead_press']);
  });

  it('the numbers are the Exercises list\'s own bests', () => {
    const list = new Map(summarizeExercises(sessions).map(e => [e.ref, e.bests.heaviest]));
    for (const l of strongestLifts(sessions, now, 10)) expect(l.heaviest).toBe(list.get(l.ref));
  });

  it('a lift that rose in the last three months says by how much; one that did not, or is newer than that, says nothing', () => {
    const top = new Map(strongestLifts(sessions, now, 10).map(l => [l.ref, l.gain]));
    // Bench: 155 as it stood three months ago (Jun 1), 200 now.
    expect(top.get('bench_press')).toBe(45);
    // Squat has not moved since June.
    expect(top.get('squat')).toBeNull();
    // First lifted inside the window: no earlier number, no gain.
    expect(top.get('deadlift')).toBeNull();
    expect(top.get('barbell_row')).toBeNull();
  });

  it('a rise inside the record margin is not a rise', () => {
    const near = [session('a', at(2026, 6, 1), [lift('squat', 'Squat', [[5, 250]])]), session('b', at(2026, 12, 1), [lift('squat', 'Squat', [[5, 250.4]])])];
    expect(strongestLifts(near, now)[0].gain).toBeNull();
  });

  it('a warm-up is never the heaviest set', () => {
    const warm = [session('a', at(2026, 12, 1), [lift('squat', 'Squat', [[5, 300]], { setType: 'warmup' } as never), lift('bench_press', 'Bench Press', [[5, 100]])])];
    expect(strongestLifts(warm, now).map(l => l.ref)).toEqual(['bench_press']);
  });

  it('nothing lifted, nothing listed', () => {
    expect(strongestLifts([], now)).toEqual([]);
    expect(strongestLifts(sessions, now, 0)).toEqual([]);
  });
});

describe('latest clips', () => {
  const clip = (url: string, type = 'video') => ({ url, type, thumbnailUrl: `${url}.jpg` });
  const sessions: ClipSession[] = [
    { id: 'old', startedAt: at(2026, 12, 1), exercises: [{ name: 'Bench Press', position: 0, sets: [{ setNumber: 1, media: [clip('/m/old')] }] }] },
    {
      id: 'new',
      startedAt: at(2026, 12, 14),
      exercises: [
        { name: 'Deadlift', position: 1, sets: [{ setNumber: 2, media: [clip('/m/dl2')] }, { setNumber: 1, media: [] }] },
        { name: 'Squat', position: 0, sets: [{ setNumber: 3, media: [clip('/m/sq3', 'image'), clip('/m/sq3b')] }, { setNumber: 1, media: null }] },
      ],
    },
    { id: 'none', startedAt: at(2026, 12, 12), exercises: [{ name: 'Plank', position: 0, sets: [{ setNumber: 1, media: [] }] }] },
  ];

  it('are the newest three: newest workout first, then the order the workout was done in', () => {
    expect(LATEST_CLIPS).toBe(3);
    expect(latestClips(sessions).map(c => [c.sessionId, c.exercise, c.url, c.type])).toEqual([
      ['new', 'Squat', '/m/sq3', 'image'],
      ['new', 'Squat', '/m/sq3b', 'video'],
      ['new', 'Deadlift', '/m/dl2', 'video'],
    ]);
    expect(latestClips(sessions, 10).map(c => c.url)).toEqual(['/m/sq3', '/m/sq3b', '/m/dl2', '/m/old']);
  });

  it('each clip carries the workout it opens, its poster and nothing else of the set', () => {
    const [first] = latestClips(sessions, 1);
    expect(first).toEqual({ sessionId: 'new', startedAt: at(2026, 12, 14), exercise: 'Squat', url: '/m/sq3', type: 'image', thumbnailUrl: '/m/sq3.jpg', blurHash: null });
  });

  it('an entry with no address, or of another kind, is not a clip; no media, no clips', () => {
    const odd: ClipSession[] = [{ id: 'x', startedAt: at(2026, 12, 14), exercises: [{ name: 'Squat', position: 0, sets: [{ setNumber: 1, media: [{ url: '', type: 'video' }, { url: '/m/a', type: 'audio' }, { type: 'video' }, clip('/m/ok')] }] }] }];
    expect(latestClips(odd).map(c => c.url)).toEqual(['/m/ok']);
    expect(latestClips([])).toEqual([]);
    expect(latestClips(sessions, 0)).toEqual([]);
  });
});

describe('the Overview\'s readers', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), 'src', p), 'utf8');

  it('the picker imports nothing; the reader hands a visitor only sessions that visitor could open, through the media proxy', () => {
    expect(src('lib/training/clips.ts')).not.toMatch(/^import /m);
    const reader = src('lib/training/clips-server.ts');
    expect(reader).toMatch(/\.eq\('status', 'completed'\)/);
    expect(reader).toMatch(/if \(opts\.visitor\) q = q\.is\('profile_hidden_at', null\)\.not\('share_decided_at', 'is', null\);/);
    expect(reader).toMatch(/proxyWorkoutMedia\(/);
    // Only what a tile needs is read: never a rest, a weight, a note.
    expect(reader).toMatch(/const SELECT = 'id, started_at, exercises:workout_exercises \( name, position, sets:workout_sets \( set_number, media \) \)';/);
  });

  it('the clips route: the one gate, then the workouts switch; hidden is said, not shown as empty; never cached', () => {
    const route = src('app/api/profile/[profileId]/training/clips/route.ts');
    expect(route).toMatch(/resolveActivityAccess\(admin, user\?\.id \?\? null, profileId\)/);
    expect(route).toMatch(/aspectHidden\(await fetchTrainingPrivacy\(admin, profileId\), 'workouts', isOwner\)/);
    expect(route).toMatch(/\{ clips: \[\], isOwner: false, hidden: true \}/);
    expect(route).toMatch(/readLatestClips\(admin, profileId, \{ visitor: !isOwner \}\)/);
    // Six answers, and the three of the per-lift read (Task B): every one uncached.
    expect(route.match(/headers: NO_STORE/g)?.length).toBe(9);
    expect(route).toMatch(/if \(error instanceof Response\) return error;/);
  });

  it('the bests route sends the strongest lifts; with the sessions private it does not say when a lift rose', () => {
    const route = src('app/api/profile/[profileId]/training/bests/route.ts');
    expect(route).toMatch(/const strongest = strongestLifts\(read\.sessions, Date\.now\(\)\);/);
    expect(route).toMatch(/strongest: sessionsHidden \? strongest\.map\(l => \(\{ \.\.\.l, gain: null \}\)\) : strongest,/);
  });

  it('the tab: private is said in the reader\'s words and is never a zero; loading is grey shapes; a failure offers "Try again"', () => {
    const tab = src('components/TrainingTab.tsx');
    expect(tab).toContain('keeps training private');
    expect(tab).toContain('Nothing from this tab is shared.');
    expect(tab).toContain('keeps workouts private');
    expect(tab).not.toContain('Your training is private');
    expect(tab).not.toMatch(/hasn(&apos;|')t recorded a session yet/);
    expect(tab).toMatch(/week=\{workoutsHidden \? null : \{ streak: hasRecorded \? streak : null, days: weekDays \}\}/);
    expect(tab).toMatch(/setWorkoutsHidden\(year\.hidden === true\);/);
    expect(tab).not.toContain('Loader2');
    expect(tab).toMatch(/<TrainingCardSkeleton rows=\{1\} tall \/>/);
    expect(tab).toMatch(/<TrainingCardError\s+what="Training"/);
    // The settings window is named for what it is.
    expect(src('components/training/TrainingSettingsModal.tsx')).toContain('heading="Training settings"');
    expect(src('components/training/TrainingSettingsModal.tsx')).not.toContain('Update body metrics');
    // The card states: a status while loading, an alert with one button when it failed.
    const card = src('components/training/TrainingCard.tsx');
    expect(card).toMatch(/role="status" aria-label="Loading"/);
    expect(card).toMatch(/role="alert"/);
    expect(card).toContain('Try again');
  });
});
