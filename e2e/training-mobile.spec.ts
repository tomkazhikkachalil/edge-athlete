import { test, expect } from './helpers/test';
import { loadQaUser, adminClient } from './helpers/qa-user';

// The first phone-width spec (390×844 via the `mobile` project — see
// playwright.config.ts). Web & Mobile Ship Together rule: the redesigned
// Training must be REACHABLE at phone width, where the tab strip overflows and
// hid it entirely before the ?tab= deep link + scroll-into-view landed.
// Assertions use the hero's always-rendered tile, so this spec needs no
// seeded body-metric data and can run before training.spec.ts (alphabetical order).
test('training @mobile: deep links reach the dashboard at phone width', async ({ page, browser }) => {
  test.setTimeout(120_000);

  // Pin preconditions instead of assuming them: a leaked
  // vitals_privacy.hidden=true from an earlier spec turned the visitor half
  // into a lock card (the Aug 2026 order flake). Clear it up front.
  const userA0 = loadQaUser('user.json');
  await adminClient().from('profiles').update({ vitals_privacy: null }).eq('id', userA0.id);

  // /athlete?tab=training — the URL alone must land on Training, no taps: the
  // tab button is scrolled into the strip's view and the dashboard renders.
  await page.goto('/athlete?tab=training');
  const trainingTab = page.getByRole('button', { name: /training/i }).first();
  await expect(trainingTab).toBeInViewport({ timeout: 15_000 });
  await expect(page.getByText('Sessions this week')).toBeVisible({ timeout: 15_000 });
  // The athlete has five views since Dec 9 2026 (Muscles is theirs alone). Five labels do not fit a phone: the ROW scrolls
  // sideways, the first three are on screen at once, every tab is reachable, and the page itself never overflows.
  const views = page.getByRole('tablist', { name: 'Training views' });
  await expect(views.getByRole('tab')).toHaveText(['Overview', 'History', 'Exercises', 'Muscles', 'Body & tests']);
  for (const name of ['Overview', 'History', 'Exercises']) await expect(views.getByRole('tab', { name })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const name of ['History', 'Exercises', 'Muscles', 'Body & tests']) {
    await views.getByRole('tab', { name }).click();
    await expect(views.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    await expect(views.getByRole('tab', { name })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} overflows the phone`).toBe(true);
  }

  // /u/<handle>?tab=training — the public-profile route (where most in-app
  // profile links land) must carry the same design. User B views user A's
  // temporarily-public profile; visibility is restored afterwards because
  // later specs in the shared-QA-user suite rely on A being private.
  const userA = loadQaUser('user.json');
  const admin = adminClient();
  const { data: prof } = await admin
    .from('profiles')
    .select('handle, visibility')
    .eq('id', userA.id)
    .single();
  // QA users are created handle-less; /u/ needs one. Unique per run (user id
  // prefix), removed with the user at teardown.
  let handle = prof?.handle as string | null;
  if (!handle) {
    handle = `edgeqa-${userA.id.slice(0, 8)}`;
    const { error: handleError } = await admin
      .from('profiles')
      .update({ handle })
      .eq('id', userA.id);
    expect(handleError, 'failed to assign QA handle').toBeNull();
  }
  const priorVisibility = prof!.visibility;
  await admin.from('profiles').update({ visibility: 'public' }).eq('id', userA.id);
  const ctxB = await browser.newContext({
    storageState: 'e2e/.auth/state-b.json',
    viewport: { width: 390, height: 844 },
  });
  try {
    const pageB = await ctxB.newPage();
    // The @-prefixed display form — the exact shape getProfileUrl emits
    // (regression: this used to double-encode into "Profile Not Found").
    await pageB.goto(`/u/@${handle}?tab=training`);
    await expect(pageB.getByText('Sessions this week')).toBeVisible({ timeout: 15_000 });
    // Read-only for a visitor: no owner actions at phone width either.
    await expect(pageB.locator('[data-training-start]')).toHaveCount(0);
    // Route parity: a view's own address lands on that view here too.
    await pageB.goto(`/u/@${handle}?tab=training&view=history`);
    await expect(pageB.getByRole('tablist', { name: 'Training views' }).getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(pageB.locator('[data-training-history]')).toBeVisible();
    await pageB.goto(`/athlete/${userA.id}?tab=training&view=body`);
    await expect(pageB.getByRole('tablist', { name: 'Training views' }).getByRole('tab', { name: 'Body & tests' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  } finally {
    await ctxB.close();
    await admin.from('profiles').update({ visibility: priorVisibility }).eq('id', userA.id);
  }
});
