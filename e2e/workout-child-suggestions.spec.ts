import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, mintStorageState, readErrorBody, E2E_BASE_URL } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// Gym redesign Task D (Dec 9 2026): a supervised child never gets weight
// suggestions. The settings read says "supervised", turning them on and the
// calibration are refused by the server, a row that says "on" still reads as
// off, and the live screen offers no "Calibrate" and never fills a well.

const unticked = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

test('a supervised child gets no weight suggestions: settings, calibration, the live screen @mobile', { tag: '@mobile' }, async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const child = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qagym${n}`, ageYears: 14 });
    await admin.from('profiles').update({ onboarded_at: new Date().toISOString() }).eq('id', child);
    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    let res = await parentCtx.request.post(`/api/guardian/athletes/${child}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await ctx.request.post('/api/auth/username-login', { data: { username: `qagym${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const settings = async () => (await (await ctx.request.get('/api/settings/training')).json()).settings;

    // The read says supervised, and off.
    expect(await settings()).toMatchObject({ supervised: true, suggestionsEnabled: false, calibrated: false });
    // Turning them on is refused, with the reason.
    res = await ctx.request.patch('/api/settings/training', { data: { suggestionsEnabled: true } });
    expect(res.status()).toBe(409);
    expect((await res.json()).reason).toBe('supervised');

    // A live workout of her own: Bench Press, two sets waiting.
    res = await ctx.request.post('/api/workouts', { data: { mode: 'live' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const session = (await res.json()).session;
    res = await ctx.request.put(`/api/workouts/${session.id}/entries`, { data: { savedAt: savedAfter(session), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [unticked(1, 5, 100), unticked(2, 5, 100)] },
    ] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);

    // The calibration is refused for her own workout.
    res = await ctx.request.patch('/api/settings/training', { data: { calibration: { sessionId: session.id, set1Reps: 5, rir: 2, set2Reps: 7 } } });
    expect(res.status()).toBe(403);
    // A row that says "on and calibrated" (it can only be written by the server) still reads as off.
    const { error: rowError } = await admin.from('training_settings').upsert({ profile_id: child, suggestions_enabled: true, rir_calibrated: true }, { onConflict: 'profile_id' });
    expect(rowError).toBeNull();
    expect(await settings()).toMatchObject({ supervised: true, suggestionsEnabled: false });
    // Starting from "Suggested" needs a routine; the fill itself is pinned by the unit test (workout-live-rules).

    // The live screen: no "Calibrate" in the lift's menu, and a rated set fills nothing.
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`/app/workout/${session.id}`);
    const bench = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) });
    await expect(bench).toBeVisible();
    await bench.locator('[data-exercise-menu]').click();
    await expect(page.locator('[data-menu-item="muscles"]')).toBeVisible();
    await expect(page.locator('[data-menu-item="calibrate"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    const strip = bench.locator('[data-set-rir-strip]');
    await expect(strip).toBeVisible();
    await strip.locator('[data-set-rir-key="5"]').click();
    await expect(bench.locator('[data-set-rir="5"]')).toBeVisible();
    await expect(bench.locator('[data-set-suggested]')).toHaveCount(0);
    await expect(bench.locator('[data-set-note="suggested"]')).toHaveCount(0);
    await expect(bench.getByLabel('wt', { exact: true }).nth(1)).toHaveValue('100');
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/d-child-${testInfo.project.name}.png` });
    // The rating is saved; nothing was suggested on the server's copy either.
    await expect.poll(async () => {
      const s = (await (await ctx.request.get(`/api/workouts/${session.id}`)).json()).session;
      const sets = s.exercises[0].sets as Array<Record<string, unknown>>;
      return JSON.stringify([sets[0].rir, sets[1].suggested_weight ?? null]);
    }, { timeout: 30_000 }).toBe(JSON.stringify([5, null]));

    await page.close();
    await ctx.close();
    await parentCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
