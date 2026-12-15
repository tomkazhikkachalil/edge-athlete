import sharp from 'sharp';
import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// Training tab redesign, Task F (Dec 15 2026): Progress → Goals and Progress → Body.
// Goals (stored: migration 343): add one for a lift on the plus and minus keys, its bar moves with the
// athlete's numbers, "Reached" at the target, three at a time, one per item, removed with a question.
// Body: one weigh-in is a point with its words, a second makes the line; "Weigh in" opens the existing
// entry; "Show weight on lift charts" is stored (345) and draws the dashed line on a lift's chart;
// progress photos (344) are added, opened and deleted by the athlete, and nobody else is answered:
// not a visitor, not a signed-out reader, and a supervised profile has none. Its own accounts.

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const set = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });
const dayKey = (daysAgo: number) => {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const mondayIso = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString();
};

async function bodyAndGoals(browser: Browser, phone: boolean) {
  const admin = adminClient();
  // EA_THEME=dark runs the same test on a dark account (for the pictures).
  const dark = process.env.EA_THEME === 'dark';
  const owner = await createQaUser({ displayName: 'Maya Goals', firstName: 'Maya', lastName: 'Goals', themePrefs: { mode: dark ? 'on' : 'off' } });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ownerState = await mintStorageState(owner);
  const visitorState = await mintStorageState(visitor);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const vApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const anon = await pwRequest.newContext({ baseURL: E2E_BASE_URL, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  for (const c of [ctx, ctxV]) c.setDefaultTimeout(30_000);
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/body-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}${dark ? '-dark' : ''}.png`);
  };
  const workout = async (title: string, daysAgo: number, bench: number) => {
    const made = await api.post('/api/workouts', {
      data: {
        mode: 'manual',
        title,
        startedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
        durationSeconds: 1800,
        exercises: [{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, bench - 5), set(2, 5, bench)] }],
      },
    });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    expect((await api.patch(`/api/workouts/${(await made.json()).session.id}`, { data: { decided: true } })).ok()).toBe(true);
  };
  const weighIn = async (daysAgo: number, display: number) => {
    const r = await api.post('/api/vitals/body-measurement', { data: { recorded_at: dayKey(daysAgo), height: null, weight: { display, unit: 'lbs' } } });
    expect(r.ok(), await readErrorBody(r)).toBe(true);
  };
  const goalsUrl = `/api/training/goals?profileId=${owner.id}&weekStart=${encodeURIComponent(mondayIso())}`;
  type Goal = { id: string; kind: string; itemRef: string | null; state: string; startValue: number; targetValue: number; current: number | null; unit: string };
  const goals = async () => ((await (await api.get(goalsUrl)).json()).goals ?? []) as Goal[];
  const photoIds: string[] = [];

  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();
    await workout('Heavy Monday', 20, 205);
    await weighIn(30, 180);

    // ── Goals, on the server: the athlete's own, never stored by a cache, nobody else's. ──
    const empty = await api.get(goalsUrl);
    expect(empty.headers()['cache-control']).toBe('private, no-store');
    const emptyBody = await empty.json();
    expect([emptyBody.goals.length, emptyBody.activeCount]).toEqual([0, 0]);
    expect(emptyBody.options.some((o: { kind: string; itemRef: string | null; current: number | null; unit: string }) => o.kind === 'lift' && o.itemRef === 'bench_press' && o.current === 205 && o.unit === 'lbs')).toBe(true);
    expect((await vApi.get(goalsUrl)).status()).toBe(404);
    expect((await anon.get(goalsUrl)).ok()).toBe(false);
    // A lift goes up: a target under today's best is refused, and nothing is stored.
    expect((await api.post('/api/training/goals', { data: { kind: 'lift', itemRef: 'bench_press', targetValue: 150 } })).status()).toBe(400);
    expect((await goals()).length).toBe(0);

    // ── The Body view with one weigh-in: a single point and its words. ──
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training&view=progress&show=body');
    const body = page.locator('[data-training-body="owner"]');
    await expect(body.locator('[data-body-weight="point"]')).toBeVisible();
    await expect(body.locator('[data-body-weight-latest]')).toHaveText('180 lbs');
    await expect(body.locator('[data-body-weight-next]')).toHaveText('Your line starts with the next weigh in');
    await expect(body.locator('[data-body-weight-change]')).toHaveCount(0);
    await expect(body.locator('[data-body-tile]')).toHaveCount(3);
    expect(await fits(page)).toBe(true);
    await shot(page, 'one-weigh-in');

    // "Weigh in" opens the existing entry (the Training settings window).
    await body.locator('[data-body-weigh-in]').click();
    await expect(page.getByText('Training settings', { exact: true }).first()).toBeVisible();

    // ── A goal for the lift, from the card: one step past today, moved on the keys. ──
    await page.goto('/athlete?tab=training&view=progress');
    const card = page.locator('[data-training-goals]');
    await expect(card).toHaveAttribute('data-training-goals', '0');
    await expect(card.locator('[data-goals-empty]')).toHaveText('No goal yet');
    await card.locator('[data-goal-add]').click();
    const fresh = page.locator('[data-goal-new]');
    await expect(fresh).toHaveAttribute('data-goal-new', 'lift');
    await fresh.locator('[data-goal-item]').selectOption({ label: 'Bench Press' });
    await expect(fresh.locator('[data-goal-new-target]')).toHaveText('210 lbs');
    await expect(fresh.locator('[data-goal-new-now]')).toHaveText('Now 205 lbs');
    await fresh.locator('[data-goal-target-up]').click();
    await expect(fresh.locator('[data-goal-new-target]')).toHaveText('215 lbs');
    await fresh.locator('[data-goal-target-down]').click();
    await expect(fresh.locator('[data-goal-new-target]')).toHaveText('210 lbs');
    // Down to today's best: the reason is on the screen and Save is off.
    await fresh.locator('[data-goal-target-down]').click();
    await expect(fresh.locator('[data-goal-save]')).toBeDisabled();
    await expect(fresh.locator('[data-goal-new-error]')).toBeVisible();
    await fresh.locator('[data-goal-target-up]').click();
    for (const key of await fresh.locator('button').all()) {
      const box = await key.boundingBox();
      if (box) expect(Math.min(box.width, box.height), await key.getAttribute('aria-label') ?? await key.innerText()).toBeGreaterThanOrEqual(44);
    }
    expect(await fits(page)).toBe(true);
    await shot(page, 'new-goal');
    await fresh.locator('[data-goal-save]').click();
    const bench = card.locator('[data-goal-kind="lift"]');
    await expect(bench).toHaveAttribute('data-goal-state', 'active');
    await expect(bench.locator('[data-goal-title]')).toHaveText('Bench Press');
    await expect(bench.locator('[data-goal-target]')).toHaveText('210 lbs');
    await expect(bench.locator('[data-goal-status]')).toHaveText('5 lbs to go');
    await expect(bench.locator('[data-goal-bar]')).toHaveAttribute('data-goal-bar', '0');
    // Stored: the start is the server's (today's best), one goal per item.
    const stored = (await goals()).find(g => g.kind === 'lift')!;
    expect([stored.itemRef, stored.startValue, stored.targetValue, stored.current, stored.unit, stored.state]).toEqual(['bench_press', 205, 210, 205, 'lbs', 'active']);
    expect((await api.post('/api/training/goals', { data: { kind: 'lift', itemRef: 'bench_press', targetValue: 250 } })).status()).toBe(409);

    // ── Body weight: 180 → 170, and a second weigh-in at 175 is half way. Three goals is the most. ──
    expect((await api.post('/api/training/goals', { data: { kind: 'body_weight', targetValue: 170 } })).ok()).toBe(true);
    expect((await api.post('/api/training/goals', { data: { kind: 'workouts_per_week', targetValue: 5, weekStart: mondayIso() } })).ok()).toBe(true);
    expect((await api.post('/api/training/goals', { data: { kind: 'test', itemRef: 'mile_run', targetValue: 360 } })).ok()).toBe(false);
    await weighIn(0, 175);
    await workout('Heavy Tuesday', 0, 210);
    await page.reload();
    await expect(card).toHaveAttribute('data-training-goals', '3');
    const weight = card.locator('[data-goal-kind="body_weight"]');
    await expect(weight.locator('[data-goal-title]')).toHaveText('Body weight');
    await expect(weight.locator('[data-goal-bar]')).toHaveAttribute('data-goal-bar', '50');
    await expect(weight.locator('[data-goal-status]')).toHaveText('5 lbs to go');
    await expect(weight.locator('[data-goal-now]')).toHaveText('Now 175 lbs');
    // The lift reached its target with today's workout.
    await expect(bench).toHaveAttribute('data-goal-state', 'reached');
    await expect(bench.locator('[data-goal-status]')).toHaveText('Reached');
    await expect(bench.locator('[data-goal-bar]')).toHaveAttribute('data-goal-bar', '100');
    expect((await goals()).find(g => g.kind === 'lift')!.state).toBe('reached');
    const week = card.locator('[data-goal-kind="workouts_per_week"]');
    await expect(week.locator('[data-goal-target]')).toHaveText('5 workouts');
    await expect(week.locator('[data-goal-bar]')).toHaveAttribute('data-goal-bar', '20');
    expect(await fits(page)).toBe(true);
    await shot(page, 'goals');

    // Removing asks first; the workouts and weigh-ins stay.
    await week.locator('[data-goal-remove]').click();
    await page.getByRole('button', { name: 'Keep it', exact: true }).click();
    await expect(card).toHaveAttribute('data-training-goals', '3');
    await week.locator('[data-goal-remove]').click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(card).toHaveAttribute('data-training-goals', '2');
    expect((await goals()).some(g => g.kind === 'workouts_per_week')).toBe(false);
    // Another account cannot remove one.
    expect((await vApi.delete(`/api/training/goals/${stored.id}`)).ok()).toBe(false);
    expect((await goals()).some(g => g.id === stored.id)).toBe(true);

    // ── Body with two weigh-ins: a line, and the change. ──
    await page.goto('/athlete?tab=training&view=progress&show=body');
    await expect(body.locator('[data-body-weight="line"]')).toBeVisible();
    await expect(body.locator('[data-body-weight-latest]')).toHaveText('175 lbs');
    await expect(body.locator('[data-body-weight-change]')).toHaveText('Down 5 lbs');
    await expect(body.locator('[data-body-weight-next]')).toHaveCount(0);

    // ── Show weight on lift charts: stored, and drawn dashed on the lift. ──
    const chartsCard = body.locator('[data-body-weight-on-charts]');
    await expect(chartsCard).toHaveAttribute('data-body-weight-on-charts', 'off');
    await body.locator('[data-body-weight-on-charts-switch]').click();
    await expect(chartsCard).toHaveAttribute('data-body-weight-on-charts', 'on');
    await expect.poll(async () => (await (await api.get('/api/settings/training')).json()).settings?.weightOnCharts).toBe(true);
    await page.reload();
    await expect(chartsCard).toHaveAttribute('data-body-weight-on-charts', 'on');

    // ── Progress photos: the athlete adds one, opens it, and it is theirs alone. ──
    const photos = body.locator('[data-progress-photos]');
    await expect(photos).toHaveAttribute('data-progress-photos', '0');
    await expect(photos.locator('[data-photos-only-you]')).toHaveText('Only you');
    const jpeg = await sharp({ create: { width: 120, height: 160, channels: 3, background: '#7c3aed' } }).jpeg().toBuffer();
    await photos.locator('[data-progress-photo-input]').setInputFiles({ name: 'front.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await expect(photos).toHaveAttribute('data-progress-photos', '1', { timeout: 60_000 });
    const listed = await api.get('/api/training/photos');
    expect(listed.headers()['cache-control']).toBe('private, no-store');
    const listedBody = await listed.json();
    expect(listedBody.supervised).toBe(false);
    expect(listedBody.photos.length).toBe(1);
    const photo = listedBody.photos[0] as { id: string; takenOn: string; url: string };
    photoIds.push(photo.id);
    expect(photo.takenOn).toBe(dayKey(0));
    expect(JSON.stringify(listedBody)).not.toMatch(/progress\/|storage|supabase/);
    const tile = photos.locator(`[data-progress-photo="${photo.id}"]`);
    await expect.poll(() => tile.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await tile.click();
    await expect(photos.locator(`[data-progress-photo-open="${photo.id}"]`)).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, 'two-weigh-ins');

    // The file: the athlete's session only.
    const file = await api.get(photo.url);
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toMatch(/^image\//);
    expect(file.headers()['cache-control']).toBe('private, no-store');
    expect((await vApi.get(photo.url)).status()).toBe(404);
    expect((await anon.get(photo.url)).ok()).toBe(false);
    expect((await vApi.delete(`/api/training/photos/${photo.id}`)).ok()).toBe(false);
    // Another account's list is its own (empty), whatever it asks for.
    expect((await (await vApi.get(`/api/training/photos?profileId=${owner.id}`)).json()).photos).toEqual([]);
    // A path that is not the caller's own upload is refused.
    expect((await vApi.post('/api/training/photos', { data: { path: `progress/${owner.id}/x.jpg`, takenOn: dayKey(0) } })).ok()).toBe(false);
    expect((await api.post('/api/training/photos', { data: { path: `incoming/${visitor.id}/x.jpg`, takenOn: dayKey(0) } })).ok()).toBe(false);

    // ── The dashed body-weight line on the lift's chart (two sessions, a weigh-in before each). ──
    await page.goto('/athlete?tab=training&view=progress&lift=bench_press');
    await expect(page.locator('[data-lift-chart-weight]')).toHaveCount(1);
    await expect(page.locator('[data-lift-weight-key]')).toHaveText('Body weight, 175 lbs now');
    expect(await fits(page)).toBe(true);
    await shot(page, 'lift-with-weight');

    // ── A visitor: the tiles the server sent, and none of the rest. ──
    const pageV = await ctxV.newPage();
    await pageV.goto(`/athlete/${owner.id}?tab=training&view=progress&show=body`);
    const bodyV = pageV.locator('[data-training-body="visitor"]');
    await expect(bodyV).toBeVisible();
    for (const hook of ['[data-body-weight]', '[data-body-weigh-in]', '[data-progress-photos]', '[data-body-weight-on-charts]', '[data-body-history]']) await expect(pageV.locator(hook), hook).toHaveCount(0);
    await pageV.goto(`/athlete/${owner.id}?tab=training&view=progress&lift=bench_press`);
    await expect(pageV.locator('[data-training-progress]').first()).toBeVisible();
    await expect(pageV.locator('[data-training-tests]')).toBeVisible();
    for (const hook of ['[data-training-goals]', '[data-lift-chart-weight]', '[data-lift-weight-key]', '[data-training-test-add]']) await expect(pageV.locator(hook), hook).toHaveCount(0);
    expect(await fits(pageV)).toBe(true);
    await shot(pageV, 'visitor');

    // ── Delete asks first and is a real delete: the row and the file. ──
    await page.goto('/athlete?tab=training&view=progress&show=body');
    await photos.locator(`[data-progress-photo="${photo.id}"]`).click();
    await photos.locator('[data-progress-photo-delete]').click();
    await page.getByRole('button', { name: 'Keep it', exact: true }).click();
    await expect(photos).toHaveAttribute('data-progress-photos', '1');
    await photos.locator('[data-progress-photo-delete]').click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(photos).toHaveAttribute('data-progress-photos', '0');
    expect((await api.get(photo.url)).status()).toBe(404);
    expect((await admin.from('progress_photos').select('id').eq('profile_id', owner.id)).data).toEqual([]);
    photoIds.length = 0;

    // ── A supervised profile has no progress photos: the list says so and an upload is refused. ──
    expect((await admin.from('profiles').update({ supervision_state: 'supervised' }).eq('id', visitor.id)).error).toBeNull();
    const supervised = await (await vApi.get('/api/training/photos')).json();
    expect([supervised.supervised, supervised.photos]).toEqual([true, []]);
    expect((await vApi.post('/api/training/photos', { data: { path: `incoming/${visitor.id}/x.jpg`, takenOn: dayKey(0) } })).status()).toBe(403);
  } finally {
    for (const id of photoIds) await api.delete(`/api/training/photos/${id}`).catch(() => undefined);
    await ctx.close();
    await ctxV.close();
    await api.dispose();
    await vApi.dispose();
    await anon.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training → Goals and Body: a goal is added, moves and is reached; one weigh-in is a point, two a line; weight on lift charts; progress photos are the athlete\'s alone';

test(NAME, async ({ browser }) => {
  test.setTimeout(300_000);
  await bodyAndGoals(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(300_000);
  await bodyAndGoals(browser, true);
});
