import { test, expect, request as pwRequest, type Page } from './helpers/test';
import { savedAfter, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { seedTraining } from './helpers/training-seed';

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
// Runs only in the two tablet projects (@tablet). Both tests are @smoke too
// (Dec 16 2026, Tom: the tablet tests run in CI): the smoke job runs them in
// `tablet-landscape` and `tablet-portrait` on every PR, so a change that breaks
// a tablet layout fails its checks instead of waiting for a hand run.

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

test('the tablet today: sideways is the large-screen layout, upright is the phone layout, nothing runs off the side @tablet @smoke', async ({ browser }) => {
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

    // With a workout in progress the resume pill is on every page, but under 1024 px it floats where the message
    // box is: an open conversation goes without it (Dec 16 2026). The list keeps it; so does the large screen.
    const again = await api.post('/api/workouts', { data: { mode: 'live' } });
    expect(again.ok(), await readErrorBody(again)).toBe(true);
    workout = (await again.json()).session.id as string;
    const pill = page.locator('[data-resume-pill]');
    const notNow = page.getByRole('button', { name: 'Not now' });
    await page.goto('/messages');
    await notNow.click({ timeout: 20_000 }).catch(() => undefined);
    await expect(pill).toBeVisible({ timeout: 20_000 });
    await page.goto(`/messages?c=${conversationId}`);
    await expect(page.locator('[data-composer]')).toBeVisible({ timeout: 30_000 });
    await notNow.click({ timeout: 3_000 }).catch(() => undefined);
    if (large) await expect(pill).toBeVisible();
    else await expect(pill).toHaveCount(0);

    expect(wide, 'screens wider than the tablet').toEqual([]);
  } finally {
    if (workout) await api.delete(`/api/workouts/${workout}`).catch(() => undefined);
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(peer.id);
  }
});

// The Training tab (redesigned Dec 14 to 16 2026 at two widths, 375 and 1280) on a tablet, both ways up:
// every view, the Workout page and the routine builder, with the redesign's own seed. Nothing runs off
// the side; with EA_SHOTS set, one picture per view.
test('the Training tab on a tablet: every view, the Workout page and the builder fit @tablet @smoke', async ({ browser }) => {
  test.setTimeout(420_000);
  const project = test.info().project;
  const viewport = project.use.viewport as { width: number; height: number };
  const owner = await createQaUser({ displayName: 'Tab Trainer', firstName: 'Tab', lastName: 'Trainer' });
  const state = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: state, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ viewport, hasTouch: true, storageState: state, extraHTTPHeaders: bypassHeaders() });
  const wide: string[] = [];
  try {
    // Four weeks, not the seed's eight: every view has what it draws, at half the writes (this runs on every PR).
    const seed = await seedTraining(api, { weeks: 4 });
    const page = await ctx.newPage();
    const views: ReadonlyArray<{ key: string; search: string }> = [
      { key: 'overview', search: '?tab=training' },
      { key: 'progress', search: '?tab=training&view=progress' },
      { key: 'lift', search: '?tab=training&view=progress&lift=bench_press' },
      { key: 'muscles', search: '?tab=training&view=progress&show=muscles' },
      { key: 'records', search: '?tab=training&view=progress&show=records' },
      { key: 'body', search: '?tab=training&view=progress&show=body' },
      { key: 'calendar', search: '?tab=training&view=calendar' },
      { key: 'workoutpage', search: `?tab=training&view=calendar&session=${seed.clipWorkout}` },
      { key: 'routines', search: '?tab=training&view=routines' },
      { key: 'builder', search: `?tab=training&view=routines&routine=${seed.routines[0]}` },
    ];
    for (const v of views) {
      await page.goto(`/athlete${v.search}`);
      await expect(page.locator('[data-training-tab="ready"]')).toBeVisible({ timeout: 40_000 });
      await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 0) wide.push(`${v.key} (+${over}px)`);
      // Sideways (1024 to 1279 px): two columns, the profile card, Start and the tabs on the left (320 px), the
      // open view on the right. Upright: one column, the view under the tabs. The three-column Overview is 1280's.
      const profile = (await page.locator('[data-training-column="profile"]').boundingBox())!;
      const open = (await page.locator('[data-training-column="view"]').boundingBox())!;
      await expect(page.locator('[data-training-tab="ready"]')).toHaveAttribute('data-training-layout', 'column');
      if (viewport.width >= 1024) {
        // The top bar from 1152 px: the search box is its full 256 px again (112 px between 1024 and 1151).
        const box = (await page.getByRole('banner').first().getByRole('button', { name: 'Search' }).first().boundingBox())!;
        expect(Math.round(box.width), `${v.key}: the search box`).toBe(256);
        expect(Math.round(profile.width), `${v.key}: the first column`).toBe(320);
        expect(open.x, `${v.key}: the view beside the first column`).toBeGreaterThanOrEqual(profile.x + profile.width);
        expect(Math.abs(open.y - profile.y), `${v.key}: the columns start level`).toBeLessThan(4);
      } else {
        expect(open.y, `${v.key}: the view under the tabs`).toBeGreaterThanOrEqual(profile.y + profile.height - 1);
      }
      if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/tablet-training-${v.key}-${project.name}.png`);
    }
    // 1024 px, the narrowest width with the two columns (a small tablet held sideways): the densest views still fit.
    if (viewport.width >= 1024) {
      await page.setViewportSize({ width: 1024, height: 768 });
      for (const v of views.filter(x => ['overview', 'lift', 'muscles', 'workoutpage'].includes(x.key))) {
        await page.goto(`/athlete${v.search}`);
        await expect(page.locator('[data-training-tab="ready"]')).toBeVisible({ timeout: 40_000 });
        await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
        await page.waitForTimeout(800);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (over > 0) wide.push(`${v.key} at 1024 (+${over}px)`);
        const profile = (await page.locator('[data-training-column="profile"]').boundingBox())!;
        const open = (await page.locator('[data-training-column="view"]').boundingBox())!;
        expect(open.x, `${v.key} at 1024: the view beside the first column`).toBeGreaterThanOrEqual(profile.x + profile.width);
        // The top bar at 1024: the nav links end before the search box starts (they ran under it, Dec 16 2026).
        const nav = (await page.getByRole('banner').first().locator('nav').first().boundingBox())!;
        const search = (await page.getByRole('banner').first().getByRole('button', { name: 'Search' }).first().boundingBox())!;
        expect(nav.x + nav.width, `${v.key} at 1024: the nav ends before the search box`).toBeLessThanOrEqual(search.x);
        expect(Math.round(search.width), `${v.key} at 1024: the search box`).toBe(112);
        if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/tablet-training-${v.key}-1024.png`);
      }
    }
    expect(wide, 'Training views wider than the tablet').toEqual([]);
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
  }
});
