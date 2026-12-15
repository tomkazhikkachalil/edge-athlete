import { test, expect, request as pwRequest, type Page } from './helpers/test';
import { savedAfter, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// The tablet, as it is today (Dec 14 2026, a pictures-first round: no app
// change). The app has two layouts and one switch, `lg` = 1024 px:
//   - held sideways (1180 x 820) a tablet is past the switch: the large-screen
//     layout, no bottom tab bar;
//   - held upright (820 x 1180) it is under the switch: the phone layout, with
//     the bottom tab bar.
// Three screens use the upright tablet's width from 768 px (Dec 14 2026, the
// switch itself stays at 1024): the live workout has its side column, Messages
// is a split pane (the list beside the thread, the tab bar kept), and the
// feed's post actions stay on one line.
// For each main screen this pins which layout the tablet gets, and that
// nothing runs off the side of the screen. With EA_SHOTS set it takes one
// picture per screen (a QA account, no real athlete).
// Runs only in the two tablet projects (@tablet).

const SCREENS: ReadonlyArray<{ key: string; path: string; ready: (page: Page) => Promise<void> }> = [
  { key: 'feed', path: '/feed', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'profile', path: '/athlete', ready: async page => { await expect(page.getByRole('heading', { name: 'Tab Taylor' }).first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'training', path: '/athlete?tab=training', ready: async page => { await expect(page.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 }); } },
  { key: 'sports', path: '/sports', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'calendar', path: '/calendar', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'live', path: '/live', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'messages', path: '/messages', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'notifications', path: '/notifications', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
  { key: 'settings', path: '/settings', ready: async page => { await expect(page.getByRole('banner').first()).toBeVisible({ timeout: 40_000 }); } },
];

const unticked = (n: number, reps: number, weight: number) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] });

test('the tablet today: sideways is the large-screen layout, upright is the phone layout, nothing runs off the side @tablet', async ({ browser }) => {
  test.setTimeout(420_000);
  const project = test.info().project;
  const viewport = project.use.viewport as { width: number; height: number };
  const large = viewport.width >= 1024;
  const owner = await createQaUser({ displayName: 'Tab Taylor', firstName: 'Tab', lastName: 'Taylor' });
  const peer = await createQaUser({ displayName: 'Pat Peer', firstName: 'Pat', lastName: 'Peer' });
  const state = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: state, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ viewport, hasTouch: true, storageState: state, extraHTTPHeaders: bypassHeaders() });
  let workout: string | null = null;
  const wide: string[] = [];
  try {
    const page = await ctx.newPage();
    const shot = async (key: string) => {
      if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/tablet-${key}-${project.name}.png`);
    };
    const check = async (key: string) => {
      // Which layout: the bottom tab bar is the phone layout's mark.
      const bar = page.locator('[data-tab-bar]');
      if (large) await expect(bar, `${key}: no tab bar on the large-screen layout`).toBeHidden();
      // The screen's own reads settle (no screen here polls fast enough to matter).
      await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) wide.push(`${key} (+${over}px)`);
      await shot(key);
    };

    for (const s of SCREENS) {
      await page.goto(s.path);
      await s.ready(page);
      if (!large && s.key === 'feed') await expect(page.locator('[data-tab-bar]'), 'upright: the phone layout, with its tab bar').toBeVisible({ timeout: 20_000 });
      await check(s.key);
    }

    // A live workout: the densest screen (the set rows, the timers).
    const res = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const s = (await res.json()).session;
    workout = s.id as string;
    const put = await api.put(`/api/workouts/${workout}/entries`, { data: { savedAt: savedAfter(s), exercises: [
      { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [unticked(1, 5, 100), unticked(2, 5, 100), unticked(3, 5, 100)] },
      { name: 'Squat', exerciseKey: 'squat', category: 'strength', notes: null, sets: [unticked(1, 5, 185), unticked(2, 5, 185)] },
    ] } });
    expect(put.ok(), await readErrorBody(put)).toBe(true);
    await page.goto(`/app/workout/${workout}`);
    await expect(page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) })).toBeVisible({ timeout: 30_000 });
    // Both ways up: the side column (the clock, Rest, Stopwatch and Finish beside the sets), no pinned bar.
    await expect(page.locator('[data-workout-editor-layout]')).toHaveAttribute('data-workout-editor-layout', 'side');
    await expect(page.locator('[data-workout-controls-layout]')).toHaveAttribute('data-workout-controls-layout', 'side');
    const panel = (await page.locator('.ea-gym-panel', { has: page.getByRole('heading', { name: 'Bench Press' }) }).boundingBox())!;
    const controls = (await page.locator('[data-workout-controls-layout]').boundingBox())!;
    expect(controls.x, 'the controls sit to the right of the sets').toBeGreaterThanOrEqual(panel.x + panel.width);
    // It still works: a set ticks.
    await page.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(page.locator('[data-set-done]')).toHaveCount(1, { timeout: 15_000 });
    await check('workout');
    // The workout goes before the thread: left in progress, its reopen prompt and resume pill cover the next screen.
    await api.delete(`/api/workouts/${workout}`);
    workout = null;

    // Messages with a thread open: a split pane both ways up. The list stays beside the thread, the app header
    // stays, the thread has no Back, and upright the tab bar stays (the thread no longer owns the bottom edge).
    const conv = await api.post('/api/messages', { data: { type: 'direct', participantId: peer.id } });
    expect(conv.ok(), await readErrorBody(conv)).toBe(true);
    const conversationId = (await conv.json()).conversationId as string;
    const sent = await api.post(`/api/messages/${conversationId}/messages`, { data: { type: 'text', content: 'qa-tablet-hello' } });
    expect(sent.ok(), await readErrorBody(sent)).toBe(true);
    await page.goto(`/messages?c=${conversationId}`);
    const shell = page.locator('[data-thread-shell]');
    await expect(shell).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-thread-list]').getByText('qa-tablet-hello', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('banner').first()).toBeVisible();
    await expect(page.getByPlaceholder('Search conversations…')).toBeVisible();
    await expect(shell.getByRole('button', { name: 'Back' })).toBeHidden();
    const shellBox = (await shell.boundingBox())!;
    expect(shellBox.x, 'the thread sits beside the list').toBeGreaterThan(200);
    if (!large) {
      const bar = page.locator('[data-tab-bar]');
      await expect(bar, 'upright: the tab bar stays with a thread open').toBeVisible();
      const barBox = (await bar.boundingBox())!;
      expect(shellBox.y + shellBox.height, 'the composer ends above the tab bar').toBeLessThanOrEqual(barBox.y + 1);
    }
    // It still works: a message sends from the split pane.
    const field = page.locator('[data-composer]').locator('textarea').first();
    await field.fill('qa-tablet-reply');
    await field.press('Enter');
    await expect(page.locator('[data-thread-list]').getByText('qa-tablet-reply', { exact: true })).toBeVisible({ timeout: 20_000 });
    await check('thread');

    expect(wide, 'screens wider than the tablet').toEqual([]);
  } finally {
    if (workout) await api.delete(`/api/workouts/${workout}`).catch(() => undefined);
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(peer.id);
  }
});
