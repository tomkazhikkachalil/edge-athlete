import { test, expect, request as pwRequest } from './helpers/test';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { slideConfirm } from './helpers/workouts';

// Strength training = the Workout, finished (activities details A10, Oct 16
// 2026): every exercise keeps its records — derived from the sets, never
// stored — and a finished workout shows its new ones; effort is asked on the
// summary; Training lists the records; the recorder's picker opens a workout.

const set = (n: number, reps: number | null, weight: number | null) => ({ setNumber: n, reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: new Date().toISOString(), media: [] });

test('a workout beating last week shows its new PRs (and none for a first-ever lift), saves its effort; Training lists the records; the picker opens a workout @mobile', async ({ browser }) => {
  test.setTimeout(240_000);
  const u = await createQaUser({ displayName: 'Lifter Lou', firstName: 'Lifter', lastName: 'Lou' });
  const storageState = await mintStorageState(u);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState, viewport: { width: 375, height: 812 }, extraHTTPHeaders: bypassHeaders() });
  try {
    // Last week: bench 185 × 5, pull-ups 10.
    const past = await api.post('/api/workouts', {
      data: { mode: 'manual', startedAt: new Date(Date.now() - 7 * 86_400_000).toISOString(), durationSeconds: 2400, title: 'Last week', exercises: [
        { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, 185)] },
        { name: 'Pull-Ups', exerciseKey: 'pull_ups', category: 'strength', notes: null, sets: [set(1, 10, null)] },
        // A 1 s plank last week: today's stopwatch hold of a few seconds beats it (Stopwatch additions, Oct 23 2026).
        { name: 'Plank', exerciseKey: 'plank', category: 'mobility', notes: null, sets: [{ ...set(1, null, null), durationSeconds: 1 }] },
      ] },
    });
    expect(past.ok(), await readErrorBody(past)).toBe(true);
    // Today: bench 195 × 5 (heaviest + e1RM + volume), pull-ups 12, a first-ever deadlift.
    const started = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const session = (await started.json()).session as { id: string; updated_at: string; last_activity_at: string };
    const id = session.id;
    // Stamped from the SERVER's clock (the entries guard refuses a save older than
    // the session's own stamp — a test machine's clock may run behind the host's).
    const savedAt = Math.max(Date.now(), Date.parse(session.updated_at), Date.parse(session.last_activity_at)) + 1000;
    const seeded = await api.put(`/api/workouts/${id}/entries`, {
      data: { savedAt, exercises: [
        { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, 195)] },
        { name: 'Pull-Ups', exerciseKey: 'pull_ups', category: 'strength', notes: null, sets: [set(1, 12, null)] },
        { name: 'Deadlift', exerciseKey: 'deadlift', category: 'strength', notes: null, sets: [set(1, 5, 315)] },
        { name: 'Plank', exerciseKey: 'plank', category: 'mobility', notes: null, sets: [{ ...set(1, null, null), completedAt: null }] },
      ] },
    });
    expect(seeded.ok(), await readErrorBody(seeded)).toBe(true);
    expect((await seeded.json()).stale ?? false).toBe(false);

    const page = await ctx.newPage();
    await page.goto(`/app/workout/${id}`);
    await expect(page.locator('[data-exercise-name]').first()).toBeVisible({ timeout: 30_000 });

    // The stopwatch's Save to set: a hold longer than the athlete's best is a New PR on the panel, at once (the lead-in switched off for a short hold).
    await page.locator('[data-workout-stopwatch]').click();
    await expect(page.locator('[data-workout-stopwatch-target]')).toContainText('Plank · set 1');
    await page.locator('[data-workout-stopwatch-leadin]').click();
    await expect(page.locator('[data-workout-stopwatch-leadin]')).toHaveAttribute('data-workout-stopwatch-leadin', 'off');
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await page.waitForTimeout(2_500);
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await page.locator('[data-workout-stopwatch-save]').click();
    const pill = page.locator('[data-workout-stopwatch-pr]');
    await expect(pill).toHaveAttribute('data-workout-stopwatch-pr', 'pr');
    await expect(pill).toContainText(/New PR · Plank · 0:0[2-4]/);
    await expect.poll(async () => (await (await api.get(`/api/workouts/${id}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[0].duration_seconds, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await page.locator('[data-workout-stopwatch]').click(); // close the panel

    await page.getByRole('button', { name: 'Finish' }).click();
    const prs = page.locator('[data-workout-prs]');
    await expect(prs).toBeVisible({ timeout: 30_000 });
    // Five records, three shown (Training redesign PR 1, Nov 11 2026): every exercise's strongest
    // kind first — bench says its weight once — and the bench's other two are behind "+2 more".
    await expect(prs).toHaveAttribute('data-workout-prs', '5');
    await expect(prs.locator('[data-workout-pr]')).toHaveCount(3);
    for (const key of ['bench_press:heaviest', 'pull_ups:reps', 'plank:duration']) await expect(prs.locator(`[data-workout-pr="${key}"]`)).toBeVisible();
    await expect(prs.locator('[data-workout-prs-more]')).toHaveAttribute('data-workout-prs-more', '2');
    await prs.locator('[data-workout-prs-more]').click();
    await expect(prs.locator('[data-workout-prs-more]')).toHaveCount(0);
    for (const key of ['bench_press:heaviest', 'bench_press:e1rm', 'bench_press:volume', 'pull_ups:reps', 'plank:duration']) await expect(prs.locator(`[data-workout-pr="${key}"]`)).toBeVisible();
    await expect(prs.locator('[data-workout-pr^="deadlift"]')).toHaveCount(0);
    await expect(prs.locator('[data-workout-pr="bench_press:heaviest"]')).toContainText('195 lbs');
    await expect(prs.locator('[data-workout-pr="plank:duration"]')).toContainText(/Longest hold/);
    await expect(prs.locator('[data-workout-pr="plank:duration"]')).toContainText(/0:0[2-4]/);

    await page.locator('[data-workout-effort] [data-effort="8"]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${id}`)).json()).session.effort, { timeout: 15_000 }).toBe(8);

    // Training lists every exercise's records — the Exercises view, by its own address.
    await page.goto('/athlete?tab=training&view=exercises');
    const list = page.locator('[data-training-exercises]');
    await expect(list.locator('[data-exercise-row="bench_press"] [data-exercise-headline="heaviest"]')).toHaveText('195 lbs', { timeout: 30_000 });
    await expect(list.locator('[data-exercise-row="deadlift"] [data-exercise-headline="heaviest"]')).toHaveText('315 lbs');
    await expect(list.locator('[data-exercise-row="pull_ups"] [data-exercise-headline="reps"]')).toHaveText('12 reps');
    // A hold leads with its longest time (Oct 23 2026).
    await expect(list.locator('[data-exercise-row="plank"] [data-exercise-headline="duration"]')).toHaveText(/0:0[2-4]/);
    // Today's workout is finished but not decided: the reopen prompt may cover the page — answer it if it is there.
    await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click({ timeout: 5_000 }).catch(() => undefined);
    // The exercise's page says which session set which record — the SAME rule as the finish summary's, replayed.
    await list.locator('[data-exercise-row="bench_press"]').click();
    const benchPage = page.locator('[data-exercise-detail="bench_press"]');
    await expect(benchPage.locator('[data-exercise-session]')).toHaveCount(2, { timeout: 20_000 });
    for (const kind of ['heaviest', 'e1rm', 'volume']) await expect(benchPage.locator('[data-exercise-session]').first().locator(`[data-exercise-session-record="${kind}"]`)).toBeVisible();
    await expect(benchPage.locator('[data-exercise-session]').nth(1).locator('[data-exercise-session-record]')).toHaveCount(0);

    // The recorder's picker: Strength training opens the Workout's start screen (E2); Start makes the row.
    await page.goto('/activities/record');
    await page.locator('[data-record-strength]').click({ timeout: 20_000 });
    await page.waitForURL('**/app/workout/start', { timeout: 30_000 });
    await slideConfirm(page.locator('[data-workout-start]'));
    await page.waitForURL(/\/app\/workout\/[0-9a-f-]{36}/, { timeout: 30_000 });
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(u.id);
  }
});
