import { test, expect } from './helpers/test';
import { apiAs, readErrorBody } from './helpers/qa-user';
import { savedAfter } from './helpers/workouts';

// Workout screen PR 4 (Oct 12 2026): the bottom bar — Rest records each rest
// on the set completed next (a held rest waits for it); the stopwatch saves
// to the current set in one tap; the bar clears the content; the tab bar is
// gone from the screen (it owns its bottom edge).
// Rest timer round (Oct 22 2026): the rest is coloured by its phase against
// the target (purple → yellow 5 s before → red at → flashing 5 s after, reset
// by the tap that ends it); the workout's TOTAL rest sits beside the clock and
// climbs with each ended rest; the clock's old "seconds since the last
// completed set" counter is gone.

const set = (n: number, reps: number | null) => ({ setNumber: n, reps, weight: reps === null ? null : 100, weightUnit: reps === null ? null : 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

test('rest attaches to the completed set, a held rest to the next; the stopwatch saves to the plank; the bar clears the content @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(180_000);
  const api = await apiAs('state.json');
  let workoutId = '';
  try {
    const started = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const startedSession = (await started.json()).session;
    workoutId = startedSession.id as string;
    const seeded = await api.put(`/api/workouts/${workoutId}/entries`, {
      data: { savedAt: savedAfter(startedSession), exercises: [
        { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5), set(2, 5), set(3, 5)] },
        { name: 'Plank', exerciseKey: 'plank', category: 'strength', notes: null, sets: [set(1, null), set(2, null), set(3, null)] },
      ] },
    });
    expect(seeded.ok(), await readErrorBody(seeded)).toBe(true);

    // A 7 s target on this device, so every colour phase passes in seconds.
    await page.addInitScript(() => { try { localStorage.setItem('ea:workout:rest-target:v1', '7'); } catch { /* storage unavailable */ } });
    await page.goto(`/app/workout/${workoutId}`);
    const bar = page.locator('[data-workout-controls]');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-tab-bar]')).toHaveCount(0);
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', '7');
    const restBtn = page.locator('[data-workout-rest]');
    const clockRow = page.locator('[data-workout-timer]');
    await expect(page.locator('[data-workout-rest-total]')).toHaveCount(0);
    // The Rest key's phase colours in the light theme (globals.css: --gym-primary-edge, --mech-warn, --mech-bad).
    const PURPLE = 'rgb(76, 29, 149)';
    const AMBER = 'rgb(217, 138, 0)';
    const RED = 'rgb(240, 58, 58)';

    // The colour (Oct 22 2026): purple from the start — never red — then yellow
    // five seconds before the 7 s target, red at it, flashing red five after.
    await restBtn.click();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'running');
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'running');
    // The redesign (Dec 8 2026): the phase paints the key (the QA account is on the light theme) and the key fills toward the target.
    await expect(restBtn).toHaveCSS('background-color', PURPLE);
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'warning', { timeout: 4_000 });
    await expect(restBtn).toHaveCSS('background-color', AMBER);
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'reached', { timeout: 7_000 });
    await expect(restBtn).toHaveCSS('background-color', RED);
    expect(await restBtn.locator('[data-rest-fill]').evaluate(el => (el as HTMLElement).style.width)).toBe('100%');
    await expect(restBtn).not.toHaveClass(/animate-pulse/);
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'overdue', { timeout: 7_000 });
    await expect(restBtn).toHaveClass(/animate-pulse/);
    // The tap that ends the rest resets it all; the total appears beside the clock with that rest.
    await restBtn.click();
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'idle');
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'held');
    await expect(restBtn).not.toHaveClass(/animate-pulse/);
    for (const colour of [PURPLE, AMBER, RED]) await expect(restBtn).not.toHaveCSS('background-color', colour);
    expect(await restBtn.locator('[data-rest-fill]').evaluate(el => (el as HTMLElement).style.width)).toBe('0%');
    const total = page.locator('[data-workout-rest-total]');
    await expect(total).toBeVisible();
    const firstTotal = Number(await total.getAttribute('data-workout-rest-total'));
    expect(firstTotal).toBeGreaterThanOrEqual(12);
    await expect(total).toContainText(`Rest 0:${String(firstTotal).padStart(2, '0')}`);

    // Completing set 1 takes the held rest; the total does not change for it.
    const bench = page.locator('[data-exercise-card]').first().locator('..');
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'idle');
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Bench Press').sets[0].rest_seconds, { timeout: 15_000 }).toBe(firstTotal);
    await expect(total).toHaveAttribute('data-workout-rest-total', String(firstTotal));
    // The clock's row shows ONE rest — the total — and no counter of its own now that a set is complete.
    await expect(clockRow.locator('[data-workout-rest-total]')).toHaveCount(1);
    expect(((await clockRow.textContent()) ?? '').match(/Rest/g)?.length ?? 0).toBe(1);
    // Off keeps timing and counting: with no target the rest is purple throughout.
    // (Through the picker's own Off — the init script above re-seeds 7 s on every load.)
    await page.locator('[data-workout-rest-target]').click();
    await page.locator('[data-workout-rest-preset="off"]').click();
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', 'off');
    await restBtn.click();
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'running');
    await page.waitForTimeout(2_200);
    await expect(restBtn).toHaveAttribute('data-workout-rest-phase', 'running');
    await expect(restBtn).toHaveCSS('background-color', PURPLE);
    expect(await restBtn.locator('[data-rest-fill]').evaluate(el => (el as HTMLElement).style.width)).toBe('100%');
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(restBtn).toHaveAttribute('data-workout-rest', 'idle');
    // Each later rest is added to the total.
    await expect.poll(async () => Number(await total.getAttribute('data-workout-rest-total')), { timeout: 10_000 }).toBeGreaterThanOrEqual(firstTotal + 2);

    // Rest → stop by hand (held) → complete set 3: the held rest attaches there.
    await page.locator('[data-workout-rest]').click();
    await page.waitForTimeout(1_500);
    await page.locator('[data-workout-rest]').click();
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'held');
    await bench.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'idle');
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Bench Press').sets[2].rest_seconds, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);

    // The stopwatch (Oct 23 2026 additions): a rest is running when it starts → the rest ends (held);
    // the 3-2-1 lead-in is on by default and never counts; run ~3 s → Save to set → the plank's
    // set 1 (the duration exercise) gets the time and is complete; the rest target is Off here, so
    // no rest starts after the save.
    await page.locator('[data-workout-rest]').click();
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'running');
    await page.locator('[data-workout-stopwatch]').click();
    await expect(page.locator('[data-workout-stopwatch-target]')).toContainText('Plank · set 1');
    await expect(page.locator('[data-workout-stopwatch-leadin]')).toHaveAttribute('data-workout-stopwatch-leadin', 'on');
    await expect(page.locator('[data-workout-stopwatch-mode]')).toHaveAttribute('data-workout-stopwatch-mode', 'up');
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'held');
    const swTime = page.locator('[data-workout-stopwatch-time]');
    await expect(swTime).toHaveAttribute('data-workout-stopwatch-leadin-left', /^[123]$/);
    await expect(swTime).toHaveText(/^[123]$/);
    // The bar's button shows the same count while the panel is open or closed (item 3).
    await expect(page.locator('[data-workout-stopwatch-button-time]')).toHaveText(/^[123]$/);
    await expect(swTime).toHaveAttribute('data-workout-stopwatch-leadin-left', '', { timeout: 5_000 });
    await expect(swTime).toHaveText('0:00');
    await page.waitForTimeout(3_200);
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await expect(swTime).toHaveText(/^0:0[345]$/);
    await page.locator('[data-workout-stopwatch-save]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[0], { timeout: 15_000 }).toMatchObject({ completed_at: expect.any(String) });
    const plank = (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[0];
    expect(plank.duration_seconds).toBeGreaterThanOrEqual(3);
    expect(plank.duration_seconds).toBeLessThan(6);
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'held'); // Off: no auto-rest

    // Count-down from 0:05 by the wheels (lead-in off this time): the clock counts down on the panel
    // and the bar, stops ITSELF at the target, Save to set records the time held (5 s) — and with a
    // rest target set, the save starts a rest.
    await page.locator('[data-workout-rest-target]').click();
    await page.locator('[data-workout-rest-custom-use]').click(); // 1:30, the wheels' default
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', '90');
    await page.locator('[data-workout-stopwatch]').click();
    await expect(page.locator('[data-workout-stopwatch-open]')).toHaveAttribute('data-workout-stopwatch-open', 'true');
    await expect(page.locator('[data-workout-stopwatch-target]')).toContainText('Plank · set 2');
    await page.locator('[data-workout-stopwatch-leadin]').click();
    await expect(page.locator('[data-workout-stopwatch-leadin]')).toHaveAttribute('data-workout-stopwatch-leadin', 'off');
    await page.locator('[data-workout-stopwatch-mode-set="down"]').click();
    await expect(page.locator('[data-workout-stopwatch-mode]')).toHaveAttribute('data-workout-stopwatch-mode', 'down');
    await expect(page.locator('[data-workout-stopwatch-target-time]')).toHaveAttribute('data-workout-stopwatch-target-time', '60');
    await page.locator('[data-workout-stopwatch-target-time]').click();
    const wheels = page.locator('[data-workout-stopwatch-target-wheels]');
    await expect(wheels).toBeVisible();
    await wheels.getByRole('spinbutton', { name: 'Minutes' }).focus();
    await page.keyboard.press('ArrowUp'); // 1 → 0
    await wheels.getByRole('spinbutton', { name: 'Seconds' }).focus();
    await page.keyboard.press('ArrowDown'); // 0 → 5
    await expect(wheels.locator('[data-workout-stopwatch-target-set]')).toHaveText(/0:05/);
    await wheels.locator('[data-workout-stopwatch-target-set]').click();
    await expect(page.locator('[data-workout-stopwatch-target-time]')).toHaveAttribute('data-workout-stopwatch-target-time', '5');
    await expect(swTime).toHaveText('0:05');
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await expect(page.locator('[data-workout-stopwatch]')).toHaveAttribute('data-workout-stopwatch', 'running');
    await expect(swTime).toHaveText(/^0:0[1234]$/, { timeout: 3_000 });
    await expect(page.locator('[data-workout-stopwatch-button-time]')).toHaveText(/^0:0[01234]$/);
    await expect(page.locator('[data-workout-stopwatch]')).toHaveAttribute('data-workout-stopwatch', 'stopped', { timeout: 8_000 });
    await expect(swTime).toHaveText('0:00');
    await page.locator('[data-workout-stopwatch-save]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[1].duration_seconds, { timeout: 15_000 }).toBe(5);
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'running'); // the auto-rest
    await expect(page.locator('[data-workout-rest-phase]')).toHaveAttribute('data-workout-rest-phase', 'running');
    // Stopped early: the time actually held (~2 s), not the target; the clock showed the time left.
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await page.waitForTimeout(2_200);
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await expect(swTime).toHaveText(/^0:0[23]$/);
    await page.locator('[data-workout-stopwatch-save]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises.find((e: { name: string }) => e.name === 'Plank').sets[2].duration_seconds, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await page.locator('[data-workout-stopwatch-mode-set="up"]').click();
    await page.locator('[data-workout-rest]').click(); // end the auto-rest (held) before the clearance checks

    // The bar clears the content — with the stopwatch OPEN and a rest running
    // (Tom, Oct 13: the open stopwatch covered the Add buttons): the bar's
    // measured height is `--ea-workout-bar-h` and the editor's clearance follows it.
    const barH = async () => parseFloat(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ea-workout-bar-h')));
    const clears = async (label: string) => {
      // Let the clearance transition (200 ms) finish, then scroll to the very end and measure.
      await page.waitForTimeout(450);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const [addBox, barBox] = await Promise.all([page.locator('[data-workout-add-group="circuit"]').boundingBox(), bar.boundingBox()]);
      expect(addBox && barBox && addBox.y + addBox.height <= barBox.y + 1, `the content clears the bar (${label})`).toBe(true);
    };
    // The panel is still open from the save above: close it first, so the closed height is the baseline.
    if ((await page.locator('[data-workout-stopwatch-open]').getAttribute('data-workout-stopwatch-open')) === 'true') {
      await page.locator('[data-workout-stopwatch]').click();
      await expect(page.locator('[data-workout-stopwatch-open]')).toHaveAttribute('data-workout-stopwatch-open', 'false');
      await page.waitForTimeout(400);
    }
    const closedH = await barH();
    await page.locator('[data-workout-stopwatch]').click(); // open the panel
    await expect(page.locator('[data-workout-stopwatch-open]')).toHaveAttribute('data-workout-stopwatch-open', 'true');
    await expect.poll(barH, { timeout: 5_000 }).toBeGreaterThan(closedH + 40);
    await clears('stopwatch open');
    await page.locator('[data-workout-rest]').click(); // and a rest running
    await clears('stopwatch open + rest running');
    await page.locator('[data-workout-rest]').click(); // held
    await page.locator('[data-workout-stopwatch]').click(); // close the panel
    await expect.poll(barH, { timeout: 5_000 }).toBeLessThan(closedH + 8);
    await clears('stopwatch closed');
    const padding = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ea-bar-clearance') as Element).paddingBottom));
    expect(padding).toBeGreaterThanOrEqual((await barH()) + 15);

    // Reload: a running rest survives on the device.
    await page.locator('[data-workout-rest]').click();
    await page.reload();
    await expect(page.locator('[data-workout-rest]')).toHaveAttribute('data-workout-rest', 'running', { timeout: 20_000 });
  } finally {
    if (workoutId) await api.delete(`/api/workouts/${workoutId}`);
    await api.dispose();
  }
});

