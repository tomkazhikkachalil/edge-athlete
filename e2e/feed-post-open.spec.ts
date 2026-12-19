import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { ownContextOptions } from './helpers/workouts';

// Dec 18 2026 (Tom): ONE way into a post from the feed, for every kind of
// post. A tap on the photo or on the stats block opens the post window (the
// popup the athlete page opens), on the photo that was tapped; inside it a
// tap on the photo opens the full-screen viewer. The arrows, a swipe and the
// buttons inside a stats block ("Sets") open nothing. The next photo is held
// ready before anyone swipes. The browser's Back closes the window and stays
// on the feed. Same-origin public images stand in for photos.

const photo = (url: string, order: number) => ({ url, type: 'image', sortOrder: order });

async function feedPostOpen(browser: Browser, phone: boolean) {
  const user = await createQaUser({ displayName: 'Open Cam', firstName: 'Open', lastName: 'Cam' });
  const storageState = await mintStorageState(user);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), storageState, extraHTTPHeaders: bypassHeaders() });
  const page = await ctx.newPage();
  const stamp = Date.now().toString(36);
  try {
    // A sport post (a stat line, one photo), then a shared workout (two photos): the workout is the newer one.
    let res = await api.post('/api/posts', {
      data: { caption: `Open sport ${stamp}`, visibility: 'public', postType: 'ice_hockey', media: [photo('/og-image.png', 0)], stats_data: { type: 'stat_line', sport_key: 'ice_hockey', date: '2026-12-01', opponent: 'Owls', result: 'W', stats: { goals: 1, assists: 2 } } },
    });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    res = await api.post('/api/posts', {
      data: { caption: `Open workout ${stamp}`, visibility: 'public', postType: 'general', postCategory: 'training', media: [photo('/og-image.png', 0), photo('/icon-512.png', 1)], stats_data: { type: 'workout_session', title: 'QA Push day', total_sets: 3, total_volume_lbs: 1500 } },
    });
    expect(res.ok(), await readErrorBody(res)).toBe(true);

    await page.goto('/feed');
    const workout = page.locator('[data-testid="post-card"]', { hasText: `Open workout ${stamp}` }).first();
    const sport = page.locator('[data-testid="post-card"]', { hasText: `Open sport ${stamp}` }).first();
    await expect(workout).toBeVisible({ timeout: 30_000 });
    const popup = page.locator('[data-post-detail]');
    const frame = workout.locator('[data-post-media-frame="workout"]');
    const counter = frame.locator('[data-post-media-counter]');

    // ── The next photo is held ready before any move; the previous one only after it. ──
    await workout.scrollIntoViewIfNeeded();
    await expect(frame.locator('[data-post-media-ready] img')).toHaveCount(1, { timeout: 20_000 });
    await expect(frame.locator('[data-post-media-ready] img')).toHaveAttribute('src', /icon-512/);

    // ── The arrows move the carousel and open nothing. ──
    await frame.getByRole('button', { name: 'Next image' }).click();
    await expect(counter).toHaveText('2 / 2');
    await expect(popup).toHaveCount(0);

    // ── A swipe moves it and opens nothing, even when the browser sends a click after it. ──
    const swiped = await frame.evaluate(el => {
      if (typeof Touch !== 'function' || typeof TouchEvent !== 'function') return false;
      const target = el.querySelector('[data-post-media-shown] button') ?? el;
      const box = target.getBoundingClientRect();
      const at = (x: number) => new Touch({ identifier: 1, target, clientX: x, clientY: box.top + box.height / 2 });
      let from: Touch;
      let to: Touch;
      try {
        from = at(box.left + box.width * 0.2);
        to = at(box.left + box.width * 0.8);
      } catch {
        // The harness's WebKit refuses a hand-built Touch ("Illegal constructor"): the rule is pinned in carousel.test.ts.
        return false;
      }
      target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [from], targetTouches: [from], changedTouches: [from] }));
      target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], targetTouches: [], changedTouches: [to] }));
      (target as HTMLElement).click();
      return true;
    });
    if (swiped) {
      // A drag to the right is "previous": back on the first photo, and no window.
      await expect(counter).toHaveText('1 / 2');
      await expect(popup).toHaveCount(0);
      await frame.getByRole('button', { name: 'Next image' }).click();
      await expect(counter).toHaveText('2 / 2');
      // Past the swipe's guard window, so the tap below is a tap.
      await page.waitForTimeout(500);
    }

    // ── This post carries no muscles: it says so, and has only the Sets key (Dec 18 2026). ──
    await expect(workout.locator('[data-post-no-muscles]')).toHaveText('No muscle data');
    await expect(workout.locator('[data-post-workout-keys] button')).toHaveText(['Sets']);

    // ── A button inside the stats block keeps its own job. ──
    await workout.locator('[data-post-sets-toggle]').click();
    await expect(workout.locator('[data-post-sets-toggle]')).toHaveAttribute('data-post-sets-toggle', 'open');
    await expect(popup).toHaveCount(0);

    // ── A tap on the photo opens the post window, on that photo, with the stats. No spinner: the post is there at once. ──
    await frame.locator('[data-post-media-shown] button').click();
    await expect(popup).toBeVisible();
    await expect(popup.locator('[data-post-workout-card]')).toBeVisible({ timeout: 2_000 });
    await expect(popup.locator('[data-post-media-counter]')).toHaveText('2 / 2');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const shot = async (name: string) => {
      if (!process.env.EA_SHOTS) return;
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${process.env.EA_SHOTS}/${name}-${test.info().project.name}.png` });
    };
    await shot('popup-workout');

    // ── Inside the window, a tap on the photo opens it full screen; Escape closes the viewer, not the window. ──
    await popup.locator('[data-post-media-shown] button').click();
    const viewer = page.locator('[data-post-media-viewer] [role="dialog"]');
    await expect(viewer).toBeVisible();
    await expect(viewer).toContainText('2 / 2');
    await shot('viewer');
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(popup).toBeVisible();

    // ── The browser's Back closes the window and stays on the feed. ──
    await page.goBack();
    await expect(popup).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/feed');
    await expect(workout).toBeVisible();

    // ── The stats block opens the same window; its own Close leaves no stray history entry. ──
    await workout.locator('[data-post-workout-title]').click();
    await expect(popup).toBeVisible();
    await popup.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(popup).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/feed');

    // ── A sport post opens the same way: from its stat card, and from its photo. ──
    await sport.scrollIntoViewIfNeeded();
    await sport.locator('[data-post-open-stats="sport"]').click();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(`Open sport ${stamp}`);
    await popup.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(popup).toHaveCount(0);
    await sport.locator('[data-post-media-shown] button').click();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(`Open sport ${stamp}`);
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(user.id);
  }
}

const NAME = 'the feed: a tap on a post\'s photo or stats opens the post window for a workout and a sport post alike; arrows, a swipe and inner buttons do not; the next photo is held ready; Back closes the window';

test(NAME, async ({ browser }) => {
  test.setTimeout(180_000);
  await feedPostOpen(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(180_000);
  await feedPostOpen(browser, true);
});
