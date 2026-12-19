import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { muscleBackfillFor, muscleBackfillUndo } from '../workouts/muscle-backfill';
import { workoutPostStatsFromSession } from '../workouts/post-stats';
import type { ServerWorkoutSession } from '../workouts/serialize';

// Filling in an older workout post's muscles (Tom, Dec 18 2026): counted from
// the saved workout as a post made today counts them; only the `muscles` key
// is added; a post with no saved muscles stays "No muscle data".

const set = (n: number, reps: number, weight: number) => ({ set_number: n, reps, weight, weight_unit: 'lbs', duration_seconds: null, distance: null, distance_unit: null, completed_at: null, media: [], set_type: 'normal' });
const session = (over: Partial<ServerWorkoutSession> = {}): ServerWorkoutSession => ({
  id: 'w1', profile_id: 'u1', status: 'completed', title: 'Push day', started_at: '2026-10-21T08:00:00Z', ended_at: '2026-10-21T08:45:00Z', duration_seconds: 2700, timed: true, post_id: 'p1', notes: null, source: 'live',
  exercises: [{ id: 'e1', client_id: 'c1', name: 'Bench Press', exercise_key: 'bench_press', category: 'strength', position: 0, notes: null, sets: [set(1, 8, 100), set(2, 8, 100)] }],
  ...over,
} as unknown as ServerWorkoutSession);
// An older post: every key a post had before 336, and no muscles.
const old = { type: 'workout_session', workout_session_id: 'w1', title: 'Push day', duration_seconds: 2700, exercise_count: 1, total_sets: 2, total_volume_lbs: 1600, top_line: 'Bench Press 100 lbs × 8', prs: [{ label: 'Bench 1RM', display: '125 lbs' }] };

describe('filling in an older workout post\'s muscles', () => {
  it('adds ONLY the muscles key, with the counts a post made today carries', () => {
    const got = muscleBackfillFor(session(), old);
    if (!got.fill) throw new Error(`expected a fill, got ${got.reason}`);
    const { muscles, ...rest } = got.stats;
    expect(rest).toEqual(old);
    expect(Object.keys(got.stats)).toEqual([...Object.keys(old), 'muscles']);
    expect(muscles).toEqual(got.muscles);
    expect(got.muscles.length).toBeGreaterThan(0);
    for (const m of got.muscles) expect(m.sets).toBeGreaterThan(0);
    // The same list the live writer stores for this session.
    expect(got.muscles).toEqual(workoutPostStatsFromSession(session(), old)!.muscles);
  });
  it('leaves a post alone when it already has muscles, is not this workout\'s, or the workout is open', () => {
    expect(muscleBackfillFor(session(), { ...old, muscles: [{ group: 'quads', sets: 3 }] })).toEqual({ fill: false, reason: 'has_muscles' });
    expect(muscleBackfillFor(session(), { ...old, muscles: [] })).toEqual({ fill: false, reason: 'has_muscles' });
    expect(muscleBackfillFor(session(), { ...old, workout_session_id: 'w2' })).toEqual({ fill: false, reason: 'other_session' });
    expect(muscleBackfillFor(session({ status: 'active' }), old)).toEqual({ fill: false, reason: 'not_completed' });
    for (const stats of [null, undefined, 'x', [], { type: 'stat_line' }, {}]) expect(muscleBackfillFor(session(), stats)).toEqual({ fill: false, reason: 'not_a_workout_post' });
  });
  it('a workout with no muscles to count stays "No muscle data": cardio, an exercise the catalog cannot place, sets with nothing in them', () => {
    const cardio = session({ exercises: [{ id: 'e1', client_id: 'c1', name: 'Easy spin', exercise_key: null, category: 'cardio', position: 0, notes: null, sets: [{ ...set(1, 0, 0), reps: null, weight: null, duration_seconds: 600 }] }] } as unknown as Partial<ServerWorkoutSession>);
    expect(muscleBackfillFor(cardio, old)).toEqual({ fill: false, reason: 'no_muscles' });
    const empty = session({ exercises: [{ id: 'e1', client_id: 'c1', name: 'Bench Press', exercise_key: 'bench_press', category: 'strength', position: 0, notes: null, sets: [{ ...set(1, 0, 0), reps: null, weight: null }] }] } as unknown as Partial<ServerWorkoutSession>);
    expect(muscleBackfillFor(empty, old)).toEqual({ fill: false, reason: 'no_muscles' });
    expect(muscleBackfillFor(session({ exercises: [] }), old)).toEqual({ fill: false, reason: 'no_muscles' });
  });
  it('the undo removes the key only while the post still holds exactly what was written', () => {
    const got = muscleBackfillFor(session(), old);
    if (!got.fill) throw new Error('expected a fill');
    expect(muscleBackfillUndo(got.stats, got.muscles)).toEqual(old);
    // The database hands an object's keys back in its own order (found on staging, Dec 18 2026): still the same list.
    const asStored = got.muscles.map(m => (m.main === undefined ? { sets: m.sets, group: m.group } : { main: m.main, sets: m.sets, group: m.group }));
    expect(muscleBackfillUndo({ ...old, muscles: asStored }, got.muscles)).toEqual(old);
    expect(muscleBackfillUndo({ ...got.stats, muscles: got.muscles.slice(1) }, got.muscles)).toBeNull();
    // The post changed since (the athlete edited the workout): the undo leaves it.
    expect(muscleBackfillUndo({ ...got.stats, muscles: [{ group: 'quads', sets: 9 }] }, got.muscles)).toBeNull();
    expect(muscleBackfillUndo(old, got.muscles)).toBeNull();
    expect(muscleBackfillUndo(null, got.muscles)).toBeNull();
  });
  it('the script: counts by default, writes only with --write and an undo file, refuses production without its own switch, re-reads before each write', () => {
    const script = readFileSync(join(process.cwd(), 'scripts/backfill-workout-muscles.mjs'), 'utf8');
    expect(script).toMatch(/const write = args\.includes\('--write'\);/);
    expect(script).toMatch(/TARGET_ENV === 'prod' && write && process\.env\.BACKFILL_ALLOW_PROD !== '1'/);
    expect(script).toMatch(/writeFileSync\(undoPath/);
    // The undo file exists on disk BEFORE the first write.
    // A write names the post, its owner, and "still has no muscles".
    expect(script).toMatch(/posts\?id=eq\.\$\{post\.id\}&profile_id=eq\.\$\{post\.profile_id\}&stats_data->muscles=is\.null/);
    const firstSave = script.indexOf('saveUndo();');
    expect(firstSave).toBeGreaterThan(-1);
    expect(firstSave).toBeLessThan(script.indexOf('profile_id=eq.${post.profile_id}&stats_data->muscles=is.null'));
    expect(script).not.toMatch(/method: 'DELETE'/);
  });
});
