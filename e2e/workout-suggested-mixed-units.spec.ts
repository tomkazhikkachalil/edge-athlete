import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, savedAfter, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// "Suggested" on a routine whose last workout has lb AND kg sets in one
// exercise (Dec 11 2026). The warm-up cutoff (a set under 70 % of the rated
// one keeps its weight) compared the raw numbers: a 95 lb warm up under a
// 100 kg rated set read as 95 >= 70 and was raised to the suggested 105 kg.
// Both sides are now compared in pounds. Nothing stored is rewritten: the
// workout it read and the saved routine are exactly as they were.
// Its own account: suggestions need a passed calibration.

type Sent = { setNumber: number; reps: number; weight: number; weightUnit: 'lbs' | 'kg'; rir?: number };
const done = '2026-12-01T10:00:00.000Z';
const logged = (s: Sent) => ({ durationSeconds: null, distance: null, distanceUnit: null, completedAt: done, media: [], ...s });
const unticked = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });
const planned = (reps: number, weight: number, weightUnit: 'lbs' | 'kg') => ({ reps, weight, weightUnit, durationSeconds: null });
type StoredSet = { reps: number | null; weight: number | string | null; weight_unit: string | null };
const stored = (sets: StoredSet[]) => sets.map(s => [s.reps, Number(s.weight), s.weight_unit]);

