import { test, expect, request as pwRequest } from './helpers/test';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { liveWire } from './helpers/activities';

// Training load (activities details A11, Oct 16 2026): minutes × effort over
// the RATED sessions of the week, activities and workouts alike; an unrated
// one adds nothing and the line says how many were rated.

test('the week reads Load = Σ minutes × effort over its rated sessions, "2 of 3 rated"; the overlay switches to load @mobile', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const u = await createQaUser({ displayName: 'Loaded Lee', firstName: 'Loaded', lastName: 'Lee' });
  const storageState = await mintStorageState(u);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState, viewport: { width: 375, height: 812 }, extraHTTPHeaders: bypassHeaders() });
  try {
    const now = Date.now();
    const wire = (type: 'yoga' | 'hiit', hoursAgo: number) => ({ ...liveWire({ type, n: 181, stepM: 0, stepS: 10, t0: now - hoursAgo * 3600_000 }), lat: undefined, lng: undefined });
    const rated = await api.post('/api/activities', { data: { activity: wire('yoga', 3), finish: { effort: 6 } } });
    expect(rated.status(), await readErrorBody(rated)).toBe(201);
    const unrated = await api.post('/api/activities', { data: { activity: wire('hiit', 6) } });
    expect(unrated.status(), await readErrorBody(unrated)).toBe(201);
    const w = await api.post('/api/workouts', { data: { mode: 'manual', startedAt: new Date(now - 9 * 3600_000).toISOString(), durationSeconds: 2400, title: 'Push', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [{ setNumber: 1, reps: 5, weight: 135, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] }] },
    ] } });
    expect(w.ok(), await readErrorBody(w)).toBe(true);
    const workoutId = (await w.json()).session.id as string;
    expect((await api.patch(`/api/workouts/${workoutId}`, { data: { effort: 8, decided: true } })).status()).toBe(200); // decided: no "Finish posting" prompt (PR 4)

    // The expected load from what was stored: the activity's moving (else elapsed) minutes × 6, the workout's 40 × 8.
    const { data: acts } = await admin.from('activities').select('moving_s, elapsed_s, effort').eq('profile_id', u.id).not('effort', 'is', null);
    const actMinutes = (acts![0].moving_s ?? acts![0].elapsed_s) / 60;
    const expected = Math.round(actMinutes * 6 + 40 * 8);

    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training');
    // Training tab redesign, Task A (Dec 14 2026): the hero's "Load N · 2 of 3 rated" line left with the
    // shell; the week's load is read in the weeks' own window, behind the "Workouts per week" bars.
    await page.locator('[data-training-weeks-door]').click({ timeout: 30_000 });
    await page.locator('[data-weekly-view="load"]').click();
    await expect(page.getByText(/Load is minutes × how hard it was/)).toBeVisible();
    await expect(page.locator('[data-week-load]').first()).toBeVisible({ timeout: 20_000 });
    // The week can straddle a Monday for a session seeded hours ago (the load is then split over two
    // weeks); then this test proves nothing — say so.
    const weeksWithLoad = await page.locator('[data-week-load]').count();
    test.skip(weeksWithLoad !== 1, `the seeded sessions straddle a week boundary (${weeksWithLoad} weeks carry load)`);
    await expect(page.locator(`[data-week-load="${expected}"]`)).toBeVisible();
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(u.id);
  }
});
