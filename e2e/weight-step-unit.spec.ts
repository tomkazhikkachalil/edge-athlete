import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, savedAfter, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// The weight step ("Smallest weight change") has a unit: the athlete's lifting
// unit (Dec 11 2026). It was a bare number applied to every set whatever its
// unit, and kept as the same number when the lifting unit changed.
//   - No lifting unit chosen: each option names both readings ("10 lb / 10 kg").
//   - A unit chosen: the options are in it.
//   - Changing the unit moves the step to the nearest step of the new unit
//     (10 lb → 5 kg), on the account, and the screen shows it.
//   - A set logged in the OTHER unit moves by that unit's default step: with a
//     10 kg step, a 100 lb set rated "5+ left" suggests 105 lb, not 100 lb.
// Its own account: suggestions need a passed calibration.

const unticked = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

async function weightStep(browser: Browser, phone: boolean) {
  const owner = await createQaUser({ displayName: 'Step Sam', firstName: 'Step', lastName: 'Sam' });
  const state = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: state, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), storageState: state, extraHTTPHeaders: bypassHeaders() });
  const sessions: string[] = [];
  const step = async () => (await (await api.get('/api/settings/training')).json()).settings.weightStep as number | null;
  const live = async (name: string) => {
    const res = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const s = (await res.json()).session;
    sessions.push(s.id);
    const put = await api.put(`/api/workouts/${s.id}/entries`, { data: { savedAt: savedAfter(s), exercises: [
      { name, exerciseKey: name === 'Squat' ? 'squat' : 'bench_press', category: 'strength', notes: null, sets: [unticked(1, 5, 100), unticked(2, 5, 100)] },
    ] } });
    expect(put.ok(), await readErrorBody(put)).toBe(true);
    return s.id as string;
  };
  try {
    // Suggestions on (a passed calibration), and a 10 step saved while no lifting unit is chosen.
    const cal = await live('Squat');
    let res = await api.patch('/api/settings/training', { data: { calibration: { sessionId: cal, set1Reps: 5, rir: 2, set2Reps: 7 } } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect((await api.delete(`/api/workouts/${cal}`)).ok()).toBe(true);
    res = await api.patch('/api/settings/training', { data: { weightStep: 10 } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);

    // ── Training settings, nothing chosen: every option names both readings. ──
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training');
    await expect(page.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 });
    await page.locator('[aria-label="Training settings"]:visible').first().click({ timeout: 15_000 });
    const unitSetting = page.locator('[data-lift-unit]');
    await expect(unitSetting).toHaveAttribute('data-lift-unit', 'unset', { timeout: 15_000 });
    const select = page.locator('[data-weight-step]');
    await expect(select).toHaveValue('10', { timeout: 15_000 });
    await expect(select.locator('option')).toHaveText(['Default (5 lb / 2.5 kg)', '1 lb / 1 kg', '2.5 lb / 2.5 kg', '5 lb / 5 kg', '10 lb / 10 kg']);

    // ── lb chosen first: the number is kept (it was read in each set's unit), the options are in lb. ──
    await unitSetting.locator('[data-lift-unit-key="lb"]').click();
    await expect(unitSetting).toHaveAttribute('data-lift-unit', 'lb');
    await expect(select.locator('option')).toHaveText(['Default (5 lb)', '1 lb', '2.5 lb', '5 lb', '10 lb']);
    await expect(select).toHaveValue('10');
    expect(await step()).toBe(10);

    // ── Changed to kg: 10 lb is 4.5 kg, so the step becomes 5 kg, on the account and on the screen. ──
    await unitSetting.locator('[data-lift-unit-key="kg"]').click();
    await expect(unitSetting).toHaveAttribute('data-lift-unit', 'kg');
    await expect.poll(step, { timeout: 15_000 }).toBe(5);
    await expect(select).toHaveValue('5', { timeout: 15_000 });
    await expect(select.locator('option')).toHaveText(['Default (2.5 kg)', '1 kg', '2.5 kg', '5 kg', '10 kg']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/weight-step-unit-settings-${test.info().project.name}.png`);

    // The athlete picks 10 kg: a big step, so the rule below is easy to see.
    await select.selectOption('10');
    await expect.poll(step, { timeout: 15_000 }).toBe(10);

    // ── A live workout with sets logged in lbs: the 10 kg step is not 10 lb. ──
    // 100 lb with 5+ left is 4 % up, 104 lb: by the lb default (5) that is 105 lb. By a "10" it would stay 100.
    const id = await live('Bench Press');
    // The editor learns the athlete's suggestion settings with its bests read: wait for it, or the tick is rated "off".
    const settingsRead = page.waitForResponse(r => new URL(r.url()).pathname === '/api/workouts/prs' && r.ok(), { timeout: 30_000 });
    await page.goto(`/app/workout/${id}`);
    const bench = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) });
    await expect(bench).toBeVisible({ timeout: 30_000 });
    await settingsRead;
    const ticks = bench.getByRole('button', { name: /^Mark set (complete|incomplete)$/ });
    await ticks.nth(0).click();
    const strip = bench.locator('[data-set-rir-strip]');
    await expect(strip).toBeVisible({ timeout: 15_000 });
    await strip.locator('[data-set-rir-key="5"]').click();
    await expect(bench.locator('[data-set-suggested]')).toHaveAttribute('data-set-suggested', '105', { timeout: 15_000 });
    await expect(bench.getByLabel('wt', { exact: true }).nth(1)).toHaveValue('105');
    await expect.poll(async () => {
      const sets = (await (await api.get(`/api/workouts/${id}`)).json()).session.exercises[0].sets as Array<Record<string, unknown>>;
      return JSON.stringify([Number(sets[1].weight), sets[1].weight_unit, Number(sets[1].suggested_weight)]);
    }, { timeout: 30_000 }).toBe(JSON.stringify([105, 'lbs', 105]));
    // The set that was logged is as it was typed.
    const first = ((await (await api.get(`/api/workouts/${id}`)).json()).session.exercises[0].sets as Array<Record<string, unknown>>)[0];
    expect([Number(first.weight), first.weight_unit]).toEqual([100, 'lbs']);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/weight-step-unit-live-${test.info().project.name}.png`);
  } finally {
    for (const id of sessions) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
  }
}

const NAME = 'The weight step is in the lifting unit: options name it, a unit change moves it, a set in the other unit moves by that unit\'s default';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await weightStep(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await weightStep(browser, true);
});
