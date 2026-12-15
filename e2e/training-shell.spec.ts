import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState } from './helpers/qa-user';
import { seedTraining } from './helpers/training-seed';

// Training tab redesign, Task A (Dec 14 2026): the shell. Four tabs (a visitor has three), the profile
// card, one Start workout, the gear's window named "Training settings", the Overview's three cards,
// every old address landing on its new home, and the two private states in the reader's words.
// Its own accounts.

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function shell(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const owner = await createQaUser({ displayName: 'Maya Shell', firstName: 'Maya', lastName: 'Shell' });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ownerState = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  // A step that cannot be done fails where it stands, not at the test's own limit.
  for (const c of [ctx, ctxV]) c.setDefaultTimeout(30_000);
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/shell-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}.png`);
  };
  try {
    const prof = await admin.from('profiles').update({ visibility: 'public', dob: '2008-05-14', vitals_privacy: null }).eq('id', owner.id);
    expect(prof.error, prof.error?.message).toBeNull();

    // ── A new athlete: no zeros. The streak is a dash, no day is filled, and no empty card is drawn. ──
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training');
    const tabs = page.getByRole('tablist', { name: 'Training views' });
    await expect(tabs).toBeVisible({ timeout: 40_000 });
    const card = page.locator('[data-training-profile-card]');
    await expect(card.locator('[data-training-card-name]')).toHaveText('Maya Shell');
    await expect(card.locator('[data-training-streak]')).toContainText('–');
    await expect(card.locator('[data-training-days]')).toHaveAttribute('data-training-days', '0000000');
    await expect(page.locator('[data-training-strongest], [data-training-weeks], [data-training-clips]')).toHaveCount(0);
    await shot(page, 'new');

    const seed = await seedTraining(api);

    // ── The owner: four tabs, in order; the card; one Start workout; the Overview's three cards. ──
    await page.reload();
    await expect(tabs).toBeVisible({ timeout: 40_000 });
    await expect(tabs.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar', 'Routines']);
    await expect(card.locator('[data-training-card-facts]')).toHaveText('5\'10" · 178 lbs · 18 years old', { timeout: 20_000 }); // "years old" is for a screen reader only
    await expect(card.locator('[data-training-streak]')).toHaveAttribute('data-training-streak', String(seed.weeks));
    await expect(card).toContainText('week streak');
    expect((await card.locator('[data-training-days]').getAttribute('data-training-days'))?.split('').filter(d => d === '1').length).toBe(1);
    const start = page.locator('[data-training-start]');
    await expect(start).toHaveCount(1);
    await expect(start).toHaveText('Start workout');
    // Every tab and the two buttons are at least 44 px tall.
    for (const target of [start, card.locator('[data-training-settings]'), ...(await tabs.getByRole('tab').all())]) {
      const box = await target.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }

    const strongest = page.locator('[data-training-strongest]');
    await expect(strongest).toContainText('Strongest lifts', { timeout: 20_000 });
    const rows = strongest.locator('[data-strong-lift]');
    await expect(rows).toHaveCount(4);
    expect(await rows.evaluateAll(els => els.map(e => e.getAttribute('data-strong-lift')))).toEqual(['deadlift', 'squat', 'bench_press', 'barbell_row']);
    await expect(rows.nth(0)).toContainText('345 lbs');
    await expect(rows.nth(2)).toContainText('200 lbs');
    // The bench is the only lift with a number from before the last three months: its rise, with its unit.
    await expect(rows.nth(2)).toContainText(`+${seed.benchGain} lbs`);
    await expect(rows.nth(1)).not.toContainText('+');

    const weeksCard = page.locator('[data-training-weeks]');
    await expect(weeksCard).toContainText('Workouts per week');
    await expect(weeksCard).toContainText('8 weeks');
    await expect(weeksCard).toContainText('This week');

    const clips = page.locator('[data-training-clips]');
    await expect(clips).toContainText('Latest clips', { timeout: 20_000 });
    await expect(clips.locator('[data-training-clip]')).toHaveCount(1);
    expect(await fits(page)).toBe(true);
    await shot(page, 'owner-overview');
    // The same screen in the dark theme, for the review pictures only (the attribute the theme hook writes).
    if (process.env.EA_SHOTS) {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await shot(page, 'owner-overview-dark');
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    }

    // A clip opens the workout it was recorded in; Back returns to the Overview.
    await clips.locator('[data-training-clip]').first().click();
    await expect(page).toHaveURL(new RegExp(`tab=training&view=calendar&session=${seed.clipWorkout}`));
    await expect(page.locator('[data-timeline-session-page]')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(strongest).toBeVisible({ timeout: 20_000 });

    // A strongest lift opens that lift on Progress.
    await rows.nth(2).click();
    await expect(page).toHaveURL(/tab=training&view=progress&lift=bench_press/);
    await expect(page.locator('[data-exercise-detail="bench_press"]')).toBeVisible({ timeout: 30_000 });
    await expect(tabs.getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true');
    await page.goBack();
    await expect(strongest).toBeVisible({ timeout: 20_000 });

    // The gear opens the window named for what it is.
    await card.locator('[data-training-settings]').click();
    await expect(page.getByRole('heading', { name: 'Training settings' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Update body metrics')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Training settings' })).toHaveCount(0);

    // Each tab writes its own address; Routines holds the three routines.
    await tabs.getByRole('tab', { name: 'Routines' }).click();
    await expect(page).toHaveURL(/tab=training&view=routines$/);
    await expect(page.locator('[data-training-routines]')).toHaveAttribute('data-training-routines', '3', { timeout: 20_000 });
    await expect(page.locator('[data-routine-row-name]')).toHaveText(['Pull Day', 'Leg Day', 'Push Day']);
    await shot(page, 'owner-routines');
    await tabs.getByRole('tab', { name: 'Calendar' }).click();
    await expect(page).toHaveURL(/tab=training&view=calendar$/);
    await expect(page.locator('[data-training-log-past]')).toBeVisible();
    await shot(page, 'owner-calendar');
    await tabs.getByRole('tab', { name: 'Progress' }).click();
    await expect(page).toHaveURL(/tab=training&view=progress$/);
    // The picker row (Task B): Muscles, the lifts, Body.
    await expect(page.locator('[data-training-progress-part]')).toHaveText(['Muscles', 'Body']);
    await expect(page.locator('[data-progress-lift]').first()).toHaveAttribute('data-progress-lift', 'bench_press');
    await page.locator('[data-training-progress-part="muscles"]').click();
    await expect(page).toHaveURL(/view=progress&show=muscles$/);
    await expect(page.locator('[data-training-only-you]')).toBeVisible();
    await shot(page, 'owner-progress-muscles');

    // ── Every address the old views wrote lands on its new home, rewritten in place. ──
    for (const [old, now] of [
      ['?tab=training&view=history', /\?tab=training&view=calendar$/],
      [`?tab=training&view=history&session=${seed.workouts[1]}`, new RegExp(`\\?tab=training&view=calendar&session=${seed.workouts[1]}$`)],
      ['?tab=training&view=exercises', /\?tab=training&view=progress$/],
      ['?tab=training&view=exercises&exercise=squat', /\?tab=training&view=progress&lift=squat$/],
      ['?tab=training&view=muscles', /\?tab=training&view=progress&show=muscles$/],
      ['?tab=training&view=body', /\?tab=training&view=progress&show=body$/],
      ['?tab=activities', /\?tab=training&view=calendar$/],
    ] as const) {
      await page.goto(`/athlete${old}`);
      await expect(tabs).toBeVisible({ timeout: 40_000 });
      await expect(page, old).toHaveURL(now, { timeout: 15_000 });
    }

    // ── A visitor: three tabs, no Start, no gear, no owner's word; the owner-only places are refused. ──
    const v = await ctxV.newPage();
    await v.goto(`/athlete/${owner.id}?tab=training`);
    const tabsV = v.getByRole('tablist', { name: 'Training views' });
    await expect(tabsV).toBeVisible({ timeout: 40_000 });
    await expect(tabsV.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar']);
    await expect(v.locator('[data-training-start]')).toHaveCount(0);
    await expect(v.locator('[data-training-settings]')).toHaveCount(0);
    await expect(v.locator('[data-training-card-name]')).toHaveText('Maya Shell');
    await expect(v.locator('[data-training-strongest] [data-strong-lift]')).toHaveCount(4, { timeout: 20_000 });
    await expect(v.locator('[data-training-clips] [data-training-clip]')).toHaveCount(1, { timeout: 20_000 });
    const words = await v.locator('[data-training-tab]').innerText();
    for (const word of ['Start workout', 'Log Past Workout', 'Your ', 'your ']) expect(words, word).not.toContain(word);
    expect(await fits(v)).toBe(true);
    await shot(v, 'visitor-overview');
    for (const [asked, lands] of [
      ['?tab=training&view=routines', /\?tab=training$/],
      ['?tab=training&view=progress&show=muscles', /\?tab=training&view=progress$/],
      ['?tab=training&view=muscles', /\?tab=training&view=progress$/],
    ] as const) {
      await v.goto(`/athlete/${owner.id}${asked}`);
      await expect(tabsV).toBeVisible({ timeout: 40_000 });
      await expect(v, asked).toHaveURL(lands, { timeout: 15_000 });
      await expect(v.locator('[data-training-routines], [data-training-only-you]')).toHaveCount(0);
    }
    await v.goto(`/athlete/${owner.id}?tab=training&view=calendar`);
    await expect(tabsV).toBeVisible({ timeout: 40_000 });
    await expect(v.locator('[data-training-log-past]')).toHaveCount(0);

    // ── Workouts private: said in the reader's words; no streak, no days, no clips, no zeros. The clips
    //    route says hidden and sends nothing. ──
    await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id);
    await v.goto(`/athlete/${owner.id}?tab=training`);
    await expect(v.locator('[data-training-private="workouts"]')).toHaveText('Maya keeps workouts private', { timeout: 40_000 });
    await expect(v.locator('[data-training-streak], [data-training-days], [data-training-weeks], [data-training-clips]')).toHaveCount(0);
    expect(await (await ctxV.request.get(`/api/profile/${owner.id}/training/clips`)).json()).toEqual({ clips: [], isOwner: false, hidden: true });
    // The bests are still shared, without when a lift rose.
    await expect(v.locator('[data-strong-lift]')).toHaveCount(4, { timeout: 20_000 });
    await expect(v.locator('[data-training-strongest]')).not.toContainText('+');
    await shot(v, 'visitor-workouts-private');

    // ── All of Training private: one card, nothing else from the tab. ──
    await admin.from('profiles').update({ vitals_privacy: { hidden: true, body: false, records: false, workouts: false } }).eq('id', owner.id);
    await v.reload();
    const all = v.locator('[data-training-private="all"]');
    await expect(all).toContainText('Maya keeps training private', { timeout: 40_000 });
    await expect(all).toContainText('Nothing from this tab is shared.');
    await expect(v.getByRole('tablist', { name: 'Training views' })).toHaveCount(0);
    await expect(v.locator('[data-training-card-facts], [data-training-streak], [data-strong-lift], [data-training-clip]')).toHaveCount(0);
    await shot(v, 'visitor-all-private');
  } finally {
    await api.dispose();
    await ctx.close();
    await ctxV.close();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

test('the Training shell on a phone: tabs, card, Start, Overview, old addresses, private states @mobile', async ({ browser }) => {
  test.setTimeout(420_000);
  await shell(browser, true);
});

test('the Training shell on a large screen', async ({ browser }) => {
  test.setTimeout(420_000);
  test.skip(test.info().project.use.isMobile === true, 'a large-screen check');
  await shell(browser, false);
});
