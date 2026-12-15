import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// Training → Muscles (the change note of Dec 9 2026, Part 3): a fifth view,
// the athlete's alone — hard sets per muscle over a week, a month or three
// months, the regions against the period before, and one region open at a
// time with its muscles, six weeks and top lifts. Its own account: every
// number on the screen is this test's.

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
  const log = async (ago: number, exercises: unknown[]) => {
    const made = await api.post('/api/workouts', { data: { mode: 'manual', title: `QA muscles ${ago}`, startedAt: daysAgo(ago), durationSeconds: 1800, exercises } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    // "Done" on it: an undecided finished workout raises the "Finish posting" prompt over the page.
    const id = (await made.json()).session.id as string;
    expect((await api.patch(`/api/workouts/${id}`, { data: { decided: true } })).ok()).toBe(true);
  };
  const bench = (count: number) => ({ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: sets(count, 100) });
  const squat = (count: number) => ({ name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, sets: sets(count, 135) });
  try {
    const page = await ctx.newPage();
    // Signed out, the route answers nothing.
    expect((await anon.get('/api/workouts/muscles')).status()).toBe(401);

    // ── Nothing logged yet: the figures with every plate untrained, and one line. ──
    // (Training tab redesign, Task A, Dec 14 2026: Muscles is a part of the Progress tab, the athlete's alone.)
    await page.goto('/athlete?tab=training&view=progress&show=muscles');
    const views = page.getByRole('tablist', { name: 'Training views' });
    await expect(views.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar', 'Routines'], { timeout: 30_000 });
    await expect(views.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-training-progress-part="muscles"]')).toHaveAttribute('aria-pressed', 'true');
    const screen = page.locator('[data-training-muscles="ready"]');
    await expect(screen).toBeVisible({ timeout: 20_000 });
    await expect(screen.locator('[data-muscles-empty]')).toHaveText('No workouts in this period');
    await expect(screen.locator('rect[data-muscle]:not([data-state="untrained"])')).toHaveCount(0);
    // Private to the athlete, said beside its key; the view is not a page, so no back arrow; Start stays where it is.
    // ("Log Past Workout" is on the Calendar tab since the Task A shell, not above every view.)
    await expect(page.locator('[data-training-only-you]')).toHaveText('Only you');
    await expect(page.locator('[data-training-start]')).toBeVisible();
    // All six regions are listed, even at 0.
    await expect(screen.locator('[data-muscles-region]')).toHaveCount(6);

    // ── Three workouts: 2 days ago (bench 3, squat 2), 10 days ago (bench 2), 40 days ago (bench 4). ──
    await log(2, [bench(3), squat(2)]);
    await log(10, [bench(2)]);
    await log(40, [bench(4)]);
    await page.reload();
    await expect(screen).toBeVisible({ timeout: 30_000 });
    // Month is the default: chest (3 + 2) × 2 = 10 against 8 the month before; hips and legs 2 + 2 + 1 = 5, from nothing.
    await expect(screen.locator('[data-muscles-period]')).toHaveAttribute('data-muscles-period', 'month');
    await expect(screen.locator('[data-muscles-region]')).toHaveCount(6);
    await expect(screen.locator('[data-muscles-region] [data-muscles-region-toggle] .truncate')).toHaveText(['Chest', 'Hips and legs', 'Shoulders', 'Arms', 'Core', 'Back']);
    const region = (name: string) => screen.locator(`[data-muscles-region="${name}"]`);
    await expect(region('Chest').locator('[data-muscles-region-sets]')).toHaveText('10');
    await expect(region('Chest').locator('[data-muscles-region-change]')).toHaveText('▲ 25%');
    await expect(region('Hips and legs').locator('[data-muscles-region-sets]')).toHaveText('5');
    await expect(region('Hips and legs').locator('[data-muscles-region-change]')).toHaveText('New');
    await expect(region('Shoulders').locator('[data-muscles-region-sets]')).toHaveText('2.5');
    // The overview: the top three with their numbers; the least worked as names only.
    await expect(screen.locator('[data-muscles-most-row]')).toHaveText(['Upper chest5', 'Lower chest5', 'Front delts2.5']);
    await expect(screen.locator('[data-muscles-least-row]')).toHaveText(['Side delts', 'Rear delts', 'Biceps', 'Forearms']);
    await expect(screen.locator('[data-muscles-least]')).not.toContainText(/\d/);
    // The figures at 68 px, with the three states.
    expect(Math.round((await screen.locator('svg.ea-gym-figure').first().boundingBox())!.width)).toBe(68);
    await expect(screen.locator('rect[data-muscle="upper_chest"]').first()).toHaveAttribute('data-state', 'targeted');
    await expect(screen.locator('rect[data-muscle="front_delts"]').first()).toHaveAttribute('data-state', 'assisted');
    await expect(screen.locator('rect[data-muscle="calves"]').first()).toHaveAttribute('data-state', 'untrained');
    await expect(screen.locator('[data-muscles-legend]')).toContainText('Targeted');
    await expect(screen.locator('[data-muscles-legend]')).toContainText('Assisted only');
    // Which way the colour runs is said in words, per theme.
    await expect(screen.locator('[data-muscles-legend]')).toContainText(DARK ? 'Brighter = more sets' : 'Darker = more sets');

    // ── The first region is open: its muscles with their split, six weeks, the top lifts. One region at a time. ──
    await expect(screen.locator('[data-muscles-detail]')).toHaveCount(1);
    const chest = screen.locator('[data-muscles-detail="Chest"]');
    await expect(chest.locator('[data-muscles-muscle="upper_chest"]')).toHaveText('Upper chest5 main5');
    await expect(chest.locator('[data-muscles-week]')).toHaveCount(6);
    await expect(chest.locator('[data-muscles-week="current"]')).toHaveCount(1);
    await expect(chest.locator('[data-muscles-lifts] li')).toHaveText(['Bench Press']);
    await region('Shoulders').locator('[data-muscles-region-toggle]').click();
    await expect(screen.locator('[data-muscles-detail]')).toHaveCount(1);
    const shoulders = screen.locator('[data-muscles-detail="Shoulders"]');
    await expect(shoulders.locator('[data-muscles-muscle="front_delts"]')).toHaveText('Front delts5 assist2.5');
    await expect(shoulders.locator('[data-muscles-muscle="side_delts"]')).toHaveText('Side deltsNot trained');
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/p3-muscles-${test.info().project.name}-${shot}-${DARK ? 'dark' : 'light'}.png`);
    await region('Shoulders').locator('[data-muscles-region-toggle]').click();
    await expect(screen.locator('[data-muscles-detail]')).toHaveCount(0);

    // ── Every number follows the period. ──
    await screen.locator('[data-muscles-period-set="week"]').click();
    await expect(region('Chest').locator('[data-muscles-region-sets]')).toHaveText('6');
    await expect(screen.locator('[data-muscles-most-row]').first()).toHaveText('Upper chest3');
    await screen.locator('[data-muscles-period-set="quarter"]').click();
    await expect(region('Chest').locator('[data-muscles-region-sets]')).toHaveText('18');
    await expect(region('Chest').locator('[data-muscles-region-change]')).toHaveText('New');
    // Nothing is cut and nothing pushes the page wider than the screen.
    for (const label of await screen.locator('.truncate').all()) expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Wide screens: the overview on the left, the regions on the right. A phone: one under the other.
    const left = (await screen.locator('[data-muscles-overview]').boundingBox())!;
    const right = (await screen.locator('[data-muscles-regions]').boundingBox())!;
    if (viewport.width >= 1024) expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    else expect(right.y).toBeGreaterThanOrEqual(left.y + left.height);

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
    await expect(region('Chest').locator('[data-muscles-region-sets]')).toHaveText('10');
    await expect(page.locator('[data-training-start]')).toBeVisible();

    // ── Anyone else: no Muscles key, and its address (old or new) is the plain Progress — on either route. ──
    const onHandle = await ctxVisitor.newPage();
    await onHandle.goto(`/u/@${handle}?tab=training&view=muscles`);
    await expect(onHandle.getByRole('tablist', { name: 'Training views' }).getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar'], { timeout: 30_000 });
    await expect(onHandle).toHaveURL(/\?tab=training&view=progress$/);
    await expect(onHandle.locator('[data-training-muscles], [data-training-progress-part="muscles"]')).toHaveCount(0);
    await onHandle.close();
    const other = await ctxVisitor.newPage();
    await other.goto(`/athlete/${owner.id}?tab=training&view=progress&show=muscles`);
    const otherViews = other.getByRole('tablist', { name: 'Training views' });
    await expect(otherViews.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar'], { timeout: 30_000 });
    await expect(otherViews.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');
    await expect(other).toHaveURL(/\?tab=training&view=progress$/);
    await expect(other.locator('[data-training-muscles], [data-training-progress-part="muscles"]')).toHaveCount(0);
    await expect(other.locator('[data-training-only-you]')).toHaveCount(0);
  } finally {
    await ctx.close();
    await ctxVisitor.close();
    await api.dispose();
    await anon.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training → Muscles: the athlete\'s alone; the period switch, the overview, the regions against the period before, one region open with its muscles, weeks and lifts';

test(NAME, async ({ browser }) => {
  test.setTimeout(180_000);
  await musclesView(browser, { width: 1280, height: 800 }, 'desktop');
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(180_000);
  await musclesView(browser, { width: 375, height: 812 }, 'mobile');
});
