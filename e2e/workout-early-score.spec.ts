import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, savedAfter, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// A live workout reads the athlete's suggestion settings a moment after it
// opens (with its bests, GET /api/workouts/prs). A set ticked and rated BEFORE
// that read landed was rated with suggestions off, and stayed without a
// suggestion for good (Dec 12 2026). Now the screen remembers it and places the
// suggestion when the settings arrive, unless the athlete typed in the next set
// meanwhile (the typed value wins).
// The read is HELD here, so the order is certain. Its own account: suggestions
// need a passed calibration.

const unticked = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

/** Opens the workout with the settings read held; returns the Bench panel and the release. */
async function openHeld(page: Page, id: string) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/workouts/prs*', async route => {
    await gate;
    await route.continue();
  });
  const landed = page.waitForResponse(r => new URL(r.url()).pathname === '/api/workouts/prs' && r.ok(), { timeout: 60_000 });
  await page.goto(`/app/workout/${id}`);
  const bench = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) });
  await expect(bench).toBeVisible({ timeout: 30_000 });
  // Set 1: ticked and rated "5+ left" while the settings are still on their way.
  await bench.getByRole('button', { name: /^Mark set (complete|incomplete)$/ }).nth(0).click();
  const strip = bench.locator('[data-set-rir-strip]');
  await expect(strip).toBeVisible({ timeout: 15_000 });
  await strip.locator('[data-set-rir-key="5"]').click();
  await expect(strip).toBeHidden({ timeout: 15_000 });
  await expect(bench.locator('[data-set-suggested]')).toHaveCount(0);
  await expect(bench.getByLabel('wt', { exact: true }).nth(1)).toHaveValue('100');
  return { bench, release: async () => { release(); await landed; await page.unroute('**/api/workouts/prs*'); } };
}

async function earlyScore(browser: Browser, phone: boolean) {
  const owner = await createQaUser({ displayName: 'Quick Quinn', firstName: 'Quick', lastName: 'Quinn' });
  const state = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: state, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), storageState: state, extraHTTPHeaders: bypassHeaders() });
  const sessions: string[] = [];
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
  const storedSet = async (id: string, i: number) => ((await (await api.get(`/api/workouts/${id}`)).json()).session.exercises[0].sets as Array<Record<string, unknown>>)[i];
  try {
    // Suggestions on: a passed calibration.
    const cal = await live('Squat');
    const res = await api.patch('/api/settings/training', { data: { calibration: { sessionId: cal, set1Reps: 5, rir: 2, set2Reps: 7 } } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect((await api.delete(`/api/workouts/${cal}`)).ok()).toBe(true);

    // ── Scored early, nothing else touched: the suggestion appears when the settings land. ──
    const page = await ctx.newPage();
    const first = await live('Bench Press');
    const a = await openHeld(page, first);
    await a.release();
    // 100 lb with 5+ left is 4 % up: 105 lb.
    await expect(a.bench.locator('[data-set-suggested]')).toHaveAttribute('data-set-suggested', '105', { timeout: 15_000 });
    await expect(a.bench.getByLabel('wt', { exact: true }).nth(1)).toHaveValue('105');
    await expect.poll(async () => {
      const s = await storedSet(first, 1);
      return JSON.stringify([Number(s.weight), s.weight_unit, Number(s.suggested_weight)]);
    }, { timeout: 30_000 }).toBe(JSON.stringify([105, 'lbs', 105]));
    // The set that was logged is as it was typed, with its rating.
    const logged = await storedSet(first, 0);
    expect([Number(logged.weight), logged.weight_unit, Number(logged.rir)]).toEqual([100, 'lbs', 5]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/workout-early-score-${test.info().project.name}.png`);

    // ── Scored early, then the athlete typed the next set's weight: the typed value wins. ──
    // One live workout at a time: the first goes before the second starts.
    await page.goto('/athlete?tab=training');
    expect((await api.delete(`/api/workouts/${first}`)).ok()).toBe(true);
    const second = await live('Bench Press');
    const b = await openHeld(page, second);
    const wt = b.bench.getByLabel('wt', { exact: true }).nth(1);
    await wt.fill('110');
    await wt.blur();
    await b.release();
    await page.waitForTimeout(1_500);
    await expect(b.bench.locator('[data-set-suggested]')).toHaveCount(0);
    await expect(wt).toHaveValue('110');
    await expect.poll(async () => {
      const s = await storedSet(second, 1);
      return JSON.stringify([Number(s.weight), s.suggested_weight ?? null]);
    }, { timeout: 30_000 }).toBe(JSON.stringify([110, null]));
  } finally {
    for (const id of sessions) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
  }
}

const NAME = 'A set rated before the workout has read the suggestion settings gets its suggestion when they arrive; a weight typed meanwhile wins';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await earlyScore(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await earlyScore(browser, true);
});
