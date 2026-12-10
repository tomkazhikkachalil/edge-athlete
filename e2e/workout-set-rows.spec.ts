import { test, expect } from './helpers/test';
import { adminClient, apiAs, loadQaUser, readErrorBody } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// Gym redesign Tasks C and D (migration 336, Dec 9 2026), on the live screen:
// "Last 5 × 100" under an unticked set, the set's number as a type key (auto
// warm up from a routine, the tap cycle), the gold "PB" lamp, the "Reps left"
// strip, calibration (pass → suggestions on), a suggested weight in the next
// well, missed reps — and every one of them saved on the set.

const done = '2026-12-01T10:00:00.000Z';
const set = (n: number, reps: number | null, weight: number | null) => ({ setNumber: n, reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: done, media: [] });
const planned = (reps: number | null, weight: number | null) => ({ reps, weight, weightUnit: weight === null ? null : 'lbs', durationSeconds: null });

test('the live set row: last time, set types, the PB lamp, reps left, calibration and a suggested weight @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(360_000);
  const api = await apiAs('state.json');
  const admin = adminClient();
  const owner = loadQaUser('user.json');
  const sessions: string[] = [];
  let routineId = '';
  try {
    // A fresh account for reps left: never calibrated, suggestions off.
    await admin.from('training_settings').delete().eq('profile_id', owner.id);
    for (const s of ((await (await api.get('/api/workouts?status=active&limit=5')).json()).sessions ?? []) as Array<{ id: string }>) await api.delete(`/api/workouts/${s.id}`);
    const settings0 = (await (await api.get('/api/settings/training')).json()).settings;
    expect(settings0).toMatchObject({ suggestionsEnabled: false, calibrated: false, supervised: false });
    // Suggestions cannot be turned on before a calibration.
    const early = await api.patch('/api/settings/training', { data: { suggestionsEnabled: true } });
    expect(early.status()).toBe(409);

    // History: one finished workout — Bench 5 × 100 twice, Bicep Curl 10 × 30.
    const past = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(past.ok(), await readErrorBody(past)).toBe(true);
    const pastSession = (await past.json()).session;
    sessions.push(pastSession.id);
    expect((await api.put(`/api/workouts/${pastSession.id}/entries`, { data: { savedAt: savedAfter(pastSession), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5, 100), set(2, 5, 100)] },
      { name: 'Bicep Curl', exerciseKey: 'bicep_curl', category: 'strength', notes: null, sets: [set(1, 10, 30)] },
    ] } })).ok()).toBe(true);
    expect((await api.patch(`/api/workouts/${pastSession.id}`, { data: { finish: {}, decided: true } })).ok()).toBe(true);

    // A routine with weights: a light first set, then three working sets; and a curl.
    const made = await api.post('/api/workout-routines', { data: { name: `QA set rows ${Date.now()}`, weightsMode: 'weights', exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, targetSets: 4, sets: [planned(5, 45), planned(5, 100), planned(5, 100), planned(5, 100)] },
      { name: 'Bicep Curl', exerciseKey: 'bicep_curl', category: 'strength', notes: null, targetSets: 2, sets: [planned(10, 30), planned(10, 30)] },
    ] } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    routineId = (await made.json()).routine.id;
    const started = await api.post('/api/workouts', { data: { mode: 'live', routineId } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const live = (await started.json()).session;
    sessions.push(live.id);

    await page.goto(`/app/workout/${live.id}`);
    const bench = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) });
    const curl = page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bicep Curl' }) });
    await expect(bench).toBeVisible({ timeout: 20_000 });
    const keys = bench.locator('[data-set-key]');
    const ticks = bench.getByRole('button', { name: /^Mark set (complete|incomplete)$/ });
    const typesOf = () => keys.evaluateAll(els => els.map(el => `${el.getAttribute('data-set-key')}:${el.getAttribute('data-set-type')}`));

    // C2: the light first set is a warm up from the start (under 70 % of 100) and is not numbered.
    await expect.poll(typesOf).toEqual(['W:warmup', '1:normal', '2:normal', '3:normal']);
    // D: the target under a main lift's name.
    await expect(bench.locator('[data-exercise-target]')).toHaveText('5 reps · 2 to 4 left');
    await expect(curl.locator('[data-exercise-target]')).toHaveText('10 reps · 0 to 2 left');
    // C1: last time, by working set — set 1 and set 2 had one; set 3 and the warm up did not.
    await expect(bench.locator('[data-set-note="last"]')).toHaveText(['Last 5 × 100', 'Last 5 × 100'], { timeout: 20_000 });
    await expect(curl.locator('[data-set-note="last"]')).toHaveText(['Last 10 × 30']);

    // C2: the tap cycle on working set 3; the athlete's choice ends normal and sticks.
    for (const expected of ['W:warmup', 'D:drop', 'F:failure', '3:normal']) {
      await keys.nth(3).click();
      await expect.poll(async () => (await typesOf())[3]).toBe(expected);
    }

    // Tick the warm up: never rated. Tick working set 1 (equal to history): the strip opens, no PB.
    await ticks.nth(0).click();
    await expect(bench.locator('[data-set-rir-strip]')).toHaveCount(0);
    await ticks.nth(1).click();
    const strip = bench.locator('[data-set-rir-strip]');
    await expect(strip).toBeVisible();
    await expect(strip.locator('[data-set-rir-key]')).toHaveText(['0', '1', '2', '3', '4', '5+']);
    await expect(bench.locator('[data-set-note="pb"]')).toHaveCount(0);
    await expect(bench.locator('[data-set-note="last"]')).toHaveCount(1); // the ticked set's "Last" gave way to its notes
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/d-strip-${test.info().project.name}.png` });
    await strip.locator('[data-set-rir-key="3"]').click();
    await expect(strip).toHaveCount(0);
    await expect(bench.locator('[data-set-rir="3"]')).toHaveText('3 left');
    // Learning mode: the rating is kept, nothing is suggested.
    await expect(bench.locator('[data-set-suggested]')).toHaveCount(0);

    // C3: 105 for the same reps beats history — the gold lamp. The strip is skipped.
    await bench.getByLabel('wt', { exact: true }).nth(2).fill('105');
    await ticks.nth(2).click();
    await expect(bench.locator('[data-set-note="pb"]')).toHaveText('PB');
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/c-set-rows-${test.info().project.name}.png`, fullPage: true });

    // D8: calibrate from the lift's menu. One unticked set is left, so a second is added.
    await bench.locator('[data-exercise-menu]').click();
    await page.locator('[data-menu-item="calibrate"]').click();
    const cal = bench.locator('[data-calibration]');
    await expect(cal).toHaveAttribute('data-calibration', 'set1');
    await expect(keys).toHaveCount(5);
    await ticks.nth(3).click();
    await expect(strip.locator('[data-set-rir-key="5"]')).toBeDisabled();
    await strip.locator('[data-set-rir-key="2"]').click();
    await expect(cal).toHaveAttribute('data-calibration', 'set2');
    await expect(cal.locator('[data-calibration-safety]')).toHaveText('Spotter or safety bars');
    await expect(bench.locator('[data-set-weight-locked]')).toHaveCount(1);
    await expect(bench.getByLabel('wt', { exact: true }).nth(4)).toHaveValue('100');
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/d-calibration-${test.info().project.name}.png` });
    // Guessed 5 + 2 = 7; did 7: a pass.
    await bench.getByLabel('reps', { exact: true }).nth(4).fill('7');
    await ticks.nth(4).click();
    await expect(cal.locator('[data-calibration-result]')).toHaveAttribute('data-calibration-result', 'pass', { timeout: 20_000 });
    await expect(cal).toContainText('Suggestions on');
    await cal.locator('[data-calibration-close]').click();
    const settings1 = (await (await api.get('/api/settings/training')).json()).settings;
    expect(settings1).toMatchObject({ suggestionsEnabled: true, calibrated: true, calibrationError: 0, calibrationSession: live.id });

    // D6: two more sets; rate the first 5+ — the next well takes 105 (up 4 %, a main lift's range is 2 to 4), in gold.
    await bench.locator('[data-exercise-add-set]').click();
    await bench.locator('[data-exercise-add-set]').click();
    await bench.getByLabel('reps', { exact: true }).nth(5).fill('5');
    await ticks.nth(5).click();
    await strip.locator('[data-set-rir-key="5"]').click();
    await expect(bench.locator('[data-set-suggested="105"]')).toBeVisible();
    await expect(bench.getByLabel('wt', { exact: true }).nth(6)).toHaveValue('105');
    await expect(bench.locator('[data-set-note="suggested"]')).toHaveText('Suggested · up 4%');
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/d-suggested-${test.info().project.name}.png` });
    // Typing wins: the gold state and the note go.
    await bench.getByLabel('wt', { exact: true }).nth(6).fill('110');
    await expect(bench.locator('[data-set-suggested]')).toHaveCount(0);
    await expect(bench.locator('[data-set-note="suggested"]')).toHaveCount(0);

    // Rule 3: 9 of a target 10 — "Missed 1", no strip, tagged F, and the next well is suggested (down 4 % rounds to 30).
    await curl.getByLabel('reps', { exact: true }).nth(0).fill('9');
    await curl.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(curl.locator('[data-set-missed="1"]')).toHaveText('Missed 1');
    await expect(curl.locator('[data-set-rir-strip]')).toHaveCount(0);
    await expect(curl.locator('[data-set-key]').first()).toHaveAttribute('data-set-type', 'failure');
    await expect(curl.locator('[data-set-note="suggested"]')).toHaveText('Suggested · down 4% rounds to 30');

    // Every one of them is on the set, on the server.
    await expect.poll(async () => {
      const s = (await (await api.get(`/api/workouts/${live.id}`)).json()).session;
      const b = s.exercises.find((e: { name: string }) => e.name === 'Bench Press').sets as Array<Record<string, unknown>>;
      const c = s.exercises.find((e: { name: string }) => e.name === 'Bicep Curl').sets as Array<Record<string, unknown>>;
      if (b.length < 7 || c.length < 2) return 'not saved yet'; // the autosave is debounced
      return JSON.stringify([b[0].set_type, b[1].rir, b[1].target_reps, b[2].is_pb, b[3].rir, b[5].rir, b[6].suggested_weight, c[0].missed_reps, c[0].set_type, c[0].rir, Number(c[1].suggested_weight), c[1].suggestion_reason]);
    }, { timeout: 30_000 }).toBe(JSON.stringify(['warmup', 3, 5, true, 2, 5, null, 1, 'failure', null, 30, 'Missed 1, down 4% rounds to 30']));

    // Unticking clears the rating.
    await ticks.nth(1).click();
    await expect(bench.locator('[data-set-rir="3"]')).toHaveCount(0);

    // The finish: the preview card's gold label is the personal best (the change note, Dec 9 2026: lamp, then the set), and the Sets list tags the exercise.
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.locator('[data-finish-routine]')).toBeVisible({ timeout: 20_000 });
    await page.goto(`/app/workout/${live.id}?step=preview`);
    const card = page.locator('[data-post-workout-card]').first();
    await expect(card.locator('[data-post-workout-pbs]')).toBeVisible({ timeout: 20_000 });
    await expect(card.locator('[data-post-workout-pbs]')).toContainText(/Personal best · Bench Press \d+ lbs × \d+/);
    await expect(card.locator('[data-post-workout-pbs]')).toHaveAttribute('data-post-workout-label', 'pb');
    await expect(card.locator('[data-post-workout-pbs] .ea-gym-pb-lamp')).toBeVisible();
    await card.locator('[data-post-sets-toggle]').click();
    await expect(card.locator('[data-post-set-line="e:0"] [data-post-set-line-pb]')).toHaveText('PB');
    await expect(card.locator('[data-post-set-line="e:1"] [data-post-set-line-pb]')).toHaveCount(0);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/c-preview-pb-${test.info().project.name}.png`, fullPage: true });
  } finally {
    for (const id of sessions) await api.delete(`/api/workouts/${id}`).catch(() => undefined);
    if (routineId) await api.delete(`/api/workout-routines/${routineId}`).catch(() => undefined);
    await admin.from('training_settings').delete().eq('profile_id', owner.id);
    await api.dispose();
  }
});