// Oct 23 2026 (Tom's phone): in a lift-only workout the stopwatch had no target
// ("Every set is filled" — a lift's set has data the moment reps are typed) and
// was dead until a plank appeared. Now a filled set is a target too: the first
// open set, then the last.
test('a lift-only workout: the stopwatch aims at the first open bench set, saves into it, then moves on; the chooser lists every set @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(120_000);
  const api = await apiAs('state.json');
  let workoutId = '';
  try {
    const started = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const startedSession = (await started.json()).session;
    workoutId = startedSession.id as string;
    const seeded = await api.put(`/api/workouts/${workoutId}/entries`, { data: { savedAt: savedAfter(startedSession), exercises: [{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5), set(2, 5), set(3, 5)] }] } });
    expect(seeded.ok(), await readErrorBody(seeded)).toBe(true);
    await page.goto(`/app/workout/${workoutId}`);
    await expect(page.locator('[data-workout-stopwatch]')).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-workout-stopwatch]').click();
    const target = page.locator('[data-workout-stopwatch-target]');
    await expect(target).toContainText('Bench Press · set 1');
    await expect(target).toBeEnabled();
    // The chooser lists every set, with what each holds.
    await target.click();
    const picker = page.locator('[data-workout-stopwatch-picker]');
    await expect(picker.locator('[data-workout-stopwatch-pick]')).toHaveCount(3);
    await expect(picker.locator('[data-workout-stopwatch-pick]').first()).toContainText('5 reps × 100 lbs');
    await picker.locator('[data-workout-stopwatch-pick]').first().click();
    // A 1.5 s hold (lead-in off) saved into set 1: its reps stay, it gains a time and is complete; the target moves to set 2.
    await page.locator('[data-workout-stopwatch-leadin]').click();
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await page.waitForTimeout(1_600);
    await page.locator('[data-workout-stopwatch-toggle]').click();
    await page.locator('[data-workout-stopwatch-save]').click();
    await expect.poll(async () => (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises[0].sets[0], { timeout: 15_000 }).toMatchObject({ reps: 5, completed_at: expect.any(String) });
    const first = (await (await api.get(`/api/workouts/${workoutId}`)).json()).session.exercises[0].sets[0];
    expect(first.duration_seconds).toBeGreaterThanOrEqual(1);
    await expect(target).toContainText('Bench Press · set 2');
  } finally {
    if (workoutId) await api.delete(`/api/workouts/${workoutId}`);
    await api.dispose();
  }
});

