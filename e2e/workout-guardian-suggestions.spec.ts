import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, readErrorBody, E2E_BASE_URL } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// Weight suggestions for a supervised athlete (Tom, Dec 10 2026; migration
// 338): ONE switch in the family console's Controls, off by default. With it
// on the athlete is treated as an adult is — the calibration test is offered,
// and a pass turns suggestions on. A guardian who takes it back turns
// everything off at once. Only a full guardian can change it; the athlete
// cannot, and the quick sets leave it alone.
//
// Behind the family console's build-time flag (as family-console-v2.spec.ts):
//   NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2=1 npm run build

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

const unticked = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

test('a guardian allows weight suggestions: the switch in Controls, the athlete calibrates, taking it back turns them off @mobile', { tag: '@mobile' }, async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const child = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qasug${n}`, ageYears: 14 });
    await admin.from('profiles').update({ onboarded_at: new Date().toISOString() }).eq('id', child);
    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, viewport, baseURL: E2E_BASE_URL });
    let res = await parentCtx.request.post(`/api/guardian/athletes/${child}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await ctx.request.post('/api/auth/username-login', { data: { username: `qasug${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const settings = async () => (await (await ctx.request.get('/api/settings/training')).json()).settings;
    const controls = async () => (await parentCtx.request.get(`/api/guardian/athletes/${child}/controls`)).json();

    // ── Off by default: the athlete is held, and says so in words. ──
    expect((await controls()).weightSuggestions).toBe(false);
    expect(await settings()).toMatchObject({ supervised: true, suggestionsEnabled: false });
    res = await ctx.request.patch('/api/settings/training', { data: { suggestionsEnabled: true } });
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'supervised', error: 'Weight suggestions are off. A guardian can allow them in Controls.' });

    // ── The athlete cannot allow it themselves; a malformed or mixed change is refused. ──
    res = await ctx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { weightSuggestions: true } });
    expect([401, 403]).toContain(res.status());
    res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { weightSuggestions: 'yes' } });
    expect(res.status()).toBe(400);
    res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { weightSuggestions: true, preset: 'ready' } });
    expect(res.status()).toBe(400);
    expect((await controls()).weightSuggestions).toBe(false);

    // ── The guardian's Controls screen: one switch, off, said in words; on with one tap. ──
    const parentPage = await parentCtx.newPage();
    parentPage.setDefaultTimeout(20_000);
    await parentPage.goto(`/app/guardian/athlete/${child}`);
    const card = parentPage.locator('[data-family-weight-suggestions]');
    await expect(card).toHaveAttribute('data-family-weight-suggestions', 'off');
    await expect(card.locator('[data-family-weight-suggestions-line]')).toHaveText('Off. The app does not suggest weights to Maya.');
    const toggle = card.getByRole('switch', { name: 'Allow weight suggestions for Maya' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await expect(card).toHaveAttribute('data-family-weight-suggestions', 'on');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(card.locator('[data-family-weight-suggestions-line]')).toContainText('Allowed. Maya does a short test in a workout first');
    await expect.poll(async () => (await controls()).weightSuggestions).toBe(true);
    expect(await parentPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await card.screenshot({ path: `${process.env.EA_SHOTS}/guardian-suggestions-${testInfo.project.name}.png` });
    // In the safety feed, and it is not a level: the five rows and the quick set are as they were.
    const { data: audit } = await admin.from('safety_settings_audit').select('field, old_value, new_value, actor_id').eq('profile_id', child).eq('field', 'weight_suggestions');
    expect(audit).toEqual([{ field: 'weight_suggestions', old_value: 'off', new_value: 'on', actor_id: parent.id }]);
    expect((await controls()).controls).toMatchObject({ posts: 'together', chats_adults: 'together' });

    // ── The athlete is now as an adult: not held, still uncalibrated, and the calibration is offered. ──
    expect(await settings()).toMatchObject({ supervised: false, suggestionsEnabled: false, calibrated: false });
    res = await ctx.request.patch('/api/settings/training', { data: { suggestionsEnabled: true } });
    expect(res.status()).toBe(409);
    expect((await res.json()).reason).toBe('uncalibrated');
    res = await ctx.request.post('/api/workouts', { data: { mode: 'live' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const session = (await res.json()).session;
    res = await ctx.request.put(`/api/workouts/${session.id}/entries`, { data: { savedAt: savedAfter(session), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [unticked(1, 5, 100), unticked(2, 5, 100)] },
    ] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`/app/workout/${session.id}`);
    const bench = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) });
    await expect(bench).toBeVisible();
    await bench.locator('[data-exercise-menu]').click();
    await expect(page.locator('[data-menu-item="calibrate"]')).toBeVisible();
    await page.keyboard.press('Escape');
    // A passed calibration (the server scores it: 5 reps, 2 left, then 7) turns suggestions on.
    res = await ctx.request.patch('/api/settings/training', { data: { calibration: { sessionId: session.id, set1Reps: 5, rir: 2, set2Reps: 7 } } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect(await settings()).toMatchObject({ supervised: false, suggestionsEnabled: true, calibrated: true });

    // ── A quick set leaves the switch alone. ──
    res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { preset: 'close' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect((await controls()).weightSuggestions).toBe(true);
    expect(await settings()).toMatchObject({ suggestionsEnabled: true });

    // ── Taken back: off at once, whatever the athlete had; allowed again, it is as they left it. ──
    await parentPage.reload();
    await expect(card).toHaveAttribute('data-family-weight-suggestions', 'on');
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await expect(card).toHaveAttribute('data-family-weight-suggestions', 'off');
    await expect.poll(async () => (await settings()).supervised).toBe(true);
    expect(await settings()).toMatchObject({ supervised: true, suggestionsEnabled: false, calibrated: true });
    await page.reload();
    await expect(bench).toBeVisible();
    await bench.locator('[data-exercise-menu]').click();
    await expect(page.locator('[data-menu-item="muscles"]')).toBeVisible();
    await expect(page.locator('[data-menu-item="calibrate"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { weightSuggestions: true } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect(await settings()).toMatchObject({ supervised: false, suggestionsEnabled: true, calibrated: true });

    await page.close();
    await parentPage.close();
    await ctx.close();
    await parentCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
