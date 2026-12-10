import { expect, type Locator, type Page } from '@playwright/test';

// ── Seeding a live workout's entries (Oct 18 2026) ──────────────────────────
// A live session's entries save is skipped as stale when its savedAt is not
// after the session's last_activity_at (entries-stale.ts, migration 256) —
// and a new session stamps that with the SERVER's clock. Seeding with this
// machine's Date.now() lost the race on production (a fast answer and a Mac
// ~0.1 s behind: the save came back { stale: true } and the workout opened
// empty). A seed stamps itself just after the session's own stamp instead.

// ── The workout's slide actions (the redesign, Dec 8 2026) ──────────────────
// Start and Post are slides (SlideToConfirm, tone "gym"): a pointer's click on
// the key does nothing by design. A walk that only needs the action taken uses
// the key's keyboard path; `slideDrag` is the gesture itself.

/** Confirm a slide through its key's keyboard path (Enter), once it is ready. */
export async function slideConfirm(key: Locator): Promise<void> {
  await expect(key).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
  await key.focus();
  await key.press('Enter');
}

/** Drag a slide's key to the end of its track and let go. */
export async function slideDrag(page: Page, key: Locator): Promise<void> {
  await expect(key).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
  const track = key.locator('xpath=ancestor::*[@data-slide-track][1]');
  const k = (await key.boundingBox())!;
  const t = (await track.boundingBox())!;
  const x = k.x + k.width / 2;
  const y = k.y + k.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (t.width - k.width - 8), y, { steps: 12 });
  await page.mouse.up();
}

/**
 * Open a posted workout's "Sets" (the redesign, Dec 8 2026; was "Details") and
 * every line in it, so each exercise's per-set card is on screen. `scope` is
 * the post card or the post detail modal.
 */
export async function openPostSets(scope: Locator): Promise<void> {
  await scope.locator('[data-post-sets-toggle="closed"]').click();
  const lines = scope.locator('[data-post-set-line]');
  await expect(lines.first()).toBeVisible({ timeout: 20_000 });
  const count = await lines.count();
  for (let i = 0; i < count; i++) {
    if ((await lines.nth(i).getAttribute('aria-expanded')) !== 'true') await lines.nth(i).click();
  }
}

/** A savedAt the server can never call stale for a session just started. */
export function savedAfter(session: { last_activity_at?: string | null }): number {
  const stamp = session.last_activity_at ? Date.parse(session.last_activity_at) : NaN;
  return Number.isFinite(stamp) ? Math.max(Date.now(), stamp + 1) : Date.now();
}

/**
 * A picture of the whole page as a person would see it on a screen that tall.
 * `fullPage: true` stitches a scrolled page, so a fixed header and a fixed
 * bottom bar land across the middle of the content; a tall window puts them
 * at the top and the bottom, where they are.
 */
export async function tallShot(page: Page, path: string): Promise<void> {
  const size = page.viewportSize();
  if (!size) return;
  await page.evaluate(() => window.scrollTo(0, 0));
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path });
  await page.setViewportSize(size);
}

/**
 * The options for a context a test opens itself (its own account), so that it
 * is still the PROJECT's browser: `browser.newContext()` starts from nothing,
 * which would drop the Pixel profile, touch, Brave's CSP bypass and — on
 * WebKit — the service-worker block the harness needs (playwright.config.ts).
 * A phone test keeps the project's own screen when the project is a device;
 * otherwise it is the house floor, 375 px. A large-screen test is 1280 px.
 */
export function ownContextOptions(use: Record<string, unknown>, phone: boolean): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const key of ['userAgent', 'deviceScaleFactor', 'isMobile', 'hasTouch', 'serviceWorkers', 'bypassCSP', 'permissions']) {
    if (use[key] !== undefined) kept[key] = use[key];
  }
  const device = use.isMobile === true && use.viewport ? use.viewport : null;
  return { ...kept, viewport: phone ? device ?? { width: 375, height: 812 } : { width: 1280, height: 800 } };
}
