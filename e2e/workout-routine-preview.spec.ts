import { test, expect } from './helpers/test';
import { apiAs, readErrorBody } from './helpers/qa-user';
import { savedAfter, slideDrag } from './helpers/workouts';

// Gym redesign Task B, parts 2–4 (Dec 9 2026): a routine tile on the start
// screen carries its count, its mode and when it was last done, and opens the
// routine preview — the volume of its last sessions, Start and Last per
// exercise, "Update routine" with Undo, and "Start with" above the slide.

const done = '2026-12-01T10:00:00.000Z';
const set = (n: number, reps: number | null, weight: number | null) => ({ setNumber: n, reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: done, media: [] });
const planned = (reps: number | null, weight: number | null) => ({ reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null });

test('a routine tile opens the preview: volume bars, Start and Last, Update routine with Undo, Start with @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(300_000);
  const api = await apiAs('state.json');
  const name = `QA preview ${Date.now()}`;
  const sessions: string[] = [];
  let routineId = '';
  type Routine = { id: string; name: string; weightsMode: string; lastDoneAt: string | null; sessionCount: number; exercises: Array<{ name: string; sets?: Array<{ weight: number | null }> }> };
  const readRoutine = async () => ((await (await api.get('/api/workout-routines')).json()).routines as Routine[]).find(r => r.id === routineId)!;
  /** A finished workout started from the routine, with the given sets. */
  const sessionFromRoutine = async (exercises: unknown[]) => {
    const started = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const s = (await started.json()).session;
    sessions.push(s.id);
    const put = await api.put(`/api/workouts/${s.id}/entries`, { data: { savedAt: savedAfter(s), exercises } });
    expect(put.ok(), await readErrorBody(put)).toBe(true);
    const fin = await api.patch(`/api/workouts/${s.id}`, { data: { finish: {}, decided: true } });
    expect(fin.ok(), await readErrorBody(fin)).toBe(true);
  };
  const bench = (weight: number) => ({ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, weight), set(2, 5, weight), set(3, 5, weight)] });
  const pulls = { name: 'Pull-Ups', exerciseKey: 'pull_ups', category: 'strength', notes: null, sets: [set(1, 8, null), set(2, 8, null)] };
  try {
    for (const s of ((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []) as Array<{ id: string }>) await api.delete(`/api/workouts/${s.id}`);

    const made = await api.post('/api/workout-routines', { data: { name, weightsMode: 'weights', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [planned(5, 100), planned(5, 100), planned(5, 100)] },
      { name: 'Pull-Ups', exerciseKey: 'pull_ups', category: 'strength', notes: null, targetSets: 2, sets: [planned(8, null), planned(8, null)] },
    ] } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    routineId = (await made.json()).routine.id;

    // Before any workout: the preview says so, and offers no update.
    await page.goto(`/app/workout/routine/${routineId}`);
    await expect(page.locator('[data-routine-preview="ready"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-routine-preview-sub]')).toHaveText('Weights · 0 sessions');
    await expect(page.locator('[data-routine-volume-empty]')).toBeVisible();
    await expect(page.locator('[data-routine-update]')).toHaveCount(0);
    await expect(page.locator('[data-routine-start-with="saved"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-routine-start]')).toBeInViewport({ ratio: 1 });

    // Two finished workouts from the routine: the saved weights, then heavier with a new exercise.
    await sessionFromRoutine([bench(100), pulls]);
    await sessionFromRoutine([bench(105), pulls, { name: 'Sled Push', exerciseKey: null, category: 'other', notes: null, sets: [set(1, 10, 90)] }]);
    const listed = await readRoutine();
    expect(listed.sessionCount).toBe(2);
    expect(listed.lastDoneAt).toBeTruthy();

    // The start screen's tile.
    await page.goto('/app/workout/start');
    const tile = page.locator(`[data-workout-start-routine="${routineId}"]`);
    await expect(tile).toBeVisible({ timeout: 20_000 });
    await expect(tile).toHaveAttribute('data-workout-start-routine-mode', 'weights');
    await expect(tile).toContainText('2 exercises');
    await expect(tile).toContainText('Weights');
    await expect(tile.locator('[data-workout-start-routine-last]')).toHaveText(/^Last \w{3} \d{1,2}$/);
    expect((await tile.boundingBox())!.height).toBeCloseTo(108, 0);
    await expect(page.locator('[data-workout-start-routine="empty"]')).toHaveAttribute('aria-checked', 'true');
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/b2-start-tiles-${test.info().project.name}.png` });
    await tile.click();
    await page.waitForURL(`**/app/workout/routine/${routineId}`, { timeout: 20_000 });

    // The preview: the latest session is selected; the change is against the one before.
    await expect(page.locator('[data-routine-preview-sub]')).toHaveText('Weights · 2 sessions', { timeout: 20_000 });
    await expect(page.locator('[data-routine-bar]')).toHaveCount(2);
    await expect(page.locator('[data-routine-volume-value]')).toHaveText('2,475');
    await expect(page.locator('[data-routine-volume-change]')).toHaveText('▲ 975 vs previous');
    await page.locator('[data-routine-bar]').first().click();
    await expect(page.locator('[data-routine-volume-value]')).toHaveText('1,500');
    await expect(page.locator('[data-routine-volume-change]')).toHaveText('First session');
    await page.locator('[data-routine-bar]').nth(1).click();

    // Start and Last; a row opens in place, one at a time; the new exercise is tagged.
    const benchRow = page.locator('[data-routine-row="bench_press"]');
    await expect(benchRow.locator('[data-routine-row-start]')).toHaveText('100');
    await expect(benchRow.locator('[data-routine-row-last]')).toHaveText('↑ 105');
    await expect(benchRow.locator('[data-routine-row-last]')).toHaveAttribute('data-routine-row-last', 'up');
    await benchRow.getByRole('button').click();
    await expect(benchRow.locator('[data-routine-row-details]')).toContainText('5 × 105');
    await expect(benchRow.locator('[data-routine-row-details]')).toContainText('Top lbs');
    const pullRow = page.locator('[data-routine-row="pull_ups"]');
    await pullRow.getByRole('button').click();
    await expect(pullRow.locator('[data-routine-row-details]')).toContainText('Top reps');
    await expect(benchRow.locator('[data-routine-row-details]')).toHaveCount(0);
    await expect(page.locator('[data-routine-row="sled_push"]')).toContainText('NEW');
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/b3-preview-${test.info().project.name}.png`, fullPage: true });

    // "Start with" changes what the wells will hold — never the routine.
    await page.locator('[data-routine-start-with="last"]').click();
    await expect(benchRow.locator('[data-routine-row-start]')).toHaveText('105');
    await page.locator('[data-routine-start-with="empty"]').click();
    await expect(benchRow.locator('[data-routine-row-start]')).toHaveText('—');
    expect((await readRoutine()).exercises[0].sets![0].weight).toBe(100);

    // Update routine: says what changes, writes it, and Undo puts the routine back.
    const update = page.locator('[data-routine-update]');
    await expect(update).toHaveAttribute('data-routine-update', 'offer');
    await expect(update).toContainText('1 weight up · 1 new exercise');
    await update.locator('[data-routine-update-go]').click();
    await expect(update).toHaveAttribute('data-routine-update', 'done', { timeout: 20_000 });
    await expect(update).toContainText('Routine updated');
    let after = await readRoutine();
    expect(after.exercises.map(e => e.name)).toEqual(['Bench Press', 'Pull-Ups', 'Sled Push']);
    expect(after.exercises[0].sets!.map(s => s.weight)).toEqual([105, 105, 105]);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/b4-updated-${test.info().project.name}.png`, fullPage: true });
    await update.locator('[data-routine-undo]').click();
    await expect(update).toHaveAttribute('data-routine-update', 'offer', { timeout: 20_000 });
    after = await readRoutine();
    expect(after.exercises.map(e => e.name)).toEqual(['Bench Press', 'Pull-Ups']);
    expect(after.exercises[0].sets!.map(s => s.weight)).toEqual([100, 100, 100]);

    // Start with Last: a tap on the key starts nothing; the slide does, on last time's weights, linked to the routine.
    await page.locator('[data-routine-start-with="last"]').click();
    await page.locator('[data-routine-start]').click();
    await page.waitForTimeout(800);
    expect(((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []).length).toBe(0);
    await slideDrag(page, page.locator('[data-routine-start]'));
    await page.waitForURL(/\/app\/workout\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    const liveId = page.url().split('/').pop()!;
    sessions.push(liveId);
    const live = (await (await api.get(`/api/workouts/${liveId}`)).json()).session;
    expect(live.routine_id).toBe(routineId);
    expect(live.title).toBe(name);
    expect(live.exercises.map((e: { name: string }) => e.name)).toEqual(['Bench Press', 'Pull-Ups']);
    expect(live.exercises[0].sets.map((s: { weight: number; completed_at: string | null }) => [Number(s.weight), s.completed_at])).toEqual([[105, null], [105, null], [105, null]]);
    await expect(page.getByLabel('wt', { exact: true }).first()).toHaveValue('105', { timeout: 20_000 });
    // Start replaced the preview in history: Back from the editor is the start screen, not the preview's slide again.
    await page.goBack();
    await expect(page).toHaveURL(/\/app\/workout\/start/, { timeout: 20_000 });

    // Another account's routine reads as missing, and the screen is not a dead end.
    await page.goto('/app/workout/routine/00000000-0000-4000-8000-000000000000');
    await expect(page.locator('[data-routine-preview="missing"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Back to Start' })).toBeVisible();
  } finally {
    for (const id of sessions) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
    if (routineId) await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
    await api.dispose();
  }
});

test('the routine preview at a wide screen: the exercises sit beside the volume, the slide stays in view', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1024, 'the two-column layout starts at 1024 px');
  test.setTimeout(120_000);
  const api = await apiAs('state.json');
  let routineId = '';
  try {
    const made = await api.post('/api/workout-routines', { data: { name: `QA preview wide ${Date.now()}`, weightsMode: 'empty', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [planned(5, 100), planned(5, 100), planned(5, 100)] },
      { name: 'Plank', exerciseKey: 'plank', category: 'mobility', notes: null, targetSets: 1 },
    ] } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    const routine = (await made.json()).routine;
    routineId = routine.id;
    // Saved "Empty": the weight sent with it was never stored.
    expect(routine.exercises[0].sets.map((s: { reps: number; weight: number | null }) => [s.reps, s.weight])).toEqual([[5, null], [5, null], [5, null]]);

    await page.goto(`/app/workout/routine/${routineId}`);
    await expect(page.locator('[data-routine-preview="ready"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-routine-preview-sub]')).toHaveText('Empty · 0 sessions');
    // A routine saved empty: Empty (the default), then Last. No "Saved".
    await expect(page.locator('[data-routine-start-with]')).toHaveCount(2);
    await expect(page.locator('[data-routine-start-with="empty"]')).toHaveAttribute('aria-pressed', 'true');
    const volume = (await page.locator('[data-routine-volume]').boundingBox())!;
    const rows = (await page.locator('[data-routine-rows]').boundingBox())!;
    expect(rows.x).toBeGreaterThan(volume.x + volume.width - 1);
    expect(Math.abs(rows.y - volume.y)).toBeLessThan(4);
    await expect(page.locator('[data-routine-start]')).toBeInViewport({ ratio: 1 });
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/b3-preview-wide.png` });
  } finally {
    if (routineId) await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
    await api.dispose();
  }
});
