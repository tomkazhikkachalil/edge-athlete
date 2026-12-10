import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// The change note of Dec 9 2026 (Part 2): the preview and the feed card are
// one card. With media it LEADS the card at 16 by 9 with a counter, and the
// map is compact beside its region bars; without media the map is the hero.
// A workout started from a routine that has an earlier session says how its
// volume moved ("▲ 75 lbs vs last Push day"), up or down, never when equal.
// Same-origin public images stand in for photos.

const photo = (path: string) => ({ url: path, type: 'image' });

/** EA_THEME=dark runs the same test on a dark account (for the pictures). */
const DARK = process.env.EA_THEME === 'dark';

async function workoutCard(browser: Browser, phone: boolean) {
  // Its own account: the routine's history is this test's alone.
  const user = await createQaUser({ displayName: 'Card Cam', firstName: 'Card', lastName: 'Cam', themePrefs: { mode: DARK ? 'on' : 'off' } });
  const storageState = await mintStorageState(user);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState, viewport: phone ? { width: 375, height: 812 } : { width: 1280, height: 800 }, extraHTTPHeaders: bypassHeaders() });
  const page = await ctx.newPage();
  const routineName = `Push day ${Date.now() % 100000}`;
  const sessions: string[] = [];
  let routineId = '';
  const doneAt = new Date().toISOString();
  const done = (n: number, weight: number, media: Array<{ url: string; type: string }> = []) => ({ setNumber: n, reps: 5, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: doneAt, media });
  const start = async (bench: number, media: Array<{ url: string; type: string }>[] = []) => {
    const started = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const s = (await started.json()).session;
    sessions.push(s.id);
    expect((await api.put(`/api/workouts/${s.id}/entries`, { data: { savedAt: savedAfter(s), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [done(1, bench, media[0]), done(2, bench, media[1]), done(3, bench)] },
    ] } })).ok()).toBe(true);
    return s.id as string;
  };
  const finish = async (id: string) => expect((await api.patch(`/api/workouts/${id}`, { data: { finish: {}, decided: true } })).ok()).toBe(true);
  const preview = async (id: string) => {
    await page.goto(`/app/workout/${id}`);
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.locator('[data-finish-routine]')).toBeVisible({ timeout: 20_000 });
    await page.goto(`/app/workout/${id}?step=preview`);
    const card = page.locator('[data-post-workout-card]').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    return card;
  };
  try {
    for (const s of ((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []) as Array<{ id: string }>) await api.delete(`/api/workouts/${s.id}`);
    const made = await api.post('/api/workout-routines', { data: { name: routineName, weightsMode: 'weights', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [1, 2, 3].map(() => ({ reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null })) },
    ] } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    routineId = (await made.json()).routine.id as string;

    // The first session of the routine (3 × 5 × 100 = 1,500): nothing to compare with — no progress line.
    await finish(await start(100));

    // ── The second, heavier and with two photos: media leads, the map is compact, the line is up. ──
    const second = await start(105, [[photo('/og-image.png')], [photo('/icon-512.png')]]);
    let card = await preview(second);
    const post = page.locator('[data-finish-preview-card] [data-testid="post-card"]');
    const frame = post.locator('[data-post-media-frame="workout"]');
    await expect(frame).toBeVisible({ timeout: 20_000 });
    const box = (await frame.boundingBox())!;
    expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.03);
    expect(await frame.evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('12px');
    // The media sits above the workout's headline, inside the card's padding.
    expect(box.y + box.height).toBeLessThanOrEqual((await card.boundingBox())!.y);
    const counter = frame.locator('[data-post-media-counter]');
    await expect(counter).toHaveText('1 / 2');
    await frame.getByRole('button', { name: 'Next image' }).click();
    await expect(counter).toHaveText('2 / 2');
    await expect(card).toHaveAttribute('data-post-workout-media', 'yes');
    const map = card.locator('[data-post-muscles]');
    await expect(map).toHaveAttribute('data-post-muscles-layout', 'compact');
    // Compact figures on a phone (58 px); on a wide screen the hero size (94 px) with the bars to the right either way.
    expect(Math.round((await map.locator('svg.ea-gym-figure').first().boundingBox())!.width)).toBe(phone ? 58 : 94);
    const figures = (await map.locator('[data-muscle-figures]').boundingBox())!;
    const bars = (await map.locator('[data-post-regions]').boundingBox())!;
    expect(bars.x).toBeGreaterThanOrEqual(figures.x + figures.width);
    await expect(map.locator('[data-post-region]')).toHaveText(['Chest', 'Shoulders', 'Triceps']);
    for (const label of await map.locator('[data-post-region] span.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    // 3 × 5 × 105 = 1,575 against 1,500.
    const progress = card.locator('[data-post-workout-progress]');
    await expect(progress).toHaveAttribute('data-post-workout-progress', 'up', { timeout: 20_000 });
    await expect(progress).toHaveText(`▲ 75 lbs vs last ${routineName}`);
    await expect(card.locator('[data-post-workout-title]')).toBeVisible();
    await expect(card.locator('[data-post-readout="volume"]')).toHaveText('1,575lbs');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) {
      await post.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.EA_SHOTS}/p2-media-${test.info().project.name}-${DARK ? 'dark' : 'light'}.png`, fullPage: true });
    }
    // (The Finish tap above completed the second session: it is now the routine's last.)

    // ── The third, lighter and without media: the map is the hero, the line is down and muted. ──
    const third = await start(95);
    card = await preview(third);
    await expect(card).toHaveAttribute('data-post-workout-media', 'no');
    await expect(post.locator('[data-post-media-frame]')).toHaveCount(0);
    await expect(card.locator('[data-post-muscles]')).toHaveAttribute('data-post-muscles-layout', 'hero');
    expect(Math.round((await card.locator('svg.ea-gym-figure').first().boundingBox())!.width)).toBe(94);
    const hero = (await card.locator('[data-muscle-figures]').boundingBox())!;
    const heroBars = (await card.locator('[data-post-regions]').boundingBox())!;
    // Phone: the bars under the figures, in two columns. Wide: to their right.
    if (phone) expect(heroBars.y).toBeGreaterThanOrEqual(hero.y + hero.height);
    else expect(heroBars.x).toBeGreaterThanOrEqual(hero.x + hero.width);
    const down = card.locator('[data-post-workout-progress]');
    await expect(down).toHaveAttribute('data-post-workout-progress', 'down', { timeout: 20_000 });
    await expect(down).toHaveText(`▼ 150 lbs vs last ${routineName}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) {
      await post.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.EA_SHOTS}/p2-hero-${test.info().project.name}-${DARK ? 'dark' : 'light'}.png`, fullPage: true });
    }
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(user.id);
  }
}

const NAME = 'the workout card: media leads at 16 by 9 with a counter and a compact map; without media the map is the hero; the progress line against the routine\'s last session';

test(NAME, async ({ browser }) => {
  test.setTimeout(180_000);
  await workoutCard(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(180_000);
  await workoutCard(browser, true);
});
