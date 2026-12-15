import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// Training → Progress → Muscles (the change note of Dec 9 2026, Part 3; redrawn in the Training tab
// redesign, Task C, Dec 15 2026): the athlete's alone — hard sets per muscle over 1M / 3M / 1Y / All,
// the figures whose parts select an area, the area's detail (its hard sets, the change against the
// period before, each muscle, six weeks, the lifts that train it), the least trained muscles, and the
// Overview's "Training focus" donut. Its own account: every number on the screen is this test's.

const set = (n: number, weight: number) => ({ setNumber: n, reps: 5, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });
const sets = (count: number, weight: number) => Array.from({ length: count }, (_, i) => set(i + 1, weight));
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
/** EA_THEME=dark runs the same test on a dark account (for the pictures, and the legend's other sentence). */
const DARK = process.env.EA_THEME === 'dark';

async function musclesView(browser: Browser, viewport: { width: number; height: number }, shot: string) {
  const owner = await createQaUser({ displayName: 'Muscle Mia', firstName: 'Muscle', lastName: 'Mia', themePrefs: { mode: DARK ? 'on' : 'off' } });
  const visitor = await createQaUser({ displayName: 'Visitor Vic', firstName: 'Visitor', lastName: 'Vic' });
  const ownerState = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const anon = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, viewport.width < 1024);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxVisitor = await browser.newContext({ ...own, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  for (const c of [ctx, ctxVisitor]) c.setDefaultTimeout(30_000);
  const picture = async (name: string) => {
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/muscles-${name}-${test.info().project.name}-${shot}-${DARK ? 'dark' : 'light'}.png`);
  };
  const log = async (ago: number, exercises: unknown[]) => {
    const made = await api.post('/api/workouts', { data: { mode: 'manual', title: `QA muscles ${ago}`, startedAt: daysAgo(ago), durationSeconds: 1800, exercises } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    // "Done" on it: an undecided finished workout raises the "Finish posting" prompt over the page.
    const id = (await made.json()).session.id as string;
    expect((await api.patch(`/api/workouts/${id}`, { data: { decided: true } })).ok()).toBe(true);
  };
  const bench = (count: number) => ({ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: sets(count, 100) });
  const squat = (count: number) => ({ name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, sets: sets(count, 135) });
  const page = await ctx.newPage();
  try {
    // Signed out, the route answers nothing.
    expect((await anon.get('/api/workouts/muscles')).status()).toBe(401);

    // ── Nothing logged yet: the figures with every plate untrained, and one line. No donut on the Overview. ──
    await page.goto('/athlete?tab=training&view=progress&show=muscles');
    const views = page.getByRole('tablist', { name: 'Training views' });
    await expect(views.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar', 'Routines'], { timeout: 30_000 });
    await expect(views.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-training-progress-part="muscles"]')).toHaveAttribute('aria-pressed', 'true');
    const screen = page.locator('[data-training-muscles="ready"]');
    await expect(screen).toBeVisible({ timeout: 20_000 });
    await expect(screen.locator('[data-muscles-empty]')).toHaveText('No workouts in this period');
    await expect(screen.locator('rect[data-muscle]:not([data-state="untrained"])')).toHaveCount(0);
    await expect(screen.locator('[data-muscles-region], [data-muscles-detail], [data-muscles-least]')).toHaveCount(0);
    // Private to the athlete, said while it is open; Start stays where it is.
    await expect(page.locator('[data-training-only-you]')).toHaveText('Only you');
    await expect(page.locator('[data-training-start]')).toBeVisible();

    // ── Three workouts: 2 days ago (bench 3, squat 2), 10 days ago (bench 2), 40 days ago (bench 4). ──
    await log(2, [bench(3), squat(2)]);
    await log(10, [bench(2)]);
    await log(40, [bench(4)]);
    await page.reload();
    await expect(screen).toBeVisible({ timeout: 30_000 });
    // 3M is the default and is not in the address: chest (3 + 2 + 4) × 2 = 18, from nothing in the 90 days before.
    await expect(screen.locator('[data-progress-range="3m"]')).toBeVisible();
    const region = (id: string) => screen.locator(`[data-muscles-region="${id}"]`);
    // The six areas, in the body's order; "Hips and legs" is "Legs" here.
    await expect(screen.locator('[data-muscles-region] .truncate')).toHaveText(['Chest', 'Shoulders', 'Arms', 'Core', 'Back', 'Legs']);
    await expect(region('chest').locator('[data-muscles-region-sets]')).toHaveText('18');
    await expect(region('legs').locator('[data-muscles-region-sets]')).toHaveText('5');
    await expect(region('shoulders').locator('[data-muscles-region-sets]')).toHaveText('4.5');
    for (const key of await screen.locator('[data-muscles-region]').all()) expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // The figures, with the three states.
    expect(Math.round((await screen.locator('svg.ea-gym-figure').first().boundingBox())!.width)).toBe(viewport.width >= 640 ? 120 : 104);
    await expect(screen.locator('rect[data-muscle="upper_chest"]').first()).toHaveAttribute('data-state', 'targeted');
    await expect(screen.locator('rect[data-muscle="front_delts"]').first()).toHaveAttribute('data-state', 'assisted');
    await expect(screen.locator('rect[data-muscle="calves"]').first()).toHaveAttribute('data-state', 'untrained');
    await expect(screen.locator('[data-muscles-legend]')).toContainText('Targeted');
    await expect(screen.locator('[data-muscles-legend]')).toContainText('Assisted only');
    // Which way the colour runs is said in words, per theme.
    await expect(screen.locator('[data-muscles-legend]')).toContainText(DARK ? 'Brighter = more sets' : 'Darker = more sets');

    // ── With no area named, the most trained one is shown: its hard sets, the change, its muscles, six weeks, its lifts. ──
    await expect(region('chest')).toHaveAttribute('aria-pressed', 'true');
    await expect(screen.locator('[data-muscles-detail]')).toHaveCount(1);
    const chest = screen.locator('[data-muscles-detail="chest"]');
    await expect(chest.locator('[data-muscles-detail-sets]')).toHaveText('18hard sets');
    await expect(chest.locator('[data-muscles-region-change]')).toHaveText('New');
    await expect(chest.locator('[data-muscles-muscle="upper_chest"]')).toHaveText('Upper chest9 main9');
    await expect(chest.locator('[data-muscles-week]')).toHaveCount(6);
    await expect(chest.locator('[data-muscles-week="current"]')).toHaveCount(1);
    // The selected area's parts wear the gold outline; no other part does.
    await expect(screen.locator('rect[data-muscle="upper_chest"][data-selected]').first()).toBeVisible();
    await expect(screen.locator('rect[data-muscle="quads"][data-selected]')).toHaveCount(0);
    // "Lifts that train it": the athlete's best on each; a row opens the lift on Progress, and Back returns here.
    const benchRow = chest.locator('[data-muscles-lift="bench_press"]');
    await expect(benchRow).toContainText('Bench Press');
    await expect(benchRow).toContainText('100 lbs', { timeout: 20_000 });
    await benchRow.click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&lift=bench_press$/);
    await expect(page.locator('[data-lift-card="bench_press"]')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(screen).toBeVisible({ timeout: 30_000 });

    // ── An area key selects its area, and the address names it. ──
    await region('shoulders').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&show=muscles&area=shoulders$/);
    await expect(screen.locator('[data-muscles-detail]')).toHaveCount(1);
    const shoulders = screen.locator('[data-muscles-detail="shoulders"]');
    await expect(shoulders.locator('[data-muscles-muscle="front_delts"]')).toHaveText('Front delts9 assist4.5');
    await expect(shoulders.locator('[data-muscles-muscle="side_delts"]')).toHaveText('Side deltsNot trained');
    await picture('shoulders');
    // A part of the body selects its area too.
    await screen.locator('rect[data-muscle="quads"]').first().click();
    await expect(page).toHaveURL(/&show=muscles&area=legs$/);
    await expect(screen.locator('[data-muscles-detail="legs"] [data-muscles-detail-sets]')).toHaveText('5hard sets');
    await expect(screen.locator('rect[data-muscle="quads"][data-selected]').first()).toBeVisible();
    // A refresh keeps the area.
    await page.reload();
    await expect(screen.locator('[data-muscles-detail="legs"]')).toBeVisible({ timeout: 30_000 });

    // ── Least trained: the four muscles with the fewest hard sets, each with its number. ──
    await expect(screen.locator('[data-muscles-least-row]')).toHaveText(['Side delts0', 'Rear delts0', 'Biceps0', 'Forearms0']);

    // ── Every number follows the range, and the range is in the address. ──
    await region('chest').click();
    await screen.locator('[data-progress-range-key="1m"]').click();
    await expect(page).toHaveURL(/&show=muscles&range=1m&area=chest$/);
    // The last 30 days: chest (3 + 2) × 2 = 10 against 8 in the 30 days before.
    await expect(region('chest').locator('[data-muscles-region-sets]')).toHaveText('10');
    await expect(chest.locator('[data-muscles-region-change]')).toHaveText('Up 25%');
    await region('legs').click();
    await expect(screen.locator('[data-muscles-detail="legs"] [data-muscles-region-change]')).toHaveText('New');
    // "All" has no period before it: no change is said.
    await screen.locator('[data-progress-range-key="all"]').click();
    await expect(region('chest').locator('[data-muscles-region-sets]')).toHaveText('18');
    await expect(screen.locator('[data-muscles-region-change]')).toHaveCount(0);
    await screen.locator('[data-progress-range-key="3m"]').click();
    // Nothing is cut and nothing pushes the page wider than the screen.
    for (const label of await screen.locator('.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Wide screens: the body on the left, the area on the right. A phone: one under the other.
    const left = (await screen.locator('[data-muscles-overview]').boundingBox())!;
    const right = (await screen.locator('[data-muscles-detail]').boundingBox())!;
    if (viewport.width >= 1024) expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    else expect(right.y).toBeGreaterThanOrEqual(left.y + left.height);

    // ── "Build a routine for these" opens a new routine on the Routines tab, one exercise a muscle already in it. ──
    await screen.locator('[data-muscles-build]').click();
    await expect(page).toHaveURL(/\?tab=training&view=routines&routine=new$/);
    const builder = page.locator('[data-routine-builder="new"]');
    await expect(page.locator('[data-routine-builder-title]')).toHaveText('New routine');
    // Side delts, rear delts, biceps, forearms: the most specific catalog exercise for each, none twice.
    const seeded = await builder.locator('[data-routine-exercise]').evaluateAll(els => els.map(el => el.getAttribute('data-routine-exercise')));
    expect(seeded.slice(0, 1)).toEqual(['lateral_raise']);
    expect(seeded).toContain('bicep_curl');
    expect(new Set(seeded).size).toBe(seeded.length);
    // Nothing here was typed by the athlete, so Back returns to the list without a question, and a
    // routine started from the list afterwards is empty.
    await builder.locator('[data-routine-builder-back]').click();
    await expect(page).toHaveURL(/\?tab=training&view=routines$/);
    await expect(builder).toHaveCount(0);
    await page.locator('[data-routine-new]').click();
    await expect(builder.locator('[data-routine-empty]')).toBeVisible();
    await page.goBack();
    await expect(builder).toHaveCount(0);

    // ── The Overview's "Training focus": each area's share of the last 30 days' hard sets; the six add up to 100. ──
    await views.getByRole('tab', { name: 'Overview' }).click();
    const focus = page.locator('[data-training-focus]');
    // Chest 10, shoulders 2.5, arms 2.5, core 1, back 1, legs 5 of 22.
    await expect(focus.locator('[data-focus-area]')).toHaveText(['Chest45%', 'Shoulders11%', 'Arms11%', 'Core5%', 'Back5%', 'Legs23%'], { timeout: 30_000 });
    await expect(focus.locator('[data-focus-centre]')).toHaveText('45%Chest');
    for (const key of await focus.locator('[data-focus-area]').all()) expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await focus.locator('[data-focus-area="legs"]').click();
    await expect(focus.locator('[data-focus-centre]')).toHaveText('23%Legs');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // No area's name is cut.
    for (const label of await focus.locator('.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await picture('focus');
    // "Body map" opens the muscle map on the selected area; Back returns to the Overview.
    await focus.locator('[data-training-body-map]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&show=muscles&area=legs$/);
    await expect(screen.locator('[data-muscles-detail="legs"]')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(focus).toBeVisible({ timeout: 30_000 });

    // ── Route parity: the athlete's own /u/<handle> sends them to /athlete with the address kept, so a link to
    //    their handle with ?view=muscles lands on their Muscles, with "Only you" and Start. ──
    // A fresh QA account has no handle unless the database gave it one: give it its own.
    const { data: prof } = await adminClient().from('profiles').select('handle').eq('id', owner.id).single();
    let handle = (prof as { handle: string | null } | null)?.handle ?? null;
    if (!handle) {
      handle = `edgeqamia${Date.now().toString(36)}`;
      const { error: handleError } = await adminClient().from('profiles').update({ handle }).eq('id', owner.id);
      expect(handleError, handleError?.message).toBeNull();
    }
    // /u/<handle> is the public page: it only draws a public profile, whoever is looking.
    await adminClient().from('profiles').update({ visibility: 'public' }).eq('id', owner.id);
    await page.goto(`/u/@${handle}?tab=training&view=muscles`);
    // The old address travels through the redirect and is rewritten to its new home.
    await expect(page).toHaveURL(/\/athlete\?tab=training&view=progress&show=muscles$/, { timeout: 30_000 });
    await expect(views.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar', 'Routines'], { timeout: 30_000 });
    await expect(views.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');
    await expect(screen).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-training-only-you]')).toHaveText('Only you');
    await expect(region('chest').locator('[data-muscles-region-sets]')).toHaveText('18');
    await expect(page.locator('[data-training-start]')).toBeVisible();

    // ── Anyone else: no Muscles key, no donut, and its address (old or new) is the plain Progress — on either route. ──
    const onHandle = await ctxVisitor.newPage();
    await onHandle.goto(`/u/@${handle}?tab=training&view=muscles`);
    await expect(onHandle.getByRole('tablist', { name: 'Training views' }).getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar'], { timeout: 30_000 });
    await expect(onHandle).toHaveURL(/\?tab=training&view=progress$/);
    await expect(onHandle.locator('[data-training-muscles], [data-training-progress-part="muscles"]')).toHaveCount(0);
    await onHandle.close();
    const other = await ctxVisitor.newPage();
    await other.goto(`/athlete/${owner.id}?tab=training&view=progress&show=muscles&area=legs`);
    const otherViews = other.getByRole('tablist', { name: 'Training views' });
    await expect(otherViews.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar'], { timeout: 30_000 });
    await expect(otherViews.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');
    await expect(other).toHaveURL(/\?tab=training&view=progress$/);
    await expect(other.locator('[data-training-muscles], [data-training-progress-part="muscles"]')).toHaveCount(0);
    await expect(other.locator('[data-training-only-you]')).toHaveCount(0);
    await otherViews.getByRole('tab', { name: 'Overview' }).click();
    await expect(other.locator('[data-training-strongest]')).toBeVisible({ timeout: 30_000 });
    await expect(other.locator('[data-training-focus]')).toHaveCount(0);
  } finally {
    await ctx.close();
    await ctxVisitor.close();
    await api.dispose();
    await anon.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training → Muscles: the athlete\'s alone; the range, the figures and the area keys, one area with its muscles, weeks and lifts, the least trained, and the Overview\'s Training focus';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await musclesView(browser, { width: 1280, height: 800 }, 'desktop');
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await musclesView(browser, { width: 375, height: 812 }, 'mobile');
});
