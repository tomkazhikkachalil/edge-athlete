import { mkdirSync } from 'fs';
import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type Page } from './helpers/test';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { savedAfter, slideConfirm, tallShot } from './helpers/workouts';

// A picture tour of the gym workout (Dec 2026): every window from Create to
// the posted card, with the rest timer and the stopwatch in each of their
// states. It only runs when WORKOUT_SHOTS=<dir> is set — a normal run skips it:
//   WORKOUT_SHOTS=/some/dir npx playwright test workout-tour --project=mobile
//   WORKOUT_SHOTS=/some/dir npx playwright test workout-tour --project=desktop
// The phone half is taken at 375 px (the house floor), not the project's 390.

const SHOTS = process.env.WORKOUT_SHOTS;
const THEME = process.env.WORKOUT_THEME === 'dark' ? 'dark' : 'light';
/** WORKOUT_UNTIL=start stops the tour after that part (a quick look at one screen). */
const UNTIL = process.env.WORKOUT_UNTIL ?? '';
const set = (n: number, reps: number | null) => ({ setNumber: n, reps, weight: reps === null ? null : 100, weightUnit: reps === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

async function tour(page: Page, folder: string, api: APIRequestContext) {
  const dir = `${SHOTS}/${folder}`;
  mkdirSync(dir, { recursive: true });
  /** `quick` is for a state that passes in seconds (a rest phase, the 3-2-1). */
  const shot = async (name: string, opts: { quick?: boolean; full?: boolean } = {}) => {
    if (!opts.quick) {
      await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
      await page.waitForTimeout(600);
    }
    // A local dev server draws its own badge over the bottom-left corner: not part of the app.
    await page.evaluate(() => document.querySelectorAll('nextjs-portal').forEach(el => ((el as HTMLElement).style.display = 'none'))).catch(() => {});
    // A whole page is taken in a tall window, never stitched: `fullPage` lands
    // the fixed header and the bottom bar across the middle of the picture.
    if (opts.full) await tallShot(page, `${dir}/${name}.png`);
    else await page.screenshot({ path: `${dir}/${name}.png` });
  };
  /** A step the tour can live without: a miss is reported, the tour goes on. */
  const attempt = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { console.log(`[workout-tour] ${folder}: "${name}" not captured — ${(e as Error).message.split('\n')[0]}`); }
  };

  page.setDefaultTimeout(20_000); // a missed step fails in seconds, never the whole test's budget
  let workoutId = '';
  let postId: string | null = null;
  const title = `Push day ${Date.now().toString(36).slice(-4)}`;
  try {
    for (const s of (((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []) as Array<{ id: string }>)) await api.delete(`/api/workouts/${s.id}`);

    // ── A. The doors: the header's Create sheet, and Training's Start.
    await page.goto('/feed');
    await page.getByRole('button', { name: 'Create' }).first().click();
    await expect(page.locator('[data-create-workout]')).toBeVisible({ timeout: 20_000 });
    await shot('01-create-sheet');
    await page.keyboard.press('Escape');
    await page.goto('/athlete?tab=training');
    await expect(page.locator('[data-training-start]').first()).toBeVisible({ timeout: 20_000 });
    await shot('02-training-tab');

    // ── B. The Start chooser.
    await page.locator('[data-training-start]').first().click();
    const sheet = page.locator('[data-start-session-sheet]');
    await expect(sheet).toBeVisible();
    await shot('03-start-chooser');

    // ── C. The start screen.
    await sheet.locator('[data-create-workout]').click();
    await page.waitForURL('**/app/workout/start', { timeout: 20_000 });
    await expect(page.locator('[data-workout-start-screen]')).toBeVisible();
    await page.locator('[data-workout-start-title]').fill(title);
    await shot('04-start-screen');
    if (UNTIL === 'start') return;
    await slideConfirm(page.locator('[data-workout-start]'));
    await page.waitForURL(/\/app\/workout\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    workoutId = page.url().split('/').pop()!;

    // ── D. The live workout, empty; E. the exercise picker.
    await expect(page.locator('[data-workout-controls]')).toBeVisible({ timeout: 20_000 });
    await shot('05-live-empty');
    await page.getByRole('button', { name: 'Add Exercise' }).click();
    const search = page.getByPlaceholder('Search exercises…');
    await expect(search).toBeVisible();
    await shot('06-exercise-picker');
    await search.fill('bench');
    await shot('07-exercise-picker-search');

    // The exercises are seeded (a bench and a plank, three sets each) while the page is elsewhere.
    await page.goto('/feed');
    const session = (await (await api.get(`/api/workouts/${workoutId}`)).json()).session;
    const seeded = await api.put(`/api/workouts/${workoutId}/entries`, {
      data: { savedAt: savedAfter(session), exercises: [
        { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5), set(2, 5), set(3, 5)] },
        { name: 'Plank', exerciseKey: 'plank', category: 'strength', notes: null, sets: [set(1, null), set(2, null), set(3, null)] },
      ] },
    });
    expect(seeded.ok(), await readErrorBody(seeded)).toBe(true);

    // ── K. Getting back: the prompt, the pill, the start screen's banner.
    await attempt('reopen prompt', async () => {
      // The prompt asks once per app open (sessionStorage): forget it was shown, as a relaunch would.
      await page.evaluate(() => { try { sessionStorage.clear(); } catch { /* storage unavailable */ } });
      await page.goto('/feed');
      const later = page.locator('[data-reopen-later]');
      await later.waitFor({ state: 'visible', timeout: 8_000 });
      await shot('08-reopen-prompt');
      await later.click();
    });
    await attempt('resume pill', async () => {
      await expect(page.locator('[data-resume-pill-host]')).toBeVisible({ timeout: 10_000 });
      await shot('09-resume-pill');
    });
    await page.goto('/app/workout/start');
    await expect(page.locator(`[data-workout-start-in-progress="${workoutId}"]`)).toBeVisible({ timeout: 20_000 });
    await shot('10-start-screen-in-progress');

    // ── D + F. The live workout with its exercises; a set ticked; the menu.
    // A 7 s rest target on this device, so every colour passes in seconds.
    await page.addInitScript(() => { try { localStorage.setItem('ea:workout:rest-target:v1', '7'); } catch { /* storage unavailable */ } });
    await page.goto(`/app/workout/${workoutId}`);
    const restBtn = page.locator('[data-workout-rest]');
    await expect(restBtn).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-exercise-card]').first()).toBeVisible();
    await shot('11-live-workout');
    await shot('12-live-workout-whole-page', { full: true });
    const bench = page.locator('[data-exercise-card]').first().locator('..');
    await attempt('menu', async () => {
      await page.locator('[data-workout-menu]').click();
      await expect(page.getByText('Discard workout')).toBeVisible();
      await shot('13-workout-menu');
      await page.keyboard.press('Escape');
    });

    // ── G1. The rest timer: running → warning → reached → overdue → stopped by hand.
    await restBtn.click();
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'running');
    await page.waitForTimeout(700);
    await shot('14-rest-running', { quick: true });
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'warning', { timeout: 6_000 });
    await shot('15-rest-warning', { quick: true });
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'reached', { timeout: 8_000 });
    await page.waitForTimeout(400);
    await shot('16-rest-reached', { quick: true });
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'overdue', { timeout: 8_000 });
    await shot('17-rest-overdue', { quick: true });
    await restBtn.click();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'held');
    await shot('18-rest-stopped-kept-for-next-set');
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'idle');
    await shot('19-set-ticked-rest-recorded');

    // ── G2. The rest target panel: the wheels, then a saved preset.
    const target = page.locator('[data-workout-rest-target]');
    await target.click();
    await expect(page.locator('[data-workout-rest-target-open]')).toHaveAttribute('data-workout-rest-target-open', 'true');
    await shot('20-rest-target-panel');
    await page.locator('[data-workout-rest-custom-save]').click();
    await expect(page.locator('[data-workout-rest-target-open]')).toHaveAttribute('data-workout-rest-target-open', 'false');
    await target.click();
    await expect(page.locator('[data-workout-rest-target-open]')).toHaveAttribute('data-workout-rest-target-open', 'true');
    await shot('21-rest-target-panel-with-preset');
    await target.click();
    await attempt('close the rest panel', async () => {
      if ((await page.locator('[data-workout-rest-target-open]').getAttribute('data-workout-rest-target-open')) === 'true') await page.locator('[data-workout-stopwatch]').click();
    });

    // ── G3. The stopwatch: open, the 3-2-1, counting up, stopped, saved to the set.
    const sw = page.locator('[data-workout-stopwatch]');
    const swOpen = page.locator('[data-workout-stopwatch-open]');
    if ((await swOpen.getAttribute('data-workout-stopwatch-open')) !== 'true') await sw.click();
    await expect(swOpen).toHaveAttribute('data-workout-stopwatch-open', 'true');
    await expect(page.locator('[data-workout-stopwatch-target]')).toContainText('Plank · set 1');
    await shot('22-stopwatch-open');
    const swTime = page.locator('[data-workout-stopwatch-time]');
    const toggle = page.locator('[data-workout-stopwatch-toggle]');
    await toggle.click();
    await expect(swTime).toHaveAttribute('data-workout-stopwatch-leadin-left', /^[123]$/);
    await shot('23-stopwatch-3-2-1', { quick: true });
    await expect(swTime).toHaveAttribute('data-workout-stopwatch-leadin-left', '', { timeout: 6_000 });
    await page.waitForTimeout(3_200);
    await shot('24-stopwatch-counting-up', { quick: true });
    await toggle.click();
    await shot('25-stopwatch-stopped');
    // ── G4. "Save the time to": the set chooser.
    await attempt('set chooser', async () => {
      await page.locator('[data-workout-stopwatch-target]').click();
      const picker = page.locator('[data-workout-stopwatch-picker]');
      await expect(picker.locator('[data-workout-stopwatch-pick]')).toHaveCount(6);
      await shot('26-stopwatch-set-chooser');
      await picker.locator('[data-workout-stopwatch-pick]').nth(3).click(); // the plank's set 1
      await expect(page.locator('[data-workout-stopwatch-target]')).toContainText('Plank · set 1');
    });
    await page.locator('[data-workout-stopwatch-save]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[0].completed_at, { timeout: 15_000 }).toBeTruthy();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'running'); // a target is set: the save starts a rest
    await shot('27-stopwatch-saved-rest-started');

    // Count-down from 0:05, the 3-2-1 off: the wheels, counting down, stopped by itself.
    await page.locator('[data-workout-stopwatch-leadin]').click();
    await page.locator('[data-workout-stopwatch-mode-set="down"]').click();
    await expect(page.locator('[data-workout-stopwatch-mode]')).toHaveAttribute('data-workout-stopwatch-mode', 'down');
    await shot('28-stopwatch-count-down');
    await page.locator('[data-workout-stopwatch-target-time]').click();
    const wheels = page.locator('[data-workout-stopwatch-target-wheels]');
    await expect(wheels).toBeVisible();
    await wheels.getByRole('spinbutton', { name: 'Minutes' }).focus();
    await page.keyboard.press('ArrowUp'); // 1 → 0
    await wheels.getByRole('spinbutton', { name: 'Seconds' }).focus();
    await page.keyboard.press('ArrowDown'); // 0 → 5
    await expect(wheels.locator('[data-workout-stopwatch-target-set]')).toHaveText(/0:05/);
    await shot('29-stopwatch-count-down-wheels');
    await wheels.locator('[data-workout-stopwatch-target-set]').click();
    await expect(swTime).toHaveText('0:05');
    await toggle.click();
    await expect(swTime).toHaveText(/^0:0[1234]$/, { timeout: 3_000 });
    await shot('30-stopwatch-counting-down', { quick: true });
    await expect(sw).toHaveAttribute('data-workout-stopwatch', 'stopped', { timeout: 8_000 });
    await page.waitForTimeout(500);
    await shot('31-stopwatch-count-down-finished', { quick: true });
    await page.locator('[data-workout-stopwatch-save]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[1].duration_seconds, { timeout: 15_000 }).toBe(5);
    await page.locator('[data-workout-stopwatch-mode-set="up"]').click();
    if ((await swOpen.getAttribute('data-workout-stopwatch-open')) === 'true') await sw.click();
    await expect(swOpen).toHaveAttribute('data-workout-stopwatch-open', 'false');

    // The other two bench sets; each takes the rest that was running or kept.
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    await page.waitForTimeout(600);
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'idle');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('32-live-workout-sets-done', { full: true });

    // ── J. Discard asks first (and is cancelled here).
    await attempt('discard confirm', async () => {
      await page.locator('[data-workout-menu]').click();
      await page.getByText('Discard workout').click();
      await expect(page.getByText('Discard Workout')).toBeVisible();
      await shot('33-discard-confirm');
      await page.getByRole('button', { name: 'Keep it' }).click();
    });

    // ── H. Finish: the summary. I. The preview, then Post.
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.locator('[data-summary-rest]')).toBeVisible({ timeout: 20_000 });
    await shot('34-finish-summary', { full: true });
    await page.locator('[data-finish-continue]').click();
    await expect(page.locator('[data-finish-preview-card]')).toBeVisible({ timeout: 20_000 });
    await shot('35-preview-and-post', { full: true });
    await attempt('preview, only you', async () => {
      await page.locator('[data-feed-toggle="on"]').click();
      await shot('35b-preview-only-you', { full: true });
      await page.locator('[data-feed-toggle="off"]').click();
    });
    await slideConfirm(page.locator('[data-share-done="post"]'));
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.post_id, { timeout: 20_000 }).toBeTruthy();
    postId = (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.post_id as string;

    // ── L. Afterwards: the feed's card, its details, and Training's history.
    await attempt('feed card', async () => {
      await page.goto('/feed');
      const card = page.locator('[data-testid="post-card"]').filter({ hasText: title }).first();
      await expect(card).toBeVisible({ timeout: 20_000 });
      // The card alone: a whole-page picture repeats the sticky header across it.
      await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
      await card.screenshot({ path: `${dir}/36-feed-card.png` });
      await card.locator('[data-post-sets-toggle="closed"]').click();
      await expect(card.locator('[data-post-set-line]').first()).toBeVisible({ timeout: 20_000 });
      await card.screenshot({ path: `${dir}/37-feed-card-sets.png` });
      await card.locator('[data-post-set-line]').first().click();
      await page.waitForTimeout(1_500);
      await card.screenshot({ path: `${dir}/38-feed-card-sets-line-open.png` });
    });
    await attempt('training history', async () => {
      await page.goto('/athlete?tab=training&view=calendar');
      const row = page.getByText(title).first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      await row.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await shot('38b-training-history');
    });

    // ── M. A routine with weights (Dec 9 2026): its tile on the start screen, then the preview with two finished workouts.
    await attempt('routine preview', async () => {
      const doneAt = new Date().toISOString();
      const done = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: doneAt, media: [] });
      const plan = (reps: number, weight: number) => ({ reps, weight, weightUnit: 'lbs', durationSeconds: null });
      const made = await api.post('/api/workout-routines', { data: { name: 'Push day', weightsMode: 'weights', exercises: [
        { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: [plan(5, 100), plan(5, 100), plan(5, 100)] },
        { name: 'Overhead Press', exerciseKey: 'overhead_press', category: 'strength', notes: null, targetSets: 2, sets: [plan(8, 60), plan(8, 60)] },
      ] } });
      expect(made.ok(), await readErrorBody(made)).toBe(true);
      const routineId = (await made.json()).routine.id as string;
      const made2: string[] = [];
      try {
        for (const bench of [100, 105]) {
          const started = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
          expect(started.ok(), await readErrorBody(started)).toBe(true);
          const s = (await started.json()).session;
          made2.push(s.id);
          expect((await api.put(`/api/workouts/${s.id}/entries`, { data: { savedAt: savedAfter(s), exercises: [
            { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [done(1, 5, bench), done(2, 5, bench), done(3, 5, bench)] },
            { name: 'Overhead Press', exerciseKey: 'overhead_press', category: 'strength', notes: null, sets: [done(1, 8, 60), done(2, 8, 60)] },
          ] } })).ok()).toBe(true);
          expect((await api.patch(`/api/workouts/${s.id}`, { data: { finish: {}, decided: true } })).ok()).toBe(true);
        }
        await page.goto('/app/workout/start');
        await expect(page.locator('[data-workout-start-screen]')).toBeVisible();
        await expect(page.getByText('Push day', { exact: true }).first()).toBeVisible();
        await shot('39-start-screen-routine-tile');
        await page.goto(`/app/workout/routine/${routineId}`);
        await expect(page.locator('[data-routine-preview="ready"]')).toBeVisible({ timeout: 20_000 });
        await shot('40-routine-preview', { full: true });
        await page.getByRole('button', { name: /Bench Press/ }).first().click();
        await shot('41-routine-preview-row-open', { full: true });
      } finally {
        for (const id of made2) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
        await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
      }
    });
  } finally {
    if (postId) await api.delete(`/api/posts?postId=${postId}`).catch(() => undefined);
    if (workoutId) await api.delete(`/api/workouts/${workoutId}`).catch(() => undefined);
  }
}

