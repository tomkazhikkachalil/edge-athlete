import { test, expect, type Page } from './helpers/test';

/**
 * `/` and a remembered profile that says "not onboarded" (Dec 11 2026).
 *
 * The device keeps a copy of the account's profile and paints it before the
 * network answers. `/` routes a signed-in account on `onboarded_at`, so a copy
 * taken BEFORE the account finished its first run sent an onboarded account
 * back to the first-run door (an organizer to /club/start, an athlete to
 * /onboarding) whenever the copy won the race with the fresh read. That was
 * the intermittent failure of club-signup-door.
 *
 * Proven the hard way: the device's copy is made stale by hand, the fresh
 * profile read is held back, and `/` must still never visit a first-run door.
 */

const PROFILE_READ = /\/rest\/v1\/profiles(\?|$)/;
const FIRST_RUN_DOORS = /\/onboarding|\/club\/start|\/app\/guardian\/add-athlete/;

async function staleCopyThenHome(page: Page) {
  // One ordinary open leaves the account's copy on the device.
  await page.goto('/feed');
  await expect
    .poll(() => page.evaluate(() => Object.keys(window.localStorage).some((k) => k.startsWith('ea:hyd:v1:') && k.endsWith(':profile'))), { timeout: 30_000 })
    .toBe(true);

  // The app reads the profile more than once on an open, and each read
  // rewrites the copy: every read from here on is held, and the ones already
  // on the wire get a moment to land, so the stale copy below stays stale.
  let held = 0;
  await page.route(PROFILE_READ, async (route) => {
    held += 1;
    await new Promise((r) => setTimeout(r, 3_000));
    await route.continue();
  });
  await page.waitForTimeout(2_000);

  // The copy as it was before the first run finished.
  const hadStamp = await page.evaluate(() => {
    const key = Object.keys(window.localStorage).find((k) => k.startsWith('ea:hyd:v1:') && k.endsWith(':profile'))!;
    const envelope = JSON.parse(window.localStorage.getItem(key)!);
    const had = !!envelope.value.onboarded_at;
    envelope.value.onboarded_at = null;
    window.localStorage.setItem(key, JSON.stringify(envelope));
    return had;
  });
  expect(hadStamp, 'the QA account is onboarded').toBe(true);

  // The fresh read is slow (held above), so the remembered copy is all `/`
  // has at first.
  held = 0;
  const visited: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });

  const asked = Date.now();
  await page.goto('/');
  await page.waitForURL((url) => url.pathname !== '/', { timeout: 30_000 });
  const waited = Date.now() - asked;
  await page.unroute(PROFILE_READ);

  // The page really did wait on the held read, not on luck.
  expect(held, 'the fresh profile read was held').toBeGreaterThanOrEqual(1);
  expect(waited, `left / after ${waited} ms`).toBeGreaterThanOrEqual(2_500);

  expect(visited.filter((p) => FIRST_RUN_DOORS.test(p)), `visited: ${visited.join(' → ')}`).toEqual([]);
  expect(new URL(page.url()).pathname).not.toMatch(FIRST_RUN_DOORS);
}

test('`/` with a stale "not onboarded" copy on the device waits for the fresh profile, never a first-run door', async ({ page }) => {
  test.setTimeout(90_000);
  await staleCopyThenHome(page);
});

test('`/` with a stale "not onboarded" copy on the device waits for the fresh profile, never a first-run door @mobile', async ({ page }) => {
  test.setTimeout(90_000);
  await staleCopyThenHome(page);
});
