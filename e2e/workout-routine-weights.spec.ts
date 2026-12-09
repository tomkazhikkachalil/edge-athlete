import { test, expect } from './helpers/test';
import { apiAs, readErrorBody } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// Gym redesign Task B, part 1 (migration 335, Dec 9 2026): a routine saved at
// the finish keeps each set's reps and weight ("With weights" is the default;
// the weight used to be dropped), a workout started from it opens with its
// wells prefilled and remembers the routine, and "Update routine" at the
// finish writes this workout's sets back to that same routine.

const set = (n: number, reps: number | null, weight: number | null, durationSeconds: number | null = null) => ({ setNumber: n, reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds, distance: null, distanceUnit: null, completedAt: null, media: [] });

test('a routine keeps its weights; a workout started from it is prefilled, remembers it, and can update it @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(240_000);
  const api = await apiAs('state.json');
  const name = `QA weights ${Date.now()}`;
  const sessions: string[] = [];
  let routineId = '';
  const routineByName = async () => ((await (await api.get('/api/workout-routines')).json()).routines as Array<{ id: string; name: string; weightsMode: string; exercises: Array<{ name: string; targetSets: number; sets?: Array<{ reps: number | null; weight: number | null; durationSeconds: number | null }> }> }>).find(r => r.name === name);
  try {
    for (const s of ((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []) as Array<{ id: string }>) await api.delete(`/api/workouts/${s.id}`);

    // A live workout with weights and a hold.
    const started = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const first = (await started.json()).session;
    sessions.push(first.id);
    expect(first.routine_id ?? null).toBeNull();
    const seeded = await api.put(`/api/workouts/${first.id}/entries`, { data: { savedAt: savedAfter(first), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, 100), set(2, 5, 105)] },
      { name: 'Plank', exerciseKey: 'plank', category: 'mobility', notes: null, sets: [set(1, null, null, 45)] },
    ] } });
    expect(seeded.ok(), await readErrorBody(seeded)).toBe(true);

    // The finish step: "With weights" is chosen; there is no "Update routine" (this workout came from no routine).
    await page.goto(`/app/workout/${first.id}`);
    await expect(page.locator('[data-exercise-card]').first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Finish' }).click();
    const panel = page.locator('[data-finish-routine]');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(panel.locator('[data-finish-routine-mode="weights"]')).toHaveAttribute('aria-checked', 'true');
    await expect(panel.locator('[data-finish-routine-mode="empty"]')).toHaveAttribute('aria-checked', 'false');
    await expect(panel.locator('[data-finish-routine-update]')).toHaveCount(0);
    await panel.getByLabel('Routine name').fill(name);
    if (process.env.EA_SHOTS) { await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.EA_SHOTS}/b1-finish-routine-${test.info().project.name}.png` }); }
    await panel.locator('[data-finish-routine-save]').click();
    await expect(panel).toHaveAttribute('data-finish-routine', 'new', { timeout: 20_000 });

    const saved = await routineByName();
    expect(saved).toBeTruthy();
    routineId = saved!.id;
    expect(saved!.weightsMode).toBe('weights');
    expect(saved!.exercises[0].sets).toMatchObject([{ reps: 5, weight: 100 }, { reps: 5, weight: 105 }]);
    expect(saved!.exercises[1].sets).toMatchObject([{ reps: null, weight: null, durationSeconds: 45 }]);
    await api.delete(`/api/workouts/${first.id}`);
    sessions.pop();

    // "Start with" is checked before anything is made.
    const bad = await api.post('/api/workouts', { data: { mode: 'live', routineId, startWith: 'heavy' } });
    expect(bad.status()).toBe(400);

    // Started from the routine: the link, and the wells prefilled, nothing ticked.
    const again = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
    expect(again.ok(), await readErrorBody(again)).toBe(true);
    const second = (await again.json()).session;
    sessions.push(second.id);
    expect(second.routine_id).toBe(routineId);
    expect(second.exercises[0].sets.map((s: { reps: number; weight: number; completed_at: string | null }) => [s.reps, Number(s.weight), s.completed_at])).toEqual([[5, 100, null], [5, 105, null]]);
    expect(second.exercises[1].sets[0].duration_seconds).toBe(45);

    await page.goto(`/app/workout/${second.id}`);
    // (Bench Press is the first card: its two sets are the page's first reps and weight wells.)
    await expect(page.getByLabel('reps', { exact: true }).first()).toHaveValue('5', { timeout: 20_000 });
    await expect(page.getByLabel('wt', { exact: true }).first()).toHaveValue('100');
    await expect(page.getByLabel('wt', { exact: true }).nth(1)).toHaveValue('105');
    await expect(page.getByLabel('sec', { exact: true }).first()).toHaveValue('45');
    await expect(page.getByRole('button', { name: 'Mark set complete' })).toHaveCount(3);

    // A heavier first set, then the finish: "Update routine" writes it back to the SAME routine.
    await page.getByLabel('wt', { exact: true }).first().fill('110');
    await expect.poll(async () => Number((await (await api.get(`/api/workouts/${second.id}`)).json()).session.exercises[0].sets[0].weight), { timeout: 20_000 }).toBe(110);
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(panel.locator('[data-finish-routine-update]')).toBeVisible({ timeout: 20_000 });
    await panel.locator('[data-finish-routine-update]').click();
    await expect(panel).toHaveAttribute('data-finish-routine', 'update', { timeout: 20_000 });
    const updated = await routineByName();
    expect(updated!.id).toBe(routineId);
    expect(updated!.exercises[0].sets).toMatchObject([{ reps: 5, weight: 110 }, { reps: 5, weight: 105 }]);
    await api.delete(`/api/workouts/${second.id}`);
    sessions.pop();

    // "Start with: Empty" keeps the reps and leaves the weight wells blank — and the routine is not changed by it.
    const emptyStart = await api.post('/api/workouts', { data: { mode: 'live', routineId, startWith: 'empty' } });
    expect(emptyStart.ok(), await readErrorBody(emptyStart)).toBe(true);
    const third = (await emptyStart.json()).session;
    sessions.push(third.id);
    expect(third.exercises[0].sets.map((s: { reps: number; weight: number | null }) => [s.reps, s.weight])).toEqual([[5, null], [5, null]]);
    expect((await routineByName())!.exercises[0].sets).toMatchObject([{ weight: 110 }, { weight: 105 }]);
  } finally {
    for (const id of sessions) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
    if (routineId) await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
    else { const r = await routineByName().catch(() => undefined); if (r) await api.delete(`/api/workout-routines/${r.id}`).catch(() => undefined); }
    await api.dispose();
  }
});
