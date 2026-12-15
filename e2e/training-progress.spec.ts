import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { seedTraining, uploadSetClip } from './helpers/training-seed';

// Training tab redesign, Task B (Dec 15 2026): Progress. The picker row (Muscles, the lifts by how often
// they are trained, Body), a lift in place (the heaviest in range with its unit, the change, the range, a
// line whose point opens the workout), "Then and now", the fitness tests, and Records. As the athlete and
// as a visitor, with bests private and with workouts private. Its own accounts.

const DAY = 86_400_000;
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function progress(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const owner = await createQaUser({ displayName: 'Maya Progress', firstName: 'Maya', lastName: 'Progress' });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ownerState = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  for (const c of [ctx, ctxV]) c.setDefaultTimeout(30_000);
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/progress-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}.png`);
  };
  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();
    const seed = await seedTraining(api);
    // A second bench clip, 45 days back (150 lbs): "Then and now" needs two sessions with a clip.
    const clip = await uploadSetClip(api);
    const then = await api.post('/api/workouts', {
      data: {
        mode: 'manual', title: 'Clip day', startedAt: new Date(Date.now() - 45 * DAY).toISOString(), durationSeconds: 1500,
        exercises: [{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [{ setNumber: 1, reps: 5, weight: 150, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [{ url: clip, type: 'image' }] }] }],
      },
    });
    expect(then.ok(), await readErrorBody(then)).toBe(true);
    const thenId = (await then.json()).session.id as string;
    expect((await api.patch(`/api/workouts/${thenId}`, { data: { decided: true } })).ok()).toBe(true);
    for (const v of [
      { metric_key: 'vertical_jump', metric_category: 'power', metric_label: 'Vertical Jump', unit: 'in', value: 25.5, recorded_at: new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10) },
      { metric_key: '40_yard_dash', metric_category: 'speed', metric_label: '40-Yard Dash', unit: 'sec', value: 4.95, recorded_at: new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10) },
    ]) {
      const res = await api.post('/api/vitals', { data: v });
      expect(res.ok(), await readErrorBody(res)).toBe(true);
    }

    // ── The API: one clip per lift per workout, and only an exercise identity is admitted. ──
    const clips = (await (await api.get(`/api/profile/${owner.id}/training/clips?by=lift&exercise=bench_press`)).json()) as { clips: Array<{ sessionId: string; ref: string }> };
    expect(clips.clips.map(c => [c.sessionId, c.ref])).toEqual([[seed.clipWorkout, 'bench_press'], [thenId, 'bench_press']]);
    expect((await api.get(`/api/profile/${owner.id}/training/clips?by=lift&exercise=${encodeURIComponent('a,b.eq.1')}`)).status()).toBe(404);

    // ── The athlete: the plain Progress opens the most trained lift. Bench has ten sessions. ──
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training&view=progress');
    const picker = page.locator('[data-training-progress]');
    await expect(picker.locator('[data-progress-lift]').first()).toHaveAttribute('data-progress-lift', 'bench_press', { timeout: 40_000 });
    // Muscles first (the athlete's alone), the lifts, Body last.
    const keys = picker.getByRole('button');
    await expect(keys.first()).toHaveText('Muscles');
    await expect(keys.last()).toHaveText('Body');
    await expect(picker.locator('[data-progress-lift]').nth(1)).toHaveAttribute('data-progress-lift', 'squat');
    for (const key of await keys.all()) expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(picker.locator('[data-progress-lift="bench_press"]')).toHaveAttribute('aria-pressed', 'true');

    // The lift: the heaviest in the last 3 months with its unit, the change since the first session in range.
    const lift = page.locator('[data-lift-card="bench_press"]');
    await expect(lift.locator('[data-lift-name]')).toHaveText('Bench Press', { timeout: 30_000 });
    await expect(lift.locator('[data-lift-top="heaviest"]')).toHaveText(/^200\s*lbs$/);
    await expect(lift.locator('[data-lift-change]')).toHaveText('+35 lbs'); // 200 now, 165 seven weeks ago
    await expect(lift.locator('[data-progress-range="3m"]')).toBeVisible();
    await expect(lift.locator('[data-lift-point]')).toHaveCount(9);
    await expect(lift.locator('[data-lift-point-best]')).toHaveCount(1);
    await expect(lift.locator('svg[aria-label*="9 sessions, latest 200 lbs"]')).toHaveCount(1);
    for (const key of await lift.locator('[data-progress-range-key]').all()) expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await lift.locator('[data-lift-point]').first().boundingBox())!.width).toBeGreaterThanOrEqual(44);
    expect(await fits(page)).toBe(true);

    // The range: the numbers follow it, and so does the address.
    await lift.locator('[data-progress-range-key="1m"]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&range=1m$/);
    await expect(lift.locator('[data-lift-point]')).toHaveCount(5);
    await expect(lift.locator('[data-lift-change]')).toHaveText('+20 lbs');
    await lift.locator('[data-progress-range-key="all"]').click();
    await expect(lift.locator('[data-lift-point]')).toHaveCount(10);
    await expect(lift.locator('[data-lift-change]')).toHaveText(`+${seed.benchGain} lbs`);
    await lift.locator('[data-progress-range-key="3m"]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress$/);

    // Then and now: the first and the latest session in range with a clip of this lift.
    const pair = page.locator('[data-then-and-now]');
    await expect(pair.locator('[data-then-now-clip="then"]')).toContainText('150 lbs');
    await expect(pair.locator('[data-then-now-clip="now"]')).toContainText('200 lbs');
    await expect.poll(() => pair.locator('img').evaluateAll(imgs => imgs.length === 2 && imgs.every(i => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0)), { timeout: 20_000 }).toBe(true);
    await shot(page, 'lift');

    // A chart point opens the workout it stands for; Back returns to the lift.
    await lift.locator('[data-lift-point-best]').click();
    await expect(page).toHaveURL(new RegExp(`view=calendar&session=${seed.clipWorkout}$`));
    await expect(page.locator('[data-timeline-session-page]')).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(lift.locator('[data-lift-top="heaviest"]')).toBeVisible({ timeout: 30_000 });

    // Another lift, in place; its address names it.
    await picker.locator('[data-progress-lift="deadlift"]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&lift=deadlift$/);
    await expect(page.locator('[data-lift-card="deadlift"] [data-lift-top="heaviest"]')).toHaveText(/^345\s*lbs$/, { timeout: 30_000 });
    // The same weight every time: no change pill.
    await expect(page.locator('[data-lift-card="deadlift"] [data-lift-change]')).toHaveCount(0);
    // A lift with no weight charts its reps.
    await picker.locator('[data-progress-lift="push_ups"]').click();
    await expect(page.locator('[data-lift-card="push_ups"] [data-lift-top="reps"]')).toHaveText(/^29\s*reps$/, { timeout: 30_000 });

    // ── Fitness tests: a tile each, the latest value; "All records" is the grid. ──
    const tests = page.locator('[data-training-tests]');
    await expect(tests.locator('[data-training-test="vertical_jump"]')).toContainText('25.5');
    await expect(tests.locator('[data-training-test="40_yard_dash"]')).toContainText('4.95');
    await tests.locator('[data-training-all-records]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&show=records$/);
    const records = page.locator('[data-training-records]');
    await expect(records.locator('[data-records-count]')).toHaveText('8 bests', { timeout: 30_000 }); // six lifts, two tests
    await expect(records.locator('[data-record-card="lift:deadlift"]')).toContainText('345 lbs');
    await expect(records.locator('[data-record-card="lift:bench_press"]')).toContainText('200 lbs');
    // The bench best was set in the workout with the clip: its card shows it.
    await expect(records.locator('[data-record-card="lift:bench_press"] [data-record-clip]')).toHaveCount(1, { timeout: 20_000 });
    await expect(records.locator('[data-record-card="lift:squat"] [data-record-clip]')).toHaveCount(0);
    // Three columns on a phone; six on a large screen.
    const cards = await records.locator('[data-record-card]').all();
    const tops = await Promise.all(cards.slice(0, 7).map(async c => Math.round((await c.boundingBox())!.y)));
    const perRow = phone ? 3 : 6;
    expect(tops[0]).toBe(tops[perRow - 1]);
    expect(tops[perRow]).toBeGreaterThan(tops[0]);
    expect(await fits(page)).toBe(true);
    await shot(page, 'records');
    await records.locator('[data-records-filter-key="tests"]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&show=records&filter=tests$/);
    await expect(records.locator('[data-record-card]')).toHaveCount(2);
    await records.locator('[data-records-filter-key="lifts"]').click();
    await expect(records.locator('[data-record-card]')).toHaveCount(6);
    await records.locator('[data-records-filter-key="month"]').click();
    await expect(page).toHaveURL(/&show=records&filter=month$/);
    // A refresh keeps the filter; a test's card opens the test's own window; a lift's card opens the lift.
    await page.reload();
    await expect(page.locator('[data-records-filter="month"]')).toBeVisible({ timeout: 40_000 });
    await page.locator('[data-records-filter-key="all"]').click();
    await page.locator('[data-record-card="test:vertical_jump"]').click();
    await expect(page.getByRole('dialog', { name: 'Vertical Jump' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Vertical Jump' }).getByRole('button', { name: 'Close' }).click();
    await page.locator('[data-record-card="lift:squat"]').click();
    await expect(page).toHaveURL(/\?tab=training&view=progress&lift=squat$/);
    await expect(page.locator('[data-lift-card="squat"]')).toBeVisible({ timeout: 30_000 });

    // Dark: the same screen in the dark theme.
    if (process.env.EA_SHOTS) {
      await page.goto('/athlete?tab=training&view=progress');
      await expect(lift.locator('[data-lift-top="heaviest"]')).toBeVisible({ timeout: 40_000 });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await shot(page, 'lift-dark');
      await page.goto('/athlete?tab=training&view=progress&show=records');
      await expect(page.locator('[data-record-card]').first()).toBeVisible({ timeout: 40_000 });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await shot(page, 'records-dark');
    }

    // ── A visitor: the lifts and Body, no Muscles key, no add, no pin; the same numbers. ──
    const their = await ctxV.newPage();
    await their.goto(`/athlete/${owner.id}?tab=training&view=progress`);
    const theirPicker = their.locator('[data-training-progress]');
    await expect(theirPicker.locator('[data-progress-lift]').first()).toHaveAttribute('data-progress-lift', 'bench_press', { timeout: 40_000 });
    await expect(theirPicker.locator('[data-training-progress-part="muscles"]')).toHaveCount(0);
    await expect(their.locator('[data-lift-card="bench_press"] [data-lift-top="heaviest"]')).toHaveText(/^200\s*lbs$/, { timeout: 30_000 });
    await expect(their.locator('[data-tested-max-add], [data-tested-max-add-any], [data-pin-toggle]')).toHaveCount(0);
    await expect(their.locator('[data-then-and-now]')).toBeVisible();
    await shot(their, 'visitor');
    await their.locator('[data-lift-point-best]').click();
    await expect(their.locator('[data-timeline-session-page]')).toBeVisible({ timeout: 30_000 });

    // Workouts private: the bests stand; no chart, no session, no clip, no date on a record.
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id)).error).toBeNull();
    await their.goto(`/athlete/${owner.id}?tab=training&view=progress&lift=bench_press`);
    await expect(their.locator('[data-exercise-best="heaviest"]')).toContainText('200 lbs', { timeout: 40_000 });
    await expect(their.locator('[data-lift-point], [data-then-and-now], [data-exercise-session], [data-progress-range]')).toHaveCount(0);
    await expect(their.locator('[data-exercise-sessions-hidden]')).toBeVisible();
    const noDates = (await (await ctxV.request.get(`/api/profile/${owner.id}/training/bests`)).json()) as { exercises: Array<{ bestAt: string | null; bestSession: string | null }> };
    expect(noDates.exercises.every(e => e.bestAt === null && e.bestSession === null)).toBe(true);
    expect(((await (await ctxV.request.get(`/api/profile/${owner.id}/training/clips?by=lift`)).json()) as { clips: unknown[]; hidden?: boolean })).toEqual({ clips: [], isOwner: false, hidden: true });

    // Bests private: said in the reader's words, and nothing of the lifts is drawn.
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: true, workouts: false } }).eq('id', owner.id)).error).toBeNull();
    await their.goto(`/athlete/${owner.id}?tab=training&view=progress`);
    await expect(their.locator('[data-training-private="records"]')).toHaveText('Maya keeps personal bests private', { timeout: 40_000 });
    await expect(their.locator('[data-progress-lift], [data-lift-card], [data-record-card]')).toHaveCount(0);
    await shot(their, 'visitor-private');
  } finally {
    await api.dispose();
    await ctx.close();
    await ctxV.close();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

test('Training → Progress on a phone: the picker, a lift over a range, a point opens the workout, Records @mobile', async ({ browser }) => {
  test.setTimeout(420_000);
  await progress(browser, true);
});

test('Training → Progress on a large screen', async ({ browser }) => {
  test.setTimeout(420_000);
  test.skip(test.info().project.use.isMobile === true, 'a large-screen check');
  await progress(browser, false);
});
