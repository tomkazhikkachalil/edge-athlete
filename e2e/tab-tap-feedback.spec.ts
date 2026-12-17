import { test, expect } from './helpers/test';

// A tap on a tab answers at once (Dec 17 2026 — Tom: "the app is loading and
// moving slow"). Four of the five tabs had no loading view, so the old page sat
// still until the server answered: 0.2–0.8 s of nothing on a mid-range phone.
// Here the server's answer is HELD, and the loading view must be on screen
// anyway (Next fetched it ahead, with the tab's link); then the answer is let
// go and the page arrives. Also: the Sports tab goes straight to its first
// place, and the old /sports address still redirects with a real 307.

const TABS = [
  { key: 'sports', url: /\/sports\/explore$/ },
  { key: 'live', url: /\/live$/ },
  { key: 'calendar', url: /\/calendar$/ },
  { key: 'profile', url: /\/athlete$/ },
] as const;

test('a tap on a tab shows its loading view while the server is still answering @mobile', async ({ page }) => {
  test.setTimeout(150_000);
  let hold = false;
  let held = 0;
  let release: () => void = () => undefined;
  let gate: Promise<void> = Promise.resolve();
  // Only the page's own answer is held: the prefetches of the links go through.
  await page.route(url => url.searchParams.has('_rsc'), async route => {
    if (hold && !route.request().headers()['next-router-prefetch']) {
      held += 1;
      await gate;
    }
    await route.continue().catch(() => undefined);
  });

  for (const tab of TABS) {
    await page.goto('/feed');
    await expect(page.locator('[data-tab-bar]')).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    gate = new Promise<void>(resolve => { release = resolve; });
    hold = true;
    held = 0;
    try {
      await page.locator(`[data-tab="${tab.key}"]`).click();
      await expect(page.locator('[data-route-loading]').first(), `${tab.key}: nothing on screen while the server answers`).toBeVisible({ timeout: 3_000 });
      expect(held, `${tab.key}: the server's answer was not held, so this proved nothing`).toBeGreaterThan(0);
    } finally {
      hold = false;
      release();
    }
    await expect(page).toHaveURL(tab.url);
    await expect(page.locator('[data-route-loading]')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`[data-tab="${tab.key}"]`)).toHaveAttribute('aria-current', 'page');
  }
});

test('the old /sports address still redirects, with a real 307 @mobile', async ({ page }) => {
  const res = await page.request.get('/sports', { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers().location).toContain('/sports/explore');
});
