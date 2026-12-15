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
  // The athlete has four tabs since the Training tab redesign (Task A, Dec 14 2026): equal columns, all
  // four whole on a phone at once (the row no longer scrolls), each reachable, and the page never overflows.
  const views = page.getByRole('tablist', { name: 'Training views' });
  await expect(views).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-training-profile-card]')).toBeVisible();
  await expect(views.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar', 'Routines']);
  for (const name of ['Overview', 'Progress', 'Calendar', 'Routines']) await expect(views.getByRole('tab', { name })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const name of ['Progress', 'Calendar', 'Routines']) {
    await views.getByRole('tab', { name }).click();
    await expect(views.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    await expect(views.getByRole('tab', { name })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} overflows the phone`).toBe(true);
  }
  // Progress's parts (the muscle map, the body, and Records) fit the phone too.
  await views.getByRole('tab', { name: 'Progress' }).click();
  await page.goto('/athlete?tab=training&view=progress&show=records');
  await expect(page.locator('[data-training-records]')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Records overflows the phone').toBe(true);
  await page.locator('[data-records-back]').click();
  for (const part of ['muscles', 'body']) {
    await page.locator(`[data-training-progress-part="${part}"]`).click();
    await expect(page.locator(`[data-training-progress-part="${part}"]`)).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Progress ${part} overflows the phone`).toBe(true);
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
    const viewsB = pageB.getByRole('tablist', { name: 'Training views' });
    await expect(viewsB).toBeVisible({ timeout: 15_000 });
    await expect(pageB.locator('[data-training-profile-card]')).toBeVisible();
    // Read-only for a visitor: three tabs, no owner actions at phone width either.
    await expect(viewsB.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar']);
    await expect(pageB.locator('[data-training-start]')).toHaveCount(0);
    // Route parity: a view's own address lands on that view here too — and an old address on its new home.
    await pageB.goto(`/u/@${handle}?tab=training&view=history`);
    await expect(viewsB.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(pageB).toHaveURL(/\?tab=training&view=calendar$/);
    await expect(pageB.locator('[data-training-calendar]')).toBeVisible();
    await pageB.goto(`/athlete/${userA.id}?tab=training&view=progress&show=body`);
    await expect(pageB.getByRole('tablist', { name: 'Training views' }).getByRole('tab', { name: 'Progress' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(pageB.locator('[data-training-progress-part="body"]')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await ctxB.close();
    await admin.from('profiles').update({ visibility: priorVisibility }).eq('id', userA.id);
  }
});
