import { test, expect } from './helpers/test';
import { apiAs, readErrorBody } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// Gym redesign Task E (migration 336, Dec 9 2026): "Set muscles" on a custom
// exercise is saved on the exercise, and the final preview's card carries the
// muscle map — two figures and the list "Hard sets per muscle", from the
// post's own numbers.

const done = '2026-12-01T10:00:00.000Z';
const set = (n: number, reps: number, weight: number, extra: Record<string, unknown> = {}) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: done, media: [], ...extra });

test('set muscles on a custom exercise; the preview card shows the muscle map and its list @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(240_000);
  const api = await apiAs('state.json');
  let sessionId = '';
  try {
    for (const s of ((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []) as Array<{ id: string }>) await api.delete(`/api/workouts/${s.id}`);
    const started = await api.post('/api/workouts', { data: { mode: 'live', title: `QA muscles ${Date.now()}` } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const session = (await started.json()).session;
    sessionId = session.id;
    // Bench: a warm up and two work sets. Squat: two. A custom "Sled Push": two — no catalog exercise is close, so no tags.
    expect((await api.put(`/api/workouts/${sessionId}/entries`, { data: { savedAt: savedAfter(session), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 10, 45, { setType: 'warmup', setTypeManual: true }), set(2, 5, 100), set(3, 5, 100)] },
      { name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, sets: [set(1, 5, 135), set(2, 5, 135)] },
      { name: 'Sled Push', exerciseKey: null, category: 'other', notes: null, sets: [set(1, 5, 90), set(2, 5, 90)] },
    ] } })).ok()).toBe(true);

    await page.goto(`/app/workout/${sessionId}`);
    const sled = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Sled Push' }) });
    await expect(sled).toBeVisible({ timeout: 20_000 });
    await sled.locator('[data-exercise-menu]').click();
    await page.locator('[data-menu-item="muscles"]').click();
    const picker = sled.locator('[data-muscle-picker]');
    await expect(picker).toHaveAttribute('data-muscle-picker', 'default');
    await expect(picker.locator('[data-muscle-state="main"], [data-muscle-state="assist"]')).toHaveCount(0);
    // Individual muscles (Dec 9 2026): 20 chips under six regions.
    await expect(picker.locator('[data-muscle-chip]')).toHaveCount(20);
    await expect(picker.locator('[data-muscle-region]')).toHaveCount(6);
    await expect(picker.locator('[data-muscle-region="Shoulders"] [data-muscle-chip]')).toHaveText(['Front delts', 'Side delts', 'Rear delts']);
    // Quads: main. Glutes: main, then assist.
    await picker.locator('[data-muscle-chip="quads"]').click();
    await picker.locator('[data-muscle-chip="glutes"]').click();
    await picker.locator('[data-muscle-chip="glutes"]').click();
    await expect(picker.locator('[data-muscle-chip="quads"]')).toHaveAttribute('data-muscle-state', 'main');
    await expect(picker.locator('[data-muscle-chip="glutes"]')).toHaveAttribute('data-muscle-state', 'assist');
    await expect(picker).toHaveAttribute('data-muscle-picker', 'own');
    // Every chip is a 44 px target inside the card at phone width.
    const box = await picker.locator('[data-muscle-chip="lower_back"]').boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/e-picker-${test.info().project.name}.png` });
    await picker.locator('[data-muscle-done]').click();
    await expect(picker).toHaveCount(0);

    // Saved on the exercise.
    await expect.poll(async () => {
      const s = (await (await api.get(`/api/workouts/${sessionId}`)).json()).session;
      const e = s.exercises.find((x: { name: string }) => x.name === 'Sled Push');
      return JSON.stringify([e?.primary_muscles ?? null, e?.secondary_muscles ?? null]);
    }, { timeout: 30_000 }).toBe(JSON.stringify([['quads'], ['glutes']]));

    // Finish, then the preview: quads 2 + 2 = 4, glutes 2 + 1 = 3, upper and lower chest 2 each (the warm up is not counted), then five muscles at 1.
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.locator('[data-finish-routine]')).toBeVisible({ timeout: 20_000 });
    await page.goto(`/app/workout/${sessionId}?step=preview`);
    const card = page.locator('[data-post-workout-card]').first();
    const map = card.locator('[data-post-muscles]');
    await expect(map).toBeVisible({ timeout: 20_000 });
    await expect(map).toHaveAttribute('data-post-muscles', '9');
    await expect(map.locator('[data-post-muscle]')).toHaveCount(4);
    await expect(map.locator('[data-post-muscle]').nth(0)).toContainText('Quads');
    await expect(map.locator('[data-post-muscle]').nth(0)).toContainText('4 sets');
    await expect(map.locator('[data-post-muscle]').nth(1)).toContainText('Glutes');
    await expect(map.locator('[data-post-muscle]').nth(1)).toContainText('3 sets');
    await expect(map.locator('[data-post-muscle]').nth(2)).toContainText('Upper chest');
    await expect(map.locator('[data-post-muscle]').nth(2)).toContainText('2 sets');
    await expect(map.locator('[data-post-muscle]').nth(3)).toContainText('Lower chest');
    // No name is cut at this width.
    for (const label of await map.locator('[data-post-muscle] span.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(map).toContainText('Hard sets per muscle');
    await expect(map).toContainText('Front');
    await expect(map).toContainText('Back');
    // The figures: quads at the top level, glutes one below the top or at it, an untrained muscle at 0.
    await expect(map.locator('rect[data-muscle="quads"]').first()).toHaveAttribute('data-level', '3');
    await expect(map.locator('rect[data-muscle="glutes"]').first()).toHaveAttribute('data-level', '3');
    await expect(map.locator('rect[data-muscle="upper_chest"]').first()).toHaveAttribute('data-level', '2');
    await expect(map.locator('rect[data-muscle="adductors"]').first()).toHaveAttribute('data-level', '1');
    await expect(map.locator('rect[data-muscle="rear_delts"]').first()).toHaveAttribute('data-level', '0');
    await expect(map.locator('rect[data-muscle="calves"]').first()).toHaveAttribute('data-level', '0');
    // Plate states (Dec 9 2026): a main muscle is filled, a muscle that only helped is an outline, the rest are untrained.
    await expect(map.locator('rect[data-muscle="quads"]').first()).toHaveAttribute('data-state', 'targeted');
    await expect(map.locator('rect[data-muscle="upper_chest"]').first()).toHaveAttribute('data-state', 'targeted');
    await expect(map.locator('rect[data-muscle="front_delts"]').first()).toHaveAttribute('data-state', 'assisted');
    await expect(map.locator('rect[data-muscle="adductors"]').first()).toHaveAttribute('data-state', 'assisted');
    await expect(map.locator('rect[data-muscle="calves"]').first()).toHaveAttribute('data-state', 'untrained');
    // The outline is drawn, not filled: a stroke in the level colour and no fill.
    const drawn = await map.locator('rect[data-muscle="front_delts"]').first().evaluate(el => { const s = getComputedStyle(el); return { fill: s.fill, stroke: s.stroke, width: s.strokeWidth }; });
    expect(drawn.fill).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    expect(drawn.stroke).not.toMatch(/none|rgba\(0, 0, 0, 0\)/);
    expect(drawn.width).toBe('1.5px');
    if (process.env.EA_SHOTS) {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.EA_SHOTS}/e-map-${test.info().project.name}.png`, fullPage: true });
    }
    // "+5 more" opens the whole list in place, and closes it again.
    const more = map.locator('[data-post-muscles-more]');
    await expect(more).toHaveText('+5 more');
    await more.click();
    await expect(map.locator('[data-post-muscle]')).toHaveCount(9);
    for (const label of await map.locator('[data-post-muscle] span.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/e-map-open-${test.info().project.name}.png`, fullPage: true });
    await more.click();
    await expect(map.locator('[data-post-muscle]')).toHaveCount(4);
    // Nothing pushes the card wider than the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    if (sessionId) await api.delete(`/api/workouts/${sessionId}`).catch(() => undefined);
    await api.dispose();
  }
});