// Desktop twin (Oct 13 2026): the open stopwatch and a running rest never cover the Add buttons at 1280 either.
test('the open stopwatch never covers the Add buttons on a large screen', async ({ page }) => {
  test.setTimeout(120_000);
  const api = await apiAs('state.json');
  let workoutId = '';
  try {
    const started = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    const startedSession = (await started.json()).session;
    workoutId = startedSession.id as string;
    const seeded = await api.put(`/api/workouts/${workoutId}/entries`, { data: { savedAt: savedAfter(startedSession), exercises: [{ name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [set(1, 5), set(2, 5), set(3, 5), set(4, 5)] }] } });
    expect(seeded.ok(), await readErrorBody(seeded)).toBe(true);
    await page.goto(`/app/workout/${workoutId}`);
    const bar = page.locator('[data-workout-controls]');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-workout-stopwatch]').click();
    await expect(page.locator('[data-workout-stopwatch-open]')).toHaveAttribute('data-workout-stopwatch-open', 'true');
    await page.locator('[data-workout-rest]').click();
    await page.mouse.wheel(0, 5000);
    await page.waitForTimeout(400);
    const [addBox, barBox] = await Promise.all([page.locator('[data-workout-add-group="circuit"]').boundingBox(), bar.boundingBox()]);
    // The redesign (Dec 8 2026): on a large screen the controls are a panel in the right column, never a bar over the
    // content — the open stopwatch sits BESIDE the list, so the Add buttons are clear of it at any scroll position.
    await expect(bar).toHaveAttribute('data-workout-controls-layout', 'side');
    expect(addBox && barBox && addBox.x + addBox.width <= barBox.x + 1, 'the controls sit beside the content on desktop').toBe(true);
    await expect(page.locator('[data-workout-add-group="circuit"]')).toBeVisible();
    // The clock, Finish and the open stopwatch are all in that panel, and it stays on screen while the list scrolls.
    await expect(bar.locator('[data-workout-timer]')).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Finish' })).toBeInViewport();
    await expect(bar.locator('[data-workout-stopwatch-panel]')).toBeInViewport();
  } finally {
    if (workoutId) await api.delete(`/api/workouts/${workoutId}`);
    await api.dispose();
  }
});

