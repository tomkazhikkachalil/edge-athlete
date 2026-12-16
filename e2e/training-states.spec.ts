import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState } from './helpers/qa-user';
import { seedTraining } from './helpers/training-seed';

// Training tab redesign, Task G (Dec 15 2026): the states and the large screen.
// A new athlete's Overview shows what will fill in and an offer of a first routine: no zero, no chart of
// nothing, no error; a visitor to that athlete reads one line. At 1280 px the tab is three columns (the
// profile, the lift with the goals, the lists); at a phone's width it is one, and the Overview does not
// mount the lift view at all.

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function states(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const dark = process.env.EA_THEME === 'dark';
  const fresh = await createQaUser({ displayName: 'Nia New', firstName: 'Nia', lastName: 'New', themePrefs: { mode: dark ? 'on' : 'off' } });
  const owner = await createQaUser({ displayName: 'Maya Wide', firstName: 'Maya', lastName: 'Wide', themePrefs: { mode: dark ? 'on' : 'off' } });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const [freshState, ownerState, visitorState] = [await mintStorageState(fresh), await mintStorageState(owner), await mintStorageState(visitor)];
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const contexts = await Promise.all([freshState, ownerState, visitorState].map(storageState => browser.newContext({ ...own, storageState, extraHTTPHeaders: bypassHeaders() })));
  for (const c of contexts) c.setDefaultTimeout(30_000);
  const [ctxFresh, ctxOwner, ctxV] = contexts;
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/states-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}${dark ? '-dark' : ''}.png`);
  };

  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).in('id', [fresh.id, owner.id])).error).toBeNull();
    await seedTraining(api, { weeks: 3 });

    // ── A new athlete: what will fill in, and a first routine. No zero, no error. ──
    const page = await ctxFresh.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/athlete?tab=training');
    const tab = page.locator('[data-training-tab="ready"]');
    await expect(tab).toBeVisible({ timeout: 40_000 });
    await expect(tab.locator('[data-training-new="focus"]')).toContainText('Fills in after your first workout');
    await expect(tab.locator('[data-training-new="lifts"]')).toBeVisible();
    await expect(tab.locator('[data-training-new="routine"]')).toBeVisible();
    await expect(tab.locator('[data-training-start]')).toBeVisible();
    // The streak is a dash until the first session; nothing on the screen reads as a zero or a failure.
    await expect(tab.locator('[data-training-streak]')).toHaveAttribute('data-training-streak', '');
    for (const hook of ['[data-training-weeks]', '[data-training-focus]', '[data-strong-lift]', '[data-training-card-error]', '[data-training-nothing]']) await expect(tab.locator(hook), hook).toHaveCount(0);
    const text = await tab.innerText();
    expect(text).not.toMatch(/(^|\s)0(\s|$)|\b0 (lbs|kg|days|workouts|sessions)\b|NaN|undefined|Try again/);
    expect(await fits(page)).toBe(true);
    await shot(page, 'new-athlete');
    // The other tabs of a new athlete open without an error either.
    for (const search of ['&view=progress', '&view=progress&show=body', '&view=calendar', '&view=routines']) {
      await page.goto(`/athlete?tab=training${search}`);
      await expect(tab).toBeVisible({ timeout: 40_000 });
      await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => undefined);
      await expect(tab.getByText('Try again')).toHaveCount(0);
      expect(await tab.innerText(), search).not.toMatch(/NaN|undefined/);
      expect(await fits(page), search).toBe(true);
    }
    // The first routine: the builder opens, empty, as its own step.
    await page.goto('/athlete?tab=training');
    await tab.locator('[data-training-new-routine]').click();
    await expect(page).toHaveURL(/\?tab=training&view=routines&routine=new$/);
    await expect(page.locator('[data-routine-builder="new"]')).toBeVisible();
    expect(errors).toEqual([]);

    // A visitor to the new athlete: one line, in the reader's words, and none of the athlete's cards.
    const pageV = await ctxV.newPage();
    await pageV.goto(`/athlete/${fresh.id}?tab=training`);
    await expect(pageV.locator('[data-training-nothing]')).toHaveText('Nia has no training to show yet.', { timeout: 40_000 });
    await expect(pageV.locator('[data-training-new], [data-training-start]')).toHaveCount(0);
    await shot(pageV, 'new-athlete-visitor');

    // ── The layout: three columns at 1280 px, one at a phone's width. ──
    const wide = await ctxOwner.newPage();
    await wide.goto('/athlete?tab=training');
    const ready = wide.locator('[data-training-tab="ready"]');
    await expect(ready).toBeVisible({ timeout: 40_000 });
    await expect(wide.locator('[data-strong-lift="bench_press"]')).toBeVisible();
    const box = async (selector: string) => (await wide.locator(selector).first().boundingBox())!;
    if (phone) {
      await expect(ready).toHaveAttribute('data-training-layout', 'column');
      // The Overview is the glance: the lift view is not mounted (it reads its own data).
      await expect(wide.locator('[data-training-progress-column]')).toHaveCount(0);
      const [profile, view] = [await box('[data-training-column="profile"]'), await box('[data-training-column="view"]')];
      expect(view.y).toBeGreaterThan(profile.y + profile.height - 1);
      // The tabs are one line.
      const tabs = await wide.getByRole('tablist', { name: 'Training views' }).getByRole('tab').all();
      const tops = await Promise.all(tabs.map(async t => Math.round((await t.boundingBox())!.y)));
      expect(new Set(tops).size).toBe(1);
    } else {
      await expect(ready).toHaveAttribute('data-training-layout', 'columns');
      await expect(wide.locator('[data-training-progress-column="overview"] [data-lift-card]')).toBeVisible();
      const [profile, lift, lists] = [await box('[data-training-column="profile"]'), await box('[data-training-progress-column]'), await box('[data-training-overview]')];
      // Left to right: the profile, the lift, the lists; side by side, none over another.
      expect(profile.x + profile.width).toBeLessThanOrEqual(lift.x + 1);
      expect(lift.x + lift.width).toBeLessThanOrEqual(lists.x + 1);
      expect(Math.abs(profile.y - lift.y)).toBeLessThan(4);
      expect(Math.abs(lift.y - lists.y)).toBeLessThan(4);
      // The Training focus sits under the tabs, in the first column.
      const focus = await box('[data-training-focus]');
      expect(focus.x + focus.width).toBeLessThanOrEqual(lift.x + 1);
      // The picker row stays inside its column.
      const picker = await box('[data-training-progress]');
      expect(picker.x).toBeGreaterThanOrEqual(lift.x - 1);
      expect(picker.x + picker.width).toBeLessThanOrEqual(lift.x + lift.width + 1);
      // A key in the middle column opens Progress with that lift.
      await wide.locator('[data-progress-lift="squat"]').click();
      await expect(wide).toHaveURL(/\?tab=training&view=progress&lift=squat$/);
      await expect(wide.locator('[data-training-progress-column="view"] [data-lift-card="squat"]')).toBeVisible();
      await expect(wide.locator('[data-training-overview]')).toHaveCount(0);
      // The other views keep the first column and one centred column, 720 px at most.
      await wide.goto('/athlete?tab=training&view=calendar');
      await expect(wide.locator('[data-training-calendar]')).toBeVisible();
      expect((await box('[data-training-calendar]')).width).toBeLessThanOrEqual(721);
      await wide.goto('/athlete?tab=training');
      await expect(wide.locator('[data-strong-lift="bench_press"]')).toBeVisible();
    }
    expect(await fits(wide)).toBe(true);
    await shot(wide, 'overview');
  } finally {
    for (const c of contexts) await c.close();
    await api.dispose();
    for (const id of [fresh.id, owner.id, visitor.id]) await deleteQaUser(id);
  }
}

const NAME = 'Training states: a new athlete sees what will fill in and no zero; three columns at 1280 px, one on a phone';

test(NAME, async ({ browser }) => {
  test.setTimeout(420_000);
  await states(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(420_000);
  await states(browser, true);
});
