import sharp from 'sharp';
import { expect, type APIRequestContext } from '@playwright/test';
import { readErrorBody } from './qa-user';

// The Training tab redesign's athlete (docs/specs/training-tab-redesign.md, "Seed data"): what every
// task's spec stands on. Written through the app's own routes, as the athlete, so each row is the shape
// the screens write: eight weeks of workouts with a warm-up, a drop set, a set to failure, reps left and
// rest times; three routines, one saved without weights; two weigh-ins; a clip on a set.

const DAY = 86_400_000;
const ago = (days: number, hour = 3) => new Date(Date.now() - days * DAY - hour * 3_600_000).toISOString();
const dayKey = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

type SetExtra = { setType?: 'warmup' | 'drop' | 'failure'; setTypeManual?: boolean; rir?: number; restSeconds?: number; media?: Array<{ url: string; type: string }> };
const set = (n: number, reps: number, weight: number | null, extra: SetExtra = {}) => ({
  setNumber: n, reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [], ...extra,
});
const lift = (name: string, exerciseKey: string, sets: Array<ReturnType<typeof set>>) => ({ name, exerciseKey, category: 'strength', notes: null, sets });
const planned = (reps: number | null, weight: number | null) => ({ reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null });

/** One image as the editor uploads it: intent → PUT to storage → complete. The stored URL. */
export async function uploadSetClip(api: APIRequestContext): Promise<string> {
  const bytes = await sharp({ create: { width: 12, height: 16, channels: 3, background: '#7c3aed' } }).jpeg().toBuffer();
  const intent = await api.post('/api/upload/post-media/intent', { data: { type: 'image/jpeg', size: bytes.length } });
  expect(intent.ok(), await readErrorBody(intent)).toBe(true);
  const { path, signedUrl } = await intent.json();
  const put = await api.put(signedUrl, { data: bytes, headers: { 'Content-Type': 'image/jpeg' } });
  expect(put.ok(), await put.text()).toBe(true);
  const complete = await api.post('/api/upload/post-media/complete', { data: { path, type: 'image/jpeg' } });
  expect(complete.ok(), await readErrorBody(complete)).toBe(true);
  return (await complete.json()).url as string;
}

export interface TrainingSeed {
  /** Workout ids, newest first. */
  workouts: string[];
  /** The newest workout: the one with the clip. */
  clipWorkout: string;
  routines: string[];
  /** Weeks in a row with a workout, this week included. */
  weeks: number;
  /** How far the bench rose over the last three months, in lbs (200 now, 155 before). */
  benchGain: number;
  /** The heaviest set of each seeded lift, in lbs. */
  heaviest: { deadlift: number; squat: number; bench_press: number; barbell_row: number; overhead_press: number };
}

/**
 * Seeds the athlete behind `api` (their own signed-in request context). Every workout is finished and
 * decided ("Done", shared with the profile), so a visitor may read it.
 */
export async function seedTraining(api: APIRequestContext, opts: { weeks?: number; clip?: boolean } = {}): Promise<TrainingSeed> {
  const weeks = opts.weeks ?? 8;
  const clipUrl = opts.clip === false ? null : await uploadSetClip(api);
  const workouts: string[] = [];
  for (let w = 0; w < weeks; w++) {
    // The bench rises 5 lbs a week to 200 this week; the oldest is 200 − 5 × (weeks − 1).
    const bench = 200 - 5 * w;
    const newest = w === 0;
    const exercises = [
      lift('Bench Press', 'bench_press', [
        set(1, 10, 95, { setType: 'warmup', setTypeManual: true, restSeconds: 60 }),
        set(2, 5, bench, { rir: 2, restSeconds: 150, ...(newest && clipUrl ? { media: [{ url: clipUrl, type: 'image' }] } : {}) }),
        set(3, 5, bench, { rir: 1, restSeconds: 150 }),
        set(4, 8, bench - 40, { setType: 'drop', setTypeManual: true, restSeconds: 30 }),
      ]),
      lift('Squat', 'squat', [set(1, 5, 250, { restSeconds: 180 }), set(2, 5, 250, { setType: 'failure', setTypeManual: true, rir: 0 })]),
      ...(w % 2 === 0 ? [lift('Deadlift', 'deadlift', [set(1, 3, 345, { restSeconds: 200 })])] : [lift('Barbell Row', 'barbell_row', [set(1, 8, 170, { restSeconds: 90 })])]),
      ...(newest ? [lift('Overhead Press', 'overhead_press', [set(1, 8, 107.5)]), lift('Push-Up', 'push_up', [set(1, 29, null)])] : []),
    ];
    const made = await api.post('/api/workouts', { data: { mode: 'manual', title: newest ? 'Push Day' : `Week ${w} session`, startedAt: ago(w * 7), durationSeconds: 3000, exercises } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    const id = (await made.json()).session.id as string;
    const decided = await api.patch(`/api/workouts/${id}`, { data: { decided: true } });
    expect(decided.ok(), await readErrorBody(decided)).toBe(true);
    workouts.push(id);
  }

  // One bench session from before the last three months (155 lbs): what "Strongest lifts" measures a rise from.
  {
    const made = await api.post('/api/workouts', { data: { mode: 'manual', title: 'Early bench', startedAt: ago(100), durationSeconds: 1800, exercises: [lift('Bench Press', 'bench_press', [set(1, 5, 155)])] } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    const id = (await made.json()).session.id as string;
    expect((await api.patch(`/api/workouts/${id}`, { data: { decided: true } })).ok()).toBe(true);
    workouts.push(id);
  }

  // Three routines; the third is saved without weights.
  const routines: string[] = [];
  const plans = [
    { name: 'Push Day', weightsMode: 'weights', exercises: [{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [planned(5, 200), planned(5, 200), planned(5, 200)] }] },
    { name: 'Leg Day', weightsMode: 'weights', exercises: [{ name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, targetSets: 2, sets: [planned(5, 250), planned(5, 250)] }] },
    { name: 'Pull Day', weightsMode: 'empty', exercises: [{ name: 'Barbell Row', exerciseKey: 'barbell_row', category: 'strength', notes: null, targetSets: 3 }, { name: 'Deadlift', exerciseKey: 'deadlift', category: 'strength', notes: null, targetSets: 1 }] },
  ];
  for (const data of plans) {
    const made = await api.post('/api/workout-routines', { data });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    routines.push((await made.json()).routine.id as string);
  }

  // Two weigh-ins, a month apart.
  for (const [days, display] of [[30, 181], [1, 178]] as const) {
    const r = await api.post('/api/vitals/body-measurement', { data: { recorded_at: dayKey(days), height: days === 30 ? { height_cm: 178 } : null, weight: { display, unit: 'lbs' } } });
    expect(r.ok(), await readErrorBody(r)).toBe(true);
  }

  return { workouts, clipWorkout: workouts[0], routines, weeks, benchGain: 45, heaviest: { deadlift: 345, squat: 250, bench_press: 200, barbell_row: 170, overhead_press: 107.5 } };
}