async function mixedUnits(browser: Browser, phone: boolean) {
  const owner = await createQaUser({ displayName: 'Mixed Mo', firstName: 'Mixed', lastName: 'Mo' });
  const state = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: state, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), storageState: state, extraHTTPHeaders: bypassHeaders() });
  const sessions: string[] = [];
  let routineId = '';
  try {
    // Suggestions on: a passed calibration (the server scores it).
    let res = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const cal = (await res.json()).session;
    res = await api.put(`/api/workouts/${cal.id}/entries`, { data: { savedAt: savedAfter(cal), exercises: [
      { name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, sets: [unticked(1, 5, 100), unticked(2, 5, 100)] },
    ] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    res = await api.patch('/api/settings/training', { data: { calibration: { sessionId: cal.id, set1Reps: 5, rir: 2, set2Reps: 7 } } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect((await (await api.get('/api/settings/training')).json()).settings).toMatchObject({ suggestionsEnabled: true, calibrated: true });
    expect((await api.delete(`/api/workouts/${cal.id}`)).ok()).toBe(true);

    // The routine, saved with weights in both units: a 95 lb warm up, then 100 kg.
    const saved = [planned(8, 95, 'lbs'), planned(5, 100, 'kg'), planned(5, 100, 'kg')];
    res = await api.post('/api/workout-routines', { data: { name: `QA mixed units ${Date.now()}`, weightsMode: 'weights', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 3, sets: saved },
    ] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    routineId = (await res.json()).routine.id;

    // One finished workout from it: the same sets, the last one rated "5+ left".
    res = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const first = (await res.json()).session;
    sessions.push(first.id);
    res = await api.put(`/api/workouts/${first.id}/entries`, { data: { savedAt: savedAfter(first), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [
        logged({ setNumber: 1, reps: 8, weight: 95, weightUnit: 'lbs' }),
        logged({ setNumber: 2, reps: 5, weight: 100, weightUnit: 'kg', rir: 3 }),
        logged({ setNumber: 3, reps: 5, weight: 100, weightUnit: 'kg', rir: 5 }),
      ] },
    ] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    res = await api.patch(`/api/workouts/${first.id}`, { data: { finish: {}, decided: true } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const readFirst = async () => stored((await (await api.get(`/api/workouts/${first.id}`)).json()).session.exercises[0].sets);
    const firstSets = await readFirst();
    expect(firstSets).toEqual([[8, 95, 'lbs'], [5, 100, 'kg'], [5, 100, 'kg']]);

    // The preview: Suggested is the default, and the reason names the kg weight.
    const page = await ctx.newPage();
    await page.goto(`/app/workout/routine/${routineId}`);
    await expect(page.locator('[data-routine-preview="ready"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-routine-start-with="suggested"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
    const benchRow = page.locator('[data-routine-row="bench_press"]');
    await expect(benchRow.locator('[data-routine-row-start]')).toHaveText('105 kg');
    await benchRow.getByRole('button').click();
    // Both units in the row and no unit chosen: every weight says its unit, lbs too; the label does not name one.
    const details = benchRow.locator('[data-routine-row-details]');
    await expect(details).toContainText('8 × 95 lbs');
    await expect(details).toContainText('5 × 100 kg · 5+ left');
    await expect(details).toContainText('Top weight');
    await expect(details).not.toContainText('Top lbs');
    await expect(benchRow.locator('[data-routine-row-reason]')).toHaveText('Target 2 to 4 left · 5+ on last set, up 4% to 105 kg');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // The four "Start with" keys: no word is cut ("Suggested" was, at phone width), and the slide is still in view.
    const keys = page.locator('[data-routine-start-with]');
    await expect(keys).toHaveCount(4);
    const cut = await keys.evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent));
    expect(cut, `cut keys: ${cut.join(', ')}`).toEqual([]);
    await expect(page.locator('[data-routine-start]')).toBeInViewport({ ratio: 1 });
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/suggested-mixed-units-${test.info().project.name}.png`);

    // Start with Suggested: the warm up is still 95 lb; the working sets are the suggested 105 kg.
    res = await api.post('/api/workouts', { data: { mode: 'live', routineId, startWith: 'suggested' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const next = (await res.json()).session;
    sessions.push(next.id);
    const nextSets = stored((await (await api.get(`/api/workouts/${next.id}`)).json()).session.exercises[0].sets);
    expect(nextSets).toEqual([[8, 95, 'lbs'], [5, 105, 'kg'], [5, 105, 'kg']]);
    const readMarks = async () => ((await (await api.get(`/api/workouts/${next.id}`)).json()).session.exercises[0].sets as Array<Record<string, unknown>>).map(s => [Number(s.weight), s.weight_unit, s.suggested_weight === null || s.suggested_weight === undefined ? null : Number(s.suggested_weight)]);
    // The suggested mark is on the two kg sets, not on the lb warm up.
    expect(await readMarks()).toEqual([[95, 'lbs', null], [105, 'kg', 105], [105, 'kg', 105]]);

    // In the live workout: two gold wells. Switching one set to lbs makes it a plain 105 lb, no longer "suggested",
    // on the screen and on the server's copy; the other keeps its mark.
    await page.goto(`/app/workout/${next.id}`);
    const bench = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) });
    await expect(bench).toBeVisible({ timeout: 30_000 });
    await expect(bench.locator('[data-set-suggested]')).toHaveCount(2);
    await bench.locator('[data-set-suggested]').first().getByRole('button', { name: 'Toggle weight unit' }).click();
    await expect(bench.locator('[data-set-suggested]')).toHaveCount(1);
    await expect.poll(readMarks, { timeout: 30_000 }).toEqual([[95, 'lbs', null], [105, 'lbs', null], [105, 'kg', 105]]);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/suggested-mark-unit-${test.info().project.name}.png`);

    // Nothing stored was rewritten: the workout it read, and the saved routine.
    expect(await readFirst()).toEqual(firstSets);
    const routines = (await (await api.get('/api/workout-routines')).json()).routines as Array<{ id: string; exercises: Array<{ sets?: unknown[] }> }>;
    expect(routines.find(r => r.id === routineId)!.exercises[0].sets).toEqual(saved);
  } finally {
    for (const id of sessions) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
    if (routineId) await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
  }
}

const NAME = 'Suggested start on a routine with lb and kg sets: the lb warm up keeps its weight, the kg working sets take the suggestion, nothing stored is rewritten';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await mixedUnits(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await mixedUnits(browser, true);
});
