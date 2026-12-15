import { test, expect, request as pwRequest } from './helpers/test';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// Training's Exercises view (Training redesign PR 5, Nov 11 2026): a visitor
// can see an athlete's bests for the first time — folded ONLY from sessions
// that visitor could open. A hidden or undecided workout's numbers never
// surface through a best, a chart or a session row.

const DAY = 86_400_000;
const set = (reps: number, weight: number) => ({ setNumber: 1, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

test('a visitor sees an exercise\'s bests from the sessions they may open — never a hidden or undecided workout\'s numbers; the privacy aspects hold @mobile', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await createQaUser({ displayName: 'Lia Lifter', firstName: 'Lia', lastName: 'Lifter' });
  const visitor = await createQaUser({ displayName: 'Vee Viewer', firstName: 'Vee', lastName: 'Viewer' });
  const admin = adminClient();
  const ownerApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: await mintStorageState(owner), extraHTTPHeaders: bypassHeaders() });
  const visitorState = await mintStorageState(visitor);
  const visitorApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState: visitorState, viewport: { width: 375, height: 812 }, extraHTTPHeaders: bypassHeaders() });
  try {
    expect((await admin.from('profiles').update({ visibility: 'public' }).eq('id', owner.id)).error).toBeNull();

    const log = async (daysAgo: number, title: string, exercises: Array<{ name: string; exerciseKey: string | null; sets: unknown[] }>, fate: 'decided' | 'hidden' | 'undecided') => {
      const res = await ownerApi.post('/api/workouts', {
        data: { mode: 'manual', startedAt: new Date(Date.now() - daysAgo * DAY).toISOString(), durationSeconds: 1800, title, exercises: exercises.map(e => ({ ...e, category: 'strength', notes: null })) },
      });
      expect(res.ok(), await readErrorBody(res)).toBe(true);
      const id = (await res.json()).session.id as string;
      if (fate !== 'undecided') {
        const decided = await ownerApi.patch(`/api/workouts/${id}`, { data: { decided: true } });
        expect(decided.ok(), await readErrorBody(decided)).toBe(true);
      }
      if (fate === 'hidden') {
        const hidden = await ownerApi.patch(`/api/workouts/${id}`, { data: { hidden: true } });
        expect(hidden.ok(), await readErrorBody(hidden)).toBe(true);
      }
      return id;
    };
    const a = await log(30, 'QA base', [{ name: 'Bench Press', exerciseKey: 'bench_press', sets: [set(5, 185)] }, { name: 'DB Curl', exerciseKey: null, sets: [set(10, 30)] }], 'decided');
    // Typed by hand: the same lift as the catalog's (one identity).
    const b = await log(20, 'QA better', [{ name: 'bench press', exerciseKey: null, sets: [set(5, 195)] }], 'decided');
    const hiddenId = await log(10, 'QA hidden', [{ name: 'Bench Press', exerciseKey: 'bench_press', sets: [set(1, 250)] }], 'hidden');
    const undecidedId = await log(5, 'QA undecided', [{ name: 'Bench Press', exerciseKey: 'bench_press', sets: [set(1, 240)] }], 'undecided');

    // Every writer stored the reference; one row is put back to NULL — a row a deploy older than 306 wrote is still read.
    const { data: refs } = await admin.from('workout_exercises').select('exercise_ref').eq('profile_id', owner.id);
    expect((refs ?? []).map(r => r.exercise_ref).sort()).toEqual(['bench_press', 'bench_press', 'bench_press', 'bench_press', 'db_curl']);
    expect((await admin.from('workout_exercises').update({ exercise_ref: null }).eq('session_id', a).eq('exercise_key', 'bench_press')).error).toBeNull();

    type List = { exercises: Array<{ ref: string; name: string; area: string; headline: { kind: string; value: number }; lastAt: string | null; sessions: number | null }>; hidden?: boolean; sessionsHidden?: boolean; isOwner: boolean };
    type Detail = { exercise: { bests: { heaviest: number } }; timeline: Array<{ sessionId: string; records: string[] }>; sessionsHidden?: boolean; hidden?: boolean };
    const list = async (api: typeof ownerApi) => {
      const res = await api.get(`/api/profile/${owner.id}/training/bests`);
      expect(res.status()).toBe(200);
      expect(res.headers()['cache-control']).toBe('private, no-store');
      return (await res.json()) as List;
    };
    const detail = async (api: typeof ownerApi) => (await (await api.get(`/api/profile/${owner.id}/training/bests?exercise=bench_press`)).json()) as Detail;

    // ── The owner: everything, the hidden 250 included.
    const mine = await list(ownerApi);
    expect(mine.isOwner).toBe(true);
    expect(mine.exercises.map(e => [e.ref, e.area, e.headline.value, e.sessions])).toEqual([['bench_press', 'chest', 250, 4], ['db_curl', 'other', 30, 1]]);
    expect((await detail(ownerApi)).timeline.map(p => p.sessionId)).toEqual([undecidedId, hiddenId, b, a]);

    // ── The visitor: 195 — never 250 (hidden) or 240 (undecided); two sessions; the record is the second one's.
    const theirs = await list(visitorApi);
    expect(theirs.isOwner).toBe(false);
    expect(theirs.exercises.map(e => [e.ref, e.headline.value, e.sessions])).toEqual([['bench_press', 195, 2], ['db_curl', 30, 1]]);
    const seen = await detail(visitorApi);
    expect(seen.exercise.bests.heaviest).toBe(195);
    expect(seen.timeline.map(p => p.sessionId)).toEqual([b, a]);
    expect(seen.timeline[0].records).toContain('heaviest');
    expect(seen.timeline[1].records).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain('250');
    expect(JSON.stringify(seen)).not.toContain(hiddenId);
    // An exercise nobody logged, a value that is not an identity, a profile that is not there.
    expect((await visitorApi.get(`/api/profile/${owner.id}/training/bests?exercise=squat`)).status()).toBe(404);
    expect((await visitorApi.get(`/api/profile/${owner.id}/training/bests?exercise=${encodeURIComponent('x,exercise_ref.is.null')}`)).status()).toBe(404);
    expect((await visitorApi.get('/api/profile/00000000-0000-4000-8000-000000000000/training/bests')).status()).toBe(404);

    // ── A TESTED MAX (PR 6): the athlete types in a squat they never logged here. It is an exercise with a best
    // for the visitor too; only its owner can remove it; a malformed one is refused.
    const tested = await ownerApi.post('/api/vitals', { data: { metric_key: 'squat', metric_category: 'strength', metric_label: 'Squat', value: 315, value_display: '315 lbs', unit: 'lbs', recorded_at: '2026-06-01', source: 'tested_max' } });
    expect(tested.ok(), await readErrorBody(tested)).toBe(true);
    // The answer is one saved row under one key: read the row, whatever the payload names it.
    const testedId = Object.values((await tested.json()) as Record<string, { id: string }>)[0].id;
    for (const bad of [{ value: 0 }, { value: 9000 }, { unit: 'stone' }, { metric_key: 'a b' }, { recorded_at: '2999-01-01' }, { metric_category: 'body' }]) {
      const res = await ownerApi.post('/api/vitals', { data: { metric_key: 'squat', metric_category: 'strength', metric_label: 'Squat', value: 315, unit: 'lbs', recorded_at: '2026-06-01', source: 'tested_max', ...bad } });
      expect(res.status(), JSON.stringify(bad)).toBe(400);
    }
    const withSquat = await list(visitorApi);
    expect(withSquat.exercises.find(e => e.ref === 'squat')).toMatchObject({ area: 'legs', headline: { kind: 'heaviest', value: 315 }, sessions: 0 });
    expect((await visitorApi.delete(`/api/vitals?id=${testedId}`)).status()).toBe(404);
    expect((await list(visitorApi)).exercises.some(e => e.ref === 'squat')).toBe(true);
    expect((await ownerApi.delete(`/api/vitals?id=${testedId}`)).status()).toBe(200);
    expect((await ownerApi.delete(`/api/vitals?id=${testedId}`)).status()).toBe(404);
    expect((await list(visitorApi)).exercises.some(e => e.ref === 'squat')).toBe(false);

    // ── The screen, as the visitor at phone width: the exercise's own address on /athlete/[id].
    const page = await ctx.newPage();
    await page.goto(`/athlete/${owner.id}?tab=training&view=progress&lift=bench_press`);
    const exercisePage = page.locator('[data-exercise-detail="bench_press"]');
    await expect(exercisePage.locator('[data-exercise-best="heaviest"]')).toContainText('195 lbs', { timeout: 30_000 });
    await expect(exercisePage.locator('[data-exercise-session]')).toHaveCount(2);
    // "One wave", phase 2: a session row is a door for a visitor too — the workout's own page — and so is a best.
    await expect(exercisePage.locator('[data-exercise-session] [data-exercise-session-door]')).toHaveCount(2);
    await expect(exercisePage.locator('[data-exercise-best="heaviest"] [data-exercise-best-door]')).toHaveCount(1);
    await expect(page.getByText('250')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // The best → the session it was set in → that session's exercise row → back on the exercise's page; Back returns to the session.
    await exercisePage.locator('[data-exercise-best="heaviest"] [data-exercise-best-door]').click();
    const sessionPage = page.locator('[data-timeline-session-page]');
    await expect(sessionPage).toContainText('195', { timeout: 20_000 });
    await expect(page).toHaveURL(/view=calendar&session=[0-9a-f-]{36}$/);
    await expect(page.getByText('250')).toHaveCount(0);
    // The Workout page (Task D): an exercise's row opens to its sets, where "History" is the door to the lift.
    await sessionPage.locator('[data-post-set-line]').filter({ hasText: 'Bench Press' }).click();
    await sessionPage.locator('[data-exercise-door="bench_press"]').click();
    await expect(page).toHaveURL(/view=progress&lift=bench_press$/);
    await expect(exercisePage.locator('[data-exercise-best="heaviest"]')).toContainText('195 lbs', { timeout: 20_000 });
    await page.goBack();
    await expect(sessionPage).toBeVisible({ timeout: 20_000 });
    await page.goForward();
    await expect(exercisePage).toBeVisible({ timeout: 20_000 });
    // The picker row holds every lift; Records lists each one's headline best.
    await expect(page.locator('[data-progress-lift="db_curl"]')).toBeVisible();
    await page.locator('[data-training-all-records]').click();
    await expect(page.locator('[data-record-card="lift:bench_press"]')).toContainText('195 lbs', { timeout: 20_000 });
    await expect(page.locator('[data-record-card="lift:db_curl"]')).toBeVisible();
    // Records is a step: Back returns to the lift it was opened from.
    await page.goBack();
    await expect(exercisePage).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // ── The privacy aspects. Workouts private: the bests stand, the sessions and their timing are withheld.
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id)).error).toBeNull();
    const noSessions = await list(visitorApi);
    expect(noSessions.sessionsHidden).toBe(true);
    expect(noSessions.exercises.map(e => [e.ref, e.headline.value, e.lastAt, e.sessions])).toEqual([['bench_press', 195, null, null], ['db_curl', 30, null, null]]);
    const bestsOnly = await detail(visitorApi);
    expect(bestsOnly.exercise.bests.heaviest).toBe(195);
    expect(bestsOnly.timeline).toEqual([]);
    expect(bestsOnly.sessionsHidden).toBe(true);
    // Records private: nothing at all — and the owner still has everything.
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: true, workouts: false } }).eq('id', owner.id)).error).toBeNull();
    const none = await list(visitorApi);
    expect(none.hidden).toBe(true);
    expect(none.exercises).toEqual([]);
    expect((await detail(visitorApi)).hidden).toBe(true);
    expect((await list(ownerApi)).exercises).toHaveLength(2);
    await page.reload();
    await expect(page.locator('[data-training-private="records"]')).toContainText('keeps personal bests private', { timeout: 30_000 });
    await expect(page.locator('[data-progress-lift]')).toHaveCount(0);
  } finally {
    await ctx.close();
    await ownerApi.dispose();
    await visitorApi.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
});
