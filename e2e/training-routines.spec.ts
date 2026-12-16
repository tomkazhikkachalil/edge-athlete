import { test, expect, request as pwRequest, type Browser, type Locator, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// Training tab redesign, Task E (Dec 15 2026): Training → Routines. Fifty routines read twenty at a time,
// the search, the four sort keys with favourites first, the preview in place ("no weight" for a routine saved
// without weights), the favourite switch (stored: migration 342), Start, and the builder: blank, from a past
// workout, from another routine, edit, delete, and unsaved input that is never dropped without a question.
// A visitor has no Routines tab and cannot read or change the athlete's routines. Its own accounts.

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const planned = (reps: number, weight: number | null = null) => ({ reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null });
const set = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });
const names = (list: Locator) => list.locator('[data-routine-row-name]').allTextContents();

async function routines(browser: Browser, phone: boolean) {
  const admin = adminClient();
  // EA_THEME=dark runs the same test on a dark account (for the pictures).
  const dark = process.env.EA_THEME === 'dark';
  const owner = await createQaUser({ displayName: 'Maya Routines', firstName: 'Maya', lastName: 'Routines', themePrefs: { mode: dark ? 'on' : 'off' } });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ownerState = await mintStorageState(owner);
  const visitorState = await mintStorageState(visitor);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const vApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  for (const c of [ctx, ctxV]) c.setDefaultTimeout(30_000);
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/routines-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}${dark ? '-dark' : ''}.png`);
  };
  const all = async () => ((await (await api.get('/api/workout-routines')).json()).routines ?? []) as Array<{ id: string; name: string; weightsMode: string; isFavourite: boolean; exercises: Array<{ name: string; exerciseKey: string | null; targetSets: number; sets?: Array<{ reps: number | null; weight: number | null }> }> }>;
  const named = async (name: string) => (await all()).find(r => r.name === name);

  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();

    // One finished workout: the "Past workout" source, and what makes Bench Press and Squat the most used.
    const made = await api.post('/api/workouts', {
      data: {
        mode: 'manual',
        title: 'Heavy Monday',
        startedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        durationSeconds: 1800,
        exercises: [
          { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, 200), set(2, 5, 205)] },
          { name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, sets: [set(1, 5, 250)] },
        ],
      },
    });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    expect((await api.patch(`/api/workouts/${(await made.json()).session.id}`, { data: { decided: true } })).ok()).toBe(true);

    // Fifty routines, made in this order: 47 plain ones, then three with names to search for.
    const plans: Array<Record<string, unknown>> = Array.from({ length: 47 }, (_, i) => ({
      name: `Routine ${String(i + 1).padStart(2, '0')}`,
      weightsMode: 'empty',
      exercises: [{ name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, targetSets: 3, sets: [planned(8), planned(8), planned(8)] }],
    }));
    plans.push(
      { name: 'Push Day', weightsMode: 'weights', exercises: [{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [planned(5, 200), planned(5, 200), planned(5, 200)] }] },
      { name: 'Leg Day', weightsMode: 'weights', exercises: [{ name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, targetSets: 2, sets: [planned(5, 250), planned(5, 250)] }] },
      { name: 'Pull Day', weightsMode: 'empty', exercises: [{ name: 'Barbell Row', exerciseKey: 'barbell_row', category: 'strength', notes: null, targetSets: 3 }, { name: 'Pull-Ups', exerciseKey: 'pull_ups', category: 'strength', notes: null, targetSets: 2, sets: [planned(6), planned(6)] }] }
    );
    for (const data of plans) {
      const r = await api.post('/api/workout-routines', { data });
      expect(r.ok(), await readErrorBody(r)).toBe(true);
    }

    // ── The list route: twenty at a time, the athlete's own, never stored. ──
    const first = await api.get('/api/workout-routines?limit=20&offset=0&sort=all');
    expect(first.headers()['cache-control']).toBe('private, no-store');
    const firstBody = await first.json();
    expect([firstBody.routines.length, firstBody.next, firstBody.total, firstBody.count]).toEqual([20, 20, 50, 50]);
    expect(firstBody.routines[0].name).toBe('Pull Day');
    const last = await (await api.get('/api/workout-routines?limit=20&offset=40&sort=all')).json();
    expect([last.routines.length, last.next]).toEqual([10, null]);
    expect((await api.get('/api/workout-routines?limit=0')).status()).toBe(400);
    expect((await api.get('/api/workout-routines?limit=20&sort=newest')).status()).toBe(400);
    const searched = await (await api.get('/api/workout-routines?limit=20&q=day&sort=az')).json();
    expect(searched.routines.map((r: { name: string }) => r.name)).toEqual(['Leg Day', 'Pull Day', 'Push Day']);
    expect([searched.total, searched.count]).toEqual([3, 50]);

    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training&view=routines');
    const screen = page.locator('[data-training-routines]');
    const list = page.locator('[data-routine-list]');
    const rows = list.locator('[data-routine-row]');
    await expect(screen).toHaveAttribute('data-training-routines', '50', { timeout: 45_000 });

    // ── Twenty at first, the newest made first; the rest arrive as the list is scrolled. ──
    await expect(rows).toHaveCount(20);
    expect((await names(list)).slice(0, 4)).toEqual(['Pull Day', 'Leg Day', 'Push Day', 'Routine 47']);
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(40, { timeout: 30_000 });
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(50, { timeout: 30_000 });
    await expect(page.locator('[data-routine-more]')).toHaveCount(0);
    expect(new Set(await names(list)).size).toBe(50);
    expect(await fits(page)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 0));

    // ── Search by name. ──
    const search = page.locator('[data-routine-search]');
    await search.fill('day');
    await expect(screen).toHaveAttribute('data-training-routines', '3');
    await expect(rows).toHaveCount(3);
    await search.fill('zzz');
    await expect(page.locator('[data-routines-empty="search"]')).toHaveText('No routine named “zzz”');
    await search.fill('');
    await expect(screen).toHaveAttribute('data-training-routines', '50');

    // ── Sort: A to Z, then Recent, then Favourites (none yet). ──
    await page.locator('[data-routine-sort="az"]').click();
    await expect(page.locator('[data-routine-sort="az"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.first().locator('[data-routine-row-name]')).toHaveText('Leg Day');
    expect((await names(list)).slice(0, 4)).toEqual(['Leg Day', 'Pull Day', 'Push Day', 'Routine 01']);
    await page.locator('[data-routine-sort="favourites"]').click();
    await expect(page.locator('[data-routines-empty="favourites"]')).toBeVisible();
    await page.locator('[data-routine-sort="az"]').click();
    await expect(rows).toHaveCount(20);

    // ── The preview opens in place: one line an exercise; a routine saved without weights says so. ──
    const row = (name: string) => rows.filter({ has: page.locator('[data-routine-row-name]', { hasText: new RegExp(`^${name}$`) }) });
    await row('Pull Day').locator('[data-routine-open]').click();
    const pull = row('Pull Day').locator('[data-routine-preview]');
    await expect(pull.locator('[data-routine-line]')).toHaveText(['Barbell Row3 setsno weight', 'Pull-Ups2 × 6no weight']);
    await row('Push Day').locator('[data-routine-open]').click();
    // One preview at a time.
    await expect(pull).toHaveCount(0);
    const push = row('Push Day').locator('[data-routine-preview]');
    await expect(push.locator('[data-routine-line]')).toHaveText(['Bench Press3 × 5200 lbs']);
    // Two facts that wrap as wholes: neither is cut at 375 px.
    const facts = row('Push Day').locator('[data-routine-row-facts] > span');
    await expect(facts).toHaveText(['1 exercise · 3 sets', '· Not done yet']);
    for (const fact of await facts.all()) expect(await fact.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const pushId = (await named('Push Day'))!.id;
    await expect(push.locator('[data-routine-start]')).toHaveAttribute('href', `/app/workout/routine/${pushId}`);
    // Every control is a 44 px target.
    for (const hook of ['[data-routine-favourite-switch]', '[data-routine-start]', '[data-routine-edit]']) {
      const box = (await push.locator(hook).boundingBox())!;
      expect(box.width, hook).toBeGreaterThanOrEqual(44);
      expect(box.height, hook).toBeGreaterThanOrEqual(44);
    }
    await shot(page, 'preview');

    // ── The favourite switch: stored, and a favourite is first under every sort. ──
    const fav = push.locator('[data-routine-favourite-switch]');
    await expect(fav).toHaveAttribute('aria-pressed', 'false');
    await fav.click();
    await expect(row('Push Day')).toHaveAttribute('data-routine-favourite', 'true');
    await expect(rows.first().locator('[data-routine-row-name]')).toHaveText('Push Day', { timeout: 30_000 });
    await expect(rows.first().locator('[data-routine-row-favourite]')).toHaveText('Favourite');
    expect((await named('Push Day'))!.isFavourite).toBe(true);
    for (const sort of ['all', 'recent']) {
      await page.locator(`[data-routine-sort="${sort}"]`).click();
      await expect(rows.first().locator('[data-routine-row-name]')).toHaveText('Push Day');
    }
    await page.locator('[data-routine-sort="favourites"]').click();
    await expect(rows).toHaveCount(1);
    // It is in the database: a reload still has it.
    await page.reload();
    await expect(rows.first().locator('[data-routine-row-name]')).toHaveText('Push Day', { timeout: 45_000 });
    await expect(rows.first()).toHaveAttribute('data-routine-favourite', 'true');
    await shot(page, 'list');

    // ── New routine, blank. ──
    const builder = page.locator('[data-routine-builder]');
    await page.locator('[data-routine-new]').click();
    await expect(page).toHaveURL(/\?tab=training&view=routines&routine=new$/);
    await expect(page.locator('[data-routine-builder-title]')).toHaveText('New routine');
    await expect(builder.locator('[data-routine-source-key]')).toHaveText(['Blank', 'Past workout', 'My routine']);
    await expect(builder.locator('[data-routine-empty]')).toHaveText('No exercises yet');
    // A blank routine has no weights to remember.
    await expect(builder.locator('[data-routine-remember]')).toHaveCount(0);
    await builder.locator('[data-routine-save]').click();
    await expect(builder.locator('[data-routine-error]')).toHaveText('Give your routine a name');
    await builder.locator('[data-routine-name]').fill('Arms and chest');
    await builder.locator('[data-routine-save]').click();
    await expect(builder.locator('[data-routine-error]')).toHaveText('Add at least one exercise');

    // The picker adds one at 3 sets of 8.
    await builder.locator('[data-routine-add-exercise]').click();
    await page.getByPlaceholder('Search exercises…').fill('Bicep');
    await page.getByRole('button', { name: 'Bicep Curl', exact: true }).click();
    const lines = builder.locator('[data-routine-exercise]');
    await expect(lines).toHaveCount(1);
    await expect(lines.first().locator('[data-routine-sets]')).toHaveAttribute('data-routine-sets', '3');
    await expect(lines.first().locator('[data-routine-reps]')).toHaveAttribute('data-routine-reps', '8');
    // The steppers.
    await lines.first().getByRole('button', { name: 'More sets for Bicep Curl' }).click();
    await lines.first().getByRole('button', { name: 'More reps for Bicep Curl' }).click();
    await lines.first().getByRole('button', { name: 'More reps for Bicep Curl' }).click();
    await expect(lines.first().locator('[data-routine-sets]')).toHaveAttribute('data-routine-sets', '4');
    await expect(lines.first().locator('[data-routine-reps]')).toHaveAttribute('data-routine-reps', '10');
    // Quick add: the most used exercises, each offered until it is in the routine.
    await expect(builder.locator('[data-routine-quick]')).toHaveText(['Bench Press', 'Squat']);
    await builder.locator('[data-routine-quick="bench_press"]').click();
    await expect(lines).toHaveCount(2);
    await expect(builder.locator('[data-routine-quick]')).toHaveText(['Squat']);
    await expect(builder.locator('[data-routine-counts]')).toHaveText('2 exercises · 7 sets');
    // Reorder with the keys on the handle, then by dragging it back.
    await lines.nth(1).locator('[data-routine-drag]').focus();
    await page.keyboard.press('ArrowUp');
    await expect(lines.first()).toHaveAttribute('data-routine-exercise', 'bench_press');
    const from = (await lines.first().locator('[data-routine-drag]').boundingBox())!;
    const to = (await lines.nth(1).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(lines.first()).toHaveAttribute('data-routine-exercise', 'bicep_curl');
    for (const hook of ['[data-routine-drag]', '[data-routine-remove]']) {
      const box = (await lines.first().locator(hook).boundingBox())!;
      expect(Math.min(box.width, box.height), hook).toBeGreaterThanOrEqual(44);
    }
    expect(await fits(page)).toBe(true);
    await shot(page, 'builder');
    await builder.locator('[data-routine-save]').click();
    await expect(page).toHaveURL(/\?tab=training&view=routines$/);
    await expect(screen).toHaveAttribute('data-training-routines', '51', { timeout: 30_000 });
    const blank = (await named('Arms and chest'))!;
    expect(blank.weightsMode).toBe('empty');
    expect(blank.exercises.map(e => [e.exerciseKey, e.targetSets, e.sets?.map(s => s.reps), e.sets?.every(s => s.weight === null)])).toEqual([
      ['bicep_curl', 4, [10, 10, 10, 10], true],
      ['bench_press', 3, [8, 8, 8], true],
    ]);

    // ── From a past workout: its exercises and sets, with "Remember my weights". ──
    await page.locator('[data-routine-new]').click();
    await builder.locator('[data-routine-source-key="past"]').click();
    await builder.locator('[data-routine-copy-workout]').filter({ hasText: 'Heavy Monday' }).click();
    await expect(lines).toHaveCount(2);
    await expect(builder.locator('[data-routine-name]')).toHaveValue('Heavy Monday');
    const remember = builder.locator('[data-routine-remember]');
    await expect(remember).toHaveAttribute('data-routine-remember', 'on');
    await expect(remember).toContainText('Remember my weights');
    await builder.locator('[data-routine-save]').click();
    await expect(screen).toHaveAttribute('data-training-routines', '52', { timeout: 30_000 });
    const copied = (await named('Heavy Monday'))!;
    expect(copied.weightsMode).toBe('weights');
    expect(copied.exercises.map(e => [e.exerciseKey, e.sets?.map(s => [s.reps, s.weight])])).toEqual([
      ['bench_press', [[5, 200], [5, 205]]],
      ['squat', [[5, 250]]],
    ]);

    // ── From one of my routines, with the weights left out. ──
    await page.locator('[data-routine-new]').click();
    await builder.locator('[data-routine-source-key="routine"]').click();
    await builder.locator('[data-routine-copy-routine]').filter({ hasText: 'Push Day' }).click();
    await expect(lines).toHaveCount(1);
    await builder.locator('[data-routine-name]').fill('Push light');
    await builder.locator('[data-routine-remember-switch]').click();
    await expect(remember).toHaveAttribute('data-routine-remember', 'off');
    await builder.locator('[data-routine-save]').click();
    await expect(screen).toHaveAttribute('data-training-routines', '53', { timeout: 30_000 });
    const light = (await named('Push light'))!;
    expect(light.weightsMode).toBe('empty');
    expect(light.exercises[0].sets?.map(s => [s.reps, s.weight])).toEqual([[5, null], [5, null], [5, null]]);

    // ── Unsaved input is never dropped without a question. ──
    await page.locator('[data-routine-new]').click();
    await builder.locator('[data-routine-name]').fill('Half written');
    await builder.locator('[data-routine-builder-back]').click();
    const ask = page.getByRole('dialog').filter({ hasText: 'Discard changes?' });
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(builder.locator('[data-routine-name]')).toHaveValue('Half written');
    await builder.locator('[data-routine-builder-back]').click();
    await ask.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(page).toHaveURL(/\?tab=training&view=routines$/);
    await expect(screen).toHaveAttribute('data-training-routines', '53', { timeout: 30_000 });

    // ── Edit: the same screen, titled "Edit routine", from the preview and from its own address. ──
    await search.fill('Arms and chest');
    await expect(rows).toHaveCount(1);
    await rows.first().locator('[data-routine-open]').click();
    await rows.first().locator('[data-routine-edit]').click();
    await expect(page).toHaveURL(new RegExp(`\\?tab=training&view=routines&routine=${blank.id}$`));
    await expect(page.locator('[data-routine-builder-title]')).toHaveText('Edit routine');
    await expect(builder.locator('[data-routine-source]')).toHaveCount(0);
    await expect(lines).toHaveCount(2);
    await lines.nth(1).locator('[data-routine-remove]').click();
    await builder.locator('[data-routine-name]').fill('Arms only');
    await builder.locator('[data-routine-save]').click();
    await expect(page).toHaveURL(/\?tab=training&view=routines$/);
    await expect.poll(async () => (await named('Arms only'))?.exercises.length, { timeout: 30_000 }).toBe(1);
    // The address alone opens it (a reload, a link), and the browser's Back leaves it.
    await page.goto(`/athlete?tab=training&view=routines&routine=${blank.id}`);
    await expect(page.locator('[data-routine-builder-title]')).toHaveText('Edit routine', { timeout: 45_000 });
    await expect(builder.locator('[data-routine-name]')).toHaveValue('Arms only');
    // A routine that is not there shows the list.
    await page.goto('/athlete?tab=training&view=routines&routine=00000000-0000-4000-8000-000000000000');
    await expect(page).toHaveURL(/\?tab=training&view=routines$/, { timeout: 45_000 });
    await expect(screen).toHaveAttribute('data-training-routines', '53', { timeout: 30_000 });

    // ── Delete asks first and says what is lost. ──
    await page.goto(`/athlete?tab=training&view=routines&routine=${blank.id}`);
    await builder.locator('[data-routine-delete]').click({ timeout: 45_000 });
    const sure = page.getByRole('dialog').filter({ hasText: 'Delete routine?' });
    await expect(sure).toContainText('“Arms only” will be permanently deleted. Workouts you started from it stay as they are.');
    await sure.getByRole('button', { name: 'Cancel' }).click();
    await expect(builder).toBeVisible();
    await builder.locator('[data-routine-delete]').click();
    await sure.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(/\?tab=training&view=routines$/);
    await expect(screen).toHaveAttribute('data-training-routines', '52', { timeout: 30_000 });
    expect(await named('Arms only')).toBeUndefined();

    // ── A visitor: no Routines tab, no routines on the address, none from the route, no write. ──
    const pageV = await ctxV.newPage();
    await pageV.goto(`/athlete/${owner.id}?tab=training&view=routines`);
    const tabsV = pageV.getByRole('tablist', { name: 'Training views' });
    await expect(tabsV.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar'], { timeout: 45_000 });
    await expect(pageV.locator('[data-training-routines], [data-routine-new], [data-routine-builder]')).toHaveCount(0);
    const theirs = await (await vApi.get('/api/workout-routines?limit=20')).json();
    expect([theirs.routines.length, theirs.count]).toEqual([0, 0]);
    expect((await vApi.patch(`/api/workout-routines/${pushId}`, { data: { isFavourite: false } })).ok()).toBe(false);
    expect((await vApi.delete(`/api/workout-routines/${pushId}`)).ok()).toBe(false);
    expect((await named('Push Day'))!.isFavourite).toBe(true);
    expect((await api.patch(`/api/workout-routines/${pushId}`, { data: { isFavourite: 'yes' } })).status()).toBe(400);
  } finally {
    await ctx.close();
    await ctxV.close();
    await api.dispose();
    await vApi.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training → Routines: fifty read twenty at a time, search, sort, favourites first, the preview, the builder (blank, past workout, my routine, edit, delete), and a visitor has none';

test(NAME, async ({ browser }) => {
  test.setTimeout(420_000);
  await routines(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(420_000);
  await routines(browser, true);
});