// Rest timer round (Oct 22 2026): the rest target is a PANEL like the
// stopwatch's — it opens on the wheels, there are no built-in presets, a time
// is used for this workout or saved as a preset that stays until removed,
// Off stays; one panel at a time; the bar's height carries the clearance.
test('the rest target panel: the wheels, Use, Save as preset, a saved chip that survives a reload and removes, Off; one panel at a time @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(120_000);
  const api = await apiAs('state.json');
  let workoutId = '';
  try {
    const started = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(started.ok(), await readErrorBody(started)).toBe(true);
    workoutId = (await started.json()).session.id as string;
    await page.goto(`/app/workout/${workoutId}`);
    await expect(page.locator('[data-workout-rest]')).toBeVisible({ timeout: 20_000 });
    const open = page.locator('[data-workout-rest-target-open]');
    const panel = page.locator('[data-workout-rest-target-panel]');
    const barH = async () => parseFloat(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ea-workout-bar-h')));

    // Closed: the panel is inert and takes no space. The chip opens it in place — the bar grows, like the stopwatch's.
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'false');
    const closedH = await barH();
    await page.locator('[data-workout-rest-target]').click();
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'true');
    await expect.poll(barH, { timeout: 5_000 }).toBeGreaterThan(closedH + 100);
    // No built-in presets: nothing saved yet, so no chips — the empty line and Off only.
    await expect(panel.locator('[data-workout-rest-presets]')).toHaveAttribute('data-workout-rest-presets', '0');
    await expect(panel.locator('[data-workout-rest-presets-empty]')).toBeVisible();
    await expect(panel.locator('[data-workout-rest-preset]')).toHaveCount(1); // Off
    // The wheels rest on 1:30 (no target yet); the seconds wheel goes by five.
    await expect(panel.locator('[data-workout-rest-custom-value]')).toHaveAttribute('data-workout-rest-custom-value', '90');
    const seconds = panel.getByRole('spinbutton', { name: 'Seconds' });
    await seconds.focus();
    await page.keyboard.press('ArrowDown');
    await expect(panel.locator('[data-workout-rest-custom-value]')).toHaveAttribute('data-workout-rest-custom-value', '95');
    await expect(panel.locator('[data-workout-rest-custom-value]')).toContainText('1:35');
    // The redesign (Dec 8 2026): the panel is a sheet — a tap on the dimmed page behind it closes it (nothing is set; the drums open on the target again).
    await page.locator('[data-workout-sheet-dim]').click({ position: { x: 20, y: 90 } });
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'false');
    await expect(page.locator('[data-workout-sheet-dim]')).toHaveCount(0);
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', 'off');
    await page.locator('[data-workout-rest-target]').click();
    await expect(panel.locator('[data-workout-rest-custom-value]')).toHaveAttribute('data-workout-rest-custom-value', '90');
    await seconds.focus();
    await page.keyboard.press('ArrowDown');
    await expect(panel.locator('[data-workout-rest-custom-value]')).toHaveAttribute('data-workout-rest-custom-value', '95');
    // "Set target" (was "Use for this workout"): the target is 1:35, the panel closes, nothing saved.
    await expect(panel.locator('[data-workout-rest-custom-use]')).toHaveText('Set target');
    await expect(panel.locator('[data-workout-rest-custom-save]')).toHaveText('+ Save');
    await panel.locator('[data-workout-rest-custom-use]').click();
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'false');
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', '95');
    await expect(page.locator('[data-workout-rest-target]')).toHaveText('1:35');
    await expect.poll(barH, { timeout: 5_000 }).toBeLessThan(closedH + 8);
    await page.locator('[data-workout-rest-target]').click();
    await expect(panel.locator('[data-workout-rest-presets]')).toHaveAttribute('data-workout-rest-presets', '0');
    // "+ Save" (was "Save as preset"): the chip is saved on the device and is the target.
    await panel.locator('[data-workout-rest-custom-save]').click();
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'false');
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', '95');

    await page.reload();
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', '95', { timeout: 20_000 });
    await page.locator('[data-workout-rest-target]').click();
    const chip = page.locator('[data-workout-rest-preset="95"]');
    await expect(chip).toHaveAttribute('data-workout-rest-preset-saved', 'true');
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('[data-workout-rest-presets]')).toHaveAttribute('data-workout-rest-presets', '1');
    await expect(panel.locator('[data-workout-rest-presets-empty]')).toHaveCount(0);
    // One panel at a time: the stopwatch closes it, and it closes the stopwatch.
    await page.locator('[data-workout-stopwatch]').click();
    await expect(page.locator('[data-workout-stopwatch-open]')).toHaveAttribute('data-workout-stopwatch-open', 'true');
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'false');
    await page.locator('[data-workout-rest-target]').click();
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'true');
    await expect(page.locator('[data-workout-stopwatch-open]')).toHaveAttribute('data-workout-stopwatch-open', 'false');
    // The chip removes; Off keeps timing with no target.
    await page.locator('[data-workout-rest-preset-remove="95"]').click();
    await expect(page.locator('[data-workout-rest-preset="95"]')).toHaveCount(0);
    await expect(panel.locator('[data-workout-rest-presets-empty]')).toBeVisible();
    await page.locator('[data-workout-rest-preset="off"]').click();
    await expect(open).toHaveAttribute('data-workout-rest-target-open', 'false');
    await expect(page.locator('[data-workout-rest-target]')).toHaveAttribute('data-workout-rest-target', 'off');
  } finally {
    if (workoutId) await api.delete(`/api/workouts/${workoutId}`);
    await api.dispose();
  }
});
