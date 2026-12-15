import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// One lifting unit (Tom, Dec 10 2026; migration 340). An athlete who logged in
// lbs chooses kg in Training settings: the week's volume, the Exercises list,
// the exercise page, History and a workout started from a routine all read in
// kg; nothing stored is rewritten; a visitor who chose nothing still reads lbs.
// Its own accounts.

const bench = { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [1, 2, 3].map(n => ({ setNumber: n, reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] })) };
const planned = (reps: number, weight: number) => ({ reps, weight, weightUnit: 'lbs', durationSeconds: null });

async function liftUnit(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const owner = await createQaUser({ displayName: 'Kilo Kai', firstName: 'Kilo', lastName: 'Kai' });
  const visitor = await createQaUser({ displayName: 'Visitor Vee', firstName: 'Visitor', lastName: 'Vee' });
  const ownerState = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  const shot = async (page: import('@playwright/test').Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/lift-unit-${name}-${test.info().project.name}.png`);
  };
  let routineId = '';
  let liveId = '';
  try {
    expect((await admin.from('profiles').update({ visibility: 'public' }).eq('id', owner.id)).error).toBeNull();
    // One workout today: 3 × 5 × 100 lbs = 1,500 lbs = 680 kg.
    const made = await api.post('/api/workouts', { data: { mode: 'manual', title: 'QA unit day', startedAt: new Date(Date.now() - 3_600_000).toISOString(), durationSeconds: 1800, exercises: [bench] } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    const workoutId = (await made.json()).session.id as string;
    expect((await api.patch(`/api/workouts/${workoutId}`, { data: { decided: true } })).ok()).toBe(true);

    // ── Nothing chosen: lbs, as logged. ──
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training');
    await expect(page.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 });
    // (Training tab redesign, Task A, Dec 14 2026: the Overview shows the strongest lift; the week's
    // volume is in the weeks' own window, behind the "Workouts per week" bars.)
    const strong = page.locator('[data-strong-lift="bench_press"]');
    await expect(strong).toContainText('100 lbs', { timeout: 20_000 });
    await page.locator('[data-training-weeks-door]').click();
    await expect(page.getByText('1,500 lbs').first()).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press('Escape');

    // ── Choose kg in Training settings: saved as chosen. ──
    await page.locator('[aria-label="Training settings"]:visible').first().click({ timeout: 15_000 });
    const setting = page.locator('[data-lift-unit]');
    await expect(setting).toHaveAttribute('data-lift-unit', 'unset', { timeout: 15_000 });
    await setting.locator('[data-lift-unit-key="kg"]').click();
    await expect(setting).toHaveAttribute('data-lift-unit', 'kg');
    await expect(setting.locator('[data-lift-unit-key="kg"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(setting.locator('[data-lift-unit-line]')).toContainText('reads in kg');
    await expect.poll(async () => (await admin.from('profiles').select('lift_unit').eq('id', owner.id).single()).data?.lift_unit, { timeout: 15_000 }).toBe('kg');
    if (process.env.EA_SHOTS) await setting.screenshot({ path: `${process.env.EA_SHOTS}/lift-unit-setting-${test.info().project.name}.png` });
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(setting).toHaveCount(0);

    // ── The Overview: the strongest lift in kg, no lbs left; the week's volume in kg in its window. ──
    await expect(strong).toContainText('45.4 kg', { timeout: 15_000 });
    await expect(strong).not.toContainText('lbs');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, 'overview');
    await page.locator('[data-training-weeks-door]').click();
    await expect(page.getByText('680 kg').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('1,500 lbs')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // ── Progress: the best and the exercise page in kg (100 lbs is 45.4 kg). ──
    await page.goto('/athlete?tab=training&view=progress&show=records');
    const row = page.locator('[data-record-card="lift:bench_press"]');
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText('kg');
    await expect(row).not.toContainText('lbs');
    await row.click();
    // The lift's large number carries the unit too.
    await expect(page.locator('[data-lift-top="heaviest"]')).toHaveText(/45\.4\s*kg/, { timeout: 20_000 });
    await expect(page.locator('[data-exercise-best="heaviest"]')).toContainText('45.4 kg', { timeout: 20_000 });
    await expect(page.locator('[data-exercise-session]').first()).toContainText('5 reps × 45.4 kg');
    await expect(page.locator('[data-exercise-session]').first()).not.toContainText('lbs');
    await shot(page, 'exercise');
    await page.keyboard.press('Escape');

    // ── The choice is the account's: a reload keeps it, and the stored sets are untouched. ──
    await page.goto('/athlete?tab=training');
    await expect(page.locator('[data-strong-lift="bench_press"]')).toContainText('45.4 kg', { timeout: 40_000 });
    const stored = await admin.from('workout_sets').select('weight, weight_unit').eq('profile_id', owner.id);
    expect(stored.error, stored.error?.message).toBeNull();
    expect((stored.data ?? []).map(s => [Number(s.weight), s.weight_unit])).toEqual([[100, 'lbs'], [100, 'lbs'], [100, 'lbs']]);

    // ── A workout started from a routine saved in lbs starts in kg, on a weight that can be loaded:
    //    225 lbs is 102.06 kg → 102.5 kg (the 2.5 kg step). ──
    const routine = await api.post('/api/workout-routines', { data: { name: `QA unit ${Date.now()}`, weightsMode: 'weights', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 2, sets: [planned(5, 225), planned(5, 225)] },
    ] } });
    expect(routine.ok(), await readErrorBody(routine)).toBe(true);
    routineId = (await routine.json()).routine.id;
    const started = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const live = (await started.json()).session;
    liveId = live.id;
    expect(live.exercises[0].sets.map((s: { weight: number; weight_unit: string }) => [Number(s.weight), s.weight_unit])).toEqual([[102.5, 'kg'], [102.5, 'kg']]);
    await page.goto(`/app/workout/${liveId}`);
    await expect(page.getByLabel('wt', { exact: true }).first()).toHaveValue('102.5', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Toggle weight unit' }).first()).toHaveText('kg');
    await shot(page, 'live');

    // ── A visitor who chose nothing reads this athlete as logged: lbs. And never receives the choice. ──
    const v = await ctxV.newPage();
    await v.goto(`/athlete/${owner.id}?tab=training`);
    await expect(v.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 });
    await expect(v.locator('[data-strong-lift="bench_press"]')).toContainText('100 lbs', { timeout: 20_000 });
    const seen = await ctxV.request.get(`/api/profile?id=${owner.id}`);
    expect(seen.ok(), await readErrorBody(seen)).toBe(true);
    expect(await seen.text()).not.toContain('lift_unit');

    // ── Junk is refused; the setting can go back to lb. ──
    expect((await api.patch('/api/settings/units', { data: { liftUnit: 'stone' } })).status()).toBe(400);
    expect((await api.patch('/api/settings/units', { data: { liftUnit: 'lb' } })).ok()).toBe(true);
    expect((await admin.from('profiles').select('lift_unit').eq('id', owner.id).single()).data?.lift_unit).toBe('lb');
  } finally {
    if (liveId) await api.delete(`/api/workouts/${liveId}`).catch(() => undefined);
    if (routineId) await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
    await ctx.close();
    await ctxV.close();
    await api.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Lifting unit: kg chosen in Training settings drives the volume, the bests, the exercise page and a routine start; stored sets are kept';

test(NAME, async ({ browser }) => {
  test.setTimeout(300_000);
  await liftUnit(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(300_000);
  await liftUnit(browser, true);
});