/** The tour's own account, in the theme asked for (WORKOUT_THEME=dark | light): the shared QA accounts are pinned to light. */
async function themedTour(browser: Browser, folder: string, viewport: { width: number; height: number }) {
  const user = await createQaUser({ displayName: 'Tour Tess', firstName: 'Tour', lastName: 'Tess', themePrefs: { mode: THEME === 'dark' ? 'on' : 'off' } });
  const storageState = await mintStorageState(user);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState, viewport, extraHTTPHeaders: bypassHeaders() });
  try {
    const page = await ctx.newPage();
    await tour(page, `${folder}-${THEME}`, api);
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(user.id);
  }
}

test('workout tour, phone width: every window from Create to the posted card @mobile', { tag: '@mobile' }, async ({ browser }) => {
  test.skip(!SHOTS, 'WORKOUT_SHOTS is not set: the tour only runs to take pictures');
  test.setTimeout(480_000);
  await themedTour(browser, 'phone', { width: 375, height: 812 });
});

test('workout tour, large screen: every window from Create to the posted card', async ({ browser }) => {
  test.skip(!SHOTS, 'WORKOUT_SHOTS is not set: the tour only runs to take pictures');
  test.setTimeout(480_000);
  await themedTour(browser, 'desktop', { width: 1280, height: 800 });
});
