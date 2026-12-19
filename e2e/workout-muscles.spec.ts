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
    // The change note (Dec 9 2026): no media, so the map is the hero — 94 px figures, the region bars under them.
    await expect(card).toHaveAttribute('data-post-workout-media', 'no');
    await expect(map).toHaveAttribute('data-post-muscles-layout', 'hero');
    expect(Math.round((await map.locator('svg.ea-gym-figure').first().boundingBox())!.width)).toBe(94);
    // Region bars: hips and legs 8 (quads 4, glutes 3, adductors 1), chest 4, then shoulders and arms at 1 — arms has one muscle, so it is named.
    await expect(map.locator('[data-post-region]')).toHaveText(['Hips and legs', 'Chest', 'Shoulders', 'Triceps']);
    await expect(map.locator('[data-post-region="Hips and legs"] .ea-gym-muscle')).toHaveAttribute('data-level', '3');
    await expect(map.locator('[data-post-region="Chest"] .ea-gym-muscle')).toHaveAttribute('data-level', '2');
    await expect(map.locator('[data-post-region="Arms"] .ea-gym-muscle')).toHaveAttribute('data-level', '1');
    // A bar carries no number, and no name is cut at this width.
    await expect(map.locator('[data-post-regions]')).not.toContainText(/\d/);
    for (const label of await map.locator('[data-post-region] span.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    // The headline block: no personal best in this workout, so the gold label is the top set; then the name.
    await expect(card.locator('[data-post-workout-label]')).toHaveAttribute('data-post-workout-label', 'top');
    await expect(card.locator('[data-post-workout-label]')).toContainText('Top set · Squat 135 lbs × 5');
    await expect(card.locator('[data-post-workout-progress]')).toHaveCount(0);
    // The strip: one row, units beside the numbers, nothing wrapped.
    const strip = card.locator('[data-post-workout-tiles]');
    await expect(strip.locator('[data-post-readout="volume"]')).toHaveText('3,250lbs');
    await expect(strip.locator('[data-post-readout="sets"]')).toHaveText('6sets');
    const tops = await strip.locator('[data-post-readout]').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().bottom)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    // One surface: nothing inside the card draws a frame of its own.
    expect(await card.evaluate(el => [el, ...el.querySelectorAll('.ea-gym-panel, .ea-gym-well')].filter(n => n !== el).length)).toBe(0);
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
    // Dec 18 2026: three keys with arrows under the strip — Map (open by default), All muscles, Sets — each
    // opening and closing its own section; the figure and another section can be open together.
    const keys = card.locator('[data-post-workout-keys] button');
    await expect(keys).toHaveText(['Map', 'All muscles', 'Sets']);
    const keyBoxes = await keys.evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height) }; }));
    expect(new Set(keyBoxes.map(b => b.top)).size, 'the three keys sit on one line at phone width').toBe(1);
    for (const b of keyBoxes) expect(b.height).toBeGreaterThanOrEqual(44);
    const mapKey = card.locator('[data-post-muscles-map]');
    await expect(mapKey).toHaveAttribute('aria-expanded', 'true');
    await mapKey.click();
    await expect(mapKey).toHaveAttribute('data-post-muscles-map', 'closed');
    await expect(card.locator('[data-post-muscles]')).toHaveCount(0);
    await mapKey.click();
    await expect(card.locator('[data-post-muscles]')).toBeVisible();
    // "All muscles" opens every muscle with its exact sets in place, above the strip; then closes again.
    const all = card.locator('[data-post-muscles-all]');
    await expect(all).toHaveText('All muscles');
    await expect(all).toHaveAttribute('aria-expanded', 'false');
    await expect(card.locator('[data-post-muscle]')).toHaveCount(0);
    await all.click();
    await expect(all).toHaveAttribute('aria-expanded', 'true');
    // The figure stays while the list is open: the keys are independent.
    await expect(card.locator('[data-post-muscles]')).toBeVisible();
    await expect(card.locator('[data-post-muscle]')).toHaveCount(9);
    await expect(card.locator('[data-post-muscle]').nth(0)).toHaveText('Quads4');
    await expect(card.locator('[data-post-muscle]').nth(1)).toHaveText('Glutes3');
    await expect(card.locator('[data-post-muscle="upper_chest"]')).toHaveText('Upper chest2');
    await expect(card.locator('[data-post-muscle-list]')).toContainText('Hard sets per muscle');
    for (const label of await card.locator('[data-post-muscle] span.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await card.locator('[data-post-muscle-list]').boundingBox())!.y).toBeLessThan((await strip.boundingBox())!.y);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/e-map-open-${test.info().project.name}.png`, fullPage: true });
    await all.click();
    await expect(card.locator('[data-post-muscle]')).toHaveCount(0);
    // "Sets" is the list it was, opening in place.
    await card.locator('[data-post-sets-toggle]').click();
    await expect(card.locator('[data-post-set-line]').first()).toBeVisible({ timeout: 15_000 });
    // Nothing pushes the card wider than the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    if (sessionId) await api.delete(`/api/workouts/${sessionId}`).catch(() => undefined);
    await api.dispose();
  }
});
