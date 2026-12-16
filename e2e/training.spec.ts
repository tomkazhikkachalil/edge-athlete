import { test, expect } from './helpers/test';
import { apiAs, loadQaUser, readErrorBody, adminClient } from './helpers/qa-user';

// The Training dashboard round-trip: seed metric history (higher- and
// lower-is-better) + a manual workout via APIs, then assert the hero tiles,
// PB spotlight, progress chart, metric history, month-grouped log, and the
// visitor's read-only view.
test('training: seed → hero → PBs → chart → log → visitor', { tag: '@smoke' }, async ({ page, browser }) => {
  test.setTimeout(120_000);
  const userA = loadQaUser('user.json');
  const stamp = Date.now();

  // A retry re-seeds into the SAME user: the hero's "this week" volume then
  // reads two workouts (3,080 lbs, seen on the Oct 8 prod probe), so a retry
  // could never pass. Start from no sessions (the metric rows are plain inserts
  // and a duplicate changes no PB).
  await adminClient().from('workout_sessions').delete().eq('profile_id', userA.id);
  // The lift rows are TESTED MAXES on the exercise's page now (PR 6) and the page counts them: start from none.
  await adminClient().from('athlete_vitals').delete().eq('profile_id', userA.id).eq('metric_category', 'strength');

  const api = await apiAs('state.json');
  try {
    const bodyMetricSeed = [
      { metric_key: 'bench_press', metric_category: 'strength', metric_label: 'Bench Press', unit: 'lbs', value: 185, recorded_at: '2025-09-01' },
      { metric_key: 'bench_press', metric_category: 'strength', metric_label: 'Bench Press', unit: 'lbs', value: 225, recorded_at: '2026-08-01' },
      { metric_key: 'mile_run', metric_category: 'conditioning', metric_label: 'Mile Run', unit: 'min', value: 372, value_display: '6:12', recorded_at: '2025-11-01' },
      { metric_key: 'mile_run', metric_category: 'conditioning', metric_label: 'Mile Run', unit: 'min', value: 348, value_display: '5:48', recorded_at: '2026-07-15' },
    ];
    for (const v of bodyMetricSeed) {
      const res = await api.post('/api/vitals', { data: v });
      expect(res.ok(), await readErrorBody(res)).toBe(true);
    }

    // One completed manual workout THIS week: 5×185 + 3×205 bench.
    const res = await api.post('/api/workouts', {
      data: {
        mode: 'manual',
        startedAt: new Date().toISOString(),
        durationSeconds: 3600,
        title: `QA Push ${stamp}`,
        exercises: [{
          name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null,
          sets: [
            { setNumber: 1, reps: 5, weight: 185, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] },
            { setNumber: 2, reps: 3, weight: 205, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] },
          ],
        }],
      },
    });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    // Training fixes PR 4: a finished workout is UNPOSTED until Post or Done — a seed decides (Done), or the
    // reopen prompt ("A finished workout is waiting") covers every page of this and every later spec.
    const seededId = (await res.json()).session.id as string;
    const decided = await api.patch(`/api/workouts/${seededId}`, { data: { decided: true } });
    expect(decided.ok(), await readErrorBody(decided)).toBe(true);
  } finally {
    await api.dispose();
  }

  await page.goto('/athlete');
  await page.getByRole('button', { name: /training/i }).first().click();

  // The shell (Training tab redesign, Task A, Dec 14 2026): the profile card with a streak >= 1, the
  // strongest lifts, and the week's exact volume math in the weeks' own window.
  // (The hero's "Sessions this week" and "Latest personal best" lines left with the Task A shell; the
  // mile's 5:48 is asserted under Progress → Body & tests below.)
  const views = page.getByRole('tablist', { name: 'Training views' });
  await expect(views).toBeVisible({ timeout: 15_000 });
  expect(Number(await page.locator('[data-training-profile-card] [data-training-streak]').getAttribute('data-training-streak'))).toBeGreaterThanOrEqual(1);
  await expect(page.locator('[data-strong-lift="bench_press"]')).toContainText('Bench Press', { timeout: 15_000 });
  const volume = 5 * 185 + 3 * 205; // 1540
  await page.locator('[data-training-weeks-door]').click();
  await expect(page.getByText(`${volume.toLocaleString('en-US')} lbs`).first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Four tabs: the Overview is the landing one, and what belongs to another tab is not on it.
  await expect(views.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  // (On the large screen the Overview's middle column is the lift view, Task G; the Progress TAB is not open.)
  await expect(page.locator('[data-training-progress-column="view"]')).toHaveCount(0);
  await expect(page.locator('[data-training-calendar]')).toHaveCount(0);

  // Calendar (Task D) — the month grid; the workout opens its own page, where an exercise's row shows its set line.
  await views.getByRole('tab', { name: 'Calendar' }).click();
  await expect(views.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=training&view=calendar$/);
  const diary = page.locator('[data-training-calendar]');
  const month = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  await expect(diary.getByRole('heading', { name: month })).toBeVisible();
  await diary.getByText(`QA Push ${stamp}`).first().click();
  const workoutPage = page.locator('[data-workout-page]');
  await workoutPage.locator('[data-post-set-line]').first().click({ timeout: 30_000 });
  await expect(workoutPage.getByText('5 reps × 185 lbs').first()).toBeVisible();
  await workoutPage.locator('[data-workout-back]').click();
  await expect(diary).toBeVisible();
  await expect(page.locator('[data-training-strongest]')).toHaveCount(0);

  // Progress → the fitness tests card (Task F, Dec 15 2026: the tests left the Body view) — the bests typed in:
  // mm:ss formatting for the timed metric (never raw seconds), and the athlete's key to add one.
  await views.getByRole('tab', { name: 'Progress' }).click();
  const tests = page.locator('[data-training-tests]');
  await expect(tests.locator('[data-training-test="mile_run"]')).toContainText('5:48', { timeout: 15_000 });
  // exact: a random QA-title timestamp can contain "348" as a substring
  await expect(page.getByText('348', { exact: true })).toHaveCount(0);
  await expect(tests.locator('[data-training-test-add]')).toBeVisible();
  // ONE system of bests (PR 6): a lift is not a second record among the tests — its numbers are its exercise's.
  await expect(tests.locator('[data-training-test="bench_press"]')).toHaveCount(0);

  // The mile's chart is its metric's own window (the chip picker that held it is gone, PR 5).
  await tests.locator('[data-training-test="mile_run"]').click();
  await expect(page.locator('svg[aria-label*="1-Mile Run"]')).toBeVisible();
  await page.getByRole('dialog', { name: '1-Mile Run' }).getByRole('button', { name: 'Close' }).click();

  // Progress → Body: the athlete's side, with its own address.
  await page.locator('[data-training-progress-part="body"]').click();
  await expect(page).toHaveURL(/\?tab=training&view=progress&show=body$/);
  await expect(page.locator('[data-training-body="owner"]')).toBeVisible();
  await expect(page.locator('[data-training-test-add]')).toHaveCount(0);

  // Progress — one key per lift in the picker row; a key shows the lift in place (bests, chart, sessions),
  // and the lift has its own address. Records lists each lift's ONE headline best.
  const bench = page.locator('[data-progress-lift="bench_press"]');
  await expect(bench).toContainText('Bench Press', { timeout: 15_000 });
  await page.goto('/athlete?tab=training&view=progress&show=records');
  // The two bench numbers typed in (185 in 2025, 225 in Aug 2026) are TESTED MAXES: they count beside the logged 205.
  await expect(page.locator('[data-record-card="lift:bench_press"]')).toContainText('225 lbs', { timeout: 30_000 });
  await page.locator('[data-records-filter-key="tests"]').click();
  await expect(page).toHaveURL(/\?tab=training&view=progress&show=records&filter=tests$/);
  await expect(page.locator('[data-record-card^="lift:"]')).toHaveCount(0);
  await page.locator('[data-records-filter-key="all"]').click();
  await page.locator('[data-record-card="lift:bench_press"]').click();
  await expect(page).toHaveURL(/\?tab=training&view=progress&lift=bench_press$/);
  await expect(bench).toHaveAttribute('aria-pressed', 'true');
  const exercisePage = page.locator('[data-exercise-detail="bench_press"]');
  await expect(exercisePage.locator('[data-exercise-best="heaviest"]')).toContainText('225 lbs', { timeout: 15_000 });
  await expect(exercisePage.locator('[data-exercise-best="e1rm"]')).toBeVisible();
  await expect(exercisePage.locator('[data-exercise-session]')).toHaveCount(3);
  await expect(exercisePage.locator('[data-exercise-tested]')).toHaveCount(2);
  await expect(exercisePage.locator('[data-exercise-session]').first()).toContainText(`QA Push ${stamp}`);
  await expect(exercisePage.locator('[data-exercise-session]').first()).toContainText('5 reps × 185 lbs');
  // The logged 205 came after the tested 225: it beat nothing, so it wears no record.
  await expect(exercisePage.locator('[data-exercise-session-record]')).toHaveCount(0);
  await expect(exercisePage.locator('[data-exercise-tested]').first()).toContainText('Aug 1, 2026');

  // Add a tested max, then remove it — the remove names what is lost and leaves the workouts alone.
  await exercisePage.locator('[data-tested-max-add]').click();
  await exercisePage.locator('[data-tested-max-value]').fill('250');
  await exercisePage.locator('[data-tested-max-save]').click();
  await expect(exercisePage.locator('[data-exercise-best="heaviest"]')).toContainText('250 lbs', { timeout: 15_000 });
  await expect(exercisePage.locator('[data-exercise-tested]')).toHaveCount(3);
  await exercisePage.locator('[data-exercise-tested]').first().locator('[data-tested-max-remove]').click();
  const confirmRemove = page.getByRole('dialog').filter({ hasText: 'Remove this tested max?' }).last();
  await expect(confirmRemove).toContainText('250 lbs');
  await expect(confirmRemove).toContainText('will no longer count toward your Bench Press bests');
  await confirmRemove.getByRole('button', { name: 'Remove' }).click();
  await expect(exercisePage.locator('[data-exercise-best="heaviest"]')).toContainText('225 lbs', { timeout: 15_000 });
  await expect(exercisePage.locator('[data-exercise-tested]')).toHaveCount(2);
  // A value typed and not saved is not lost silently: leaving the lift asks first.
  await exercisePage.locator('[data-tested-max-add]').click();
  await exercisePage.locator('[data-tested-max-value]').fill('300');
  await page.locator('[data-training-progress-part="body"]').click();
  await expect(page.getByText('Discard changes?')).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.locator('[data-exercise-detail]')).toHaveCount(0);
  await expect(page).toHaveURL(/\?tab=training&view=progress&show=body$/);
  await bench.click();
  // The range is in the address too (3M is the unwritten one).
  await page.locator('[data-progress-range-key="1y"]').click();
  await expect(page).toHaveURL(/\?tab=training&view=progress&lift=bench_press&range=1y$/);
  // A refresh lands on the same lift and the same range.
  await page.reload();
  await expect(page.locator('[data-exercise-detail="bench_press"] [data-exercise-best="heaviest"]')).toContainText('225 lbs', { timeout: 20_000 });
  await expect(page.locator('[data-progress-range="1y"]')).toBeVisible();
  await page.getByRole('tablist', { name: 'Training views' }).getByRole('tab', { name: 'Overview' }).click();
  await expect(page).toHaveURL(/\?tab=training$/);
  await expect(page.locator('[data-strong-lift="bench_press"]')).toBeVisible({ timeout: 15_000 });

  // Visitor (user B): read-only — the card and the strongest lifts visible, no owner actions.
  await adminClient().from('profiles').update({ visibility: 'public' }).eq('id', userA.id);
  const ctxB = await browser.newContext({ storageState: 'e2e/.auth/state-b.json' });
  try {
    const pageB = await ctxB.newPage();
    await pageB.goto(`/athlete/${userA.id}`);
    await pageB.getByRole('button', { name: /training/i }).first().click();
    const viewsB = pageB.getByRole('tablist', { name: 'Training views' });
    await expect(viewsB).toBeVisible({ timeout: 15_000 });
    await expect(pageB.locator('[data-strong-lift="bench_press"]')).toBeVisible({ timeout: 15_000 });
    await expect(pageB.locator('[data-training-start]')).toHaveCount(0);
    await expect(pageB.locator('[data-training-settings]')).toHaveCount(0);
    // …on every tab: the visitor has three (no Routines), and no owner action on any.
    await expect(viewsB.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar']);
    for (const name of ['Calendar', 'Progress']) {
      await viewsB.getByRole('tab', { name }).click();
      await expect(pageB.locator('[data-training-start], [data-training-log-past]')).toHaveCount(0);
      await expect(pageB.locator('[data-training-test-add]')).toHaveCount(0);
      await expect(pageB.getByRole('button', { name: 'Log Training' })).toHaveCount(0);
    }
    // The tests are shared (the mile, mm:ss) with no key to add one; the muscle map is not offered.
    await expect(pageB.locator('[data-training-test="mile_run"]')).toContainText('5:48', { timeout: 15_000 });
    await expect(pageB.locator('[data-training-progress-part="muscles"]')).toHaveCount(0);
    // The Body view is the visitor's: no weight line, no photos, no key.
    await pageB.locator('[data-training-progress-part="body"]').click();
    await expect(pageB.locator('[data-training-body="visitor"]')).toBeVisible({ timeout: 15_000 });
    await expect(pageB.locator('[data-body-weight], [data-progress-photos], [data-body-weigh-in]')).toHaveCount(0);

    // Training privacy: the owner hides the section via the real settings API;
    // the visitor gets a lock card and zero data, while the owner still sees
    // everything. STRICT once migration 122 exists; before it, the reads
    // fail open by design, so the scenario skips with a warning instead of
    // failing the suite (the CI-secrets precedent).
    const { error: columnMissing } = await adminClient()
      .from('profiles').select('vitals_privacy').limit(1);
    if (columnMissing) {
      console.warn('[e2e] profiles.vitals_privacy missing — run migration 122; privacy scenario skipped');
    } else {
      const apiOwner = await apiAs('state.json');
      try {
        const res = await apiOwner.patch('/api/settings/vitals-privacy', { data: { hidden: true } });
        expect(res.ok(), await readErrorBody(res)).toBe(true);
      } finally {
        await apiOwner.dispose();
      }
      await pageB.reload();
      await pageB.getByRole('button', { name: /training/i }).first().click();
      // One card, in the reader's words; no tabs and no numbers.
      await expect(pageB.locator('[data-training-private="all"]')).toContainText('keeps training private', { timeout: 15_000 });
      await expect(pageB.getByText('Your training is private')).toHaveCount(0);
      await expect(pageB.getByRole('tablist', { name: 'Training views' })).toHaveCount(0);
      await expect(pageB.locator('[data-strong-lift], [data-training-streak]')).toHaveCount(0);

      await page.reload();
      await page.getByRole('button', { name: /training/i }).first().click();
      await expect(page.locator('[data-strong-lift="bench_press"]')).toBeVisible({ timeout: 15_000 });
    }
  } finally {
    await ctxB.close();

    // Restore the shared QA user's default state — later specs (the media-
    // proxy privacy pins, the @mobile suite) assert against it. Leaked state
    // here was the root of the Aug 2026 order-dependent flakes.
    await adminClient().from('profiles')
      .update({ visibility: 'private', vitals_privacy: null })
      .eq('id', userA.id);
  }
});
