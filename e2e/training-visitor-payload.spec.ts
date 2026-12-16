import sharp from 'sharp';
import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { seedTraining } from './helpers/training-seed';

// Training tab redesign, Task G (Dec 15 2026): what a VISITOR is sent, and what a visitor reads.
// Every view of the tab is opened as a visitor and every response about the athlete is read: none holds
// rest, effort, reps left, the planner's fields, muscles, a routine, a goal, a weigh-in row, a progress
// photo, or the privacy settings themselves. Then each privacy switch: the private line stands where the
// numbers were (never a zero), and with all of Training hidden there is one card. No visitor screen holds
// the app's owner words ("your", "Log", "Add", "Start"). Its own accounts.

const FORBIDDEN_KEYS = [
  'rest_seconds', 'restSeconds', 'rir', 'missed_reps', 'target_reps', 'suggested_weight', 'suggestion_reason', 'set_type_manual',
  'routine_id', 'primary_muscles', 'secondary_muscles', 'paused_seconds', 'paused_at', 'profile_hidden_at', 'last_activity_at',
  'trainingPrivacy', 'vitals_privacy', 'targetValue', 'startValue', 'storage_path', 'weightOnCharts',
];
const OWNER_WORDS = /\b(your|Log|Add|Start)\b/i;
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function visitorPayload(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const dark = process.env.EA_THEME === 'dark';
  const owner = await createQaUser({ displayName: 'Maya Private', firstName: 'Maya', lastName: 'Private' });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val', themePrefs: { mode: dark ? 'on' : 'off' } });
  const ownerState = await mintStorageState(owner);
  const visitorState = await mintStorageState(visitor);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const vApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctxV = await browser.newContext({ ...own, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  ctxV.setDefaultTimeout(30_000);
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/visitor-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}${dark ? '-dark' : ''}.png`);
  };
  let photoId: string | null = null;
  const privacy = (value: Record<string, boolean> | null) => admin.from('profiles').update({ vitals_privacy: value }).eq('id', owner.id);

  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();
    const seed = await seedTraining(api, { weeks: 3 });
    // The athlete's own things, each of which a visitor must never be sent: a fitness test (shared), a goal, a photo.
    expect((await api.post('/api/vitals', { data: { metric_key: 'mile_run', metric_category: 'conditioning', metric_label: 'Mile Run', unit: 'min', value: 348, value_display: '5:48', recorded_at: today() } })).ok()).toBe(true);
    const goal = await api.post('/api/training/goals', { data: { kind: 'lift', itemRef: 'bench_press', targetValue: 315 } });
    expect(goal.ok(), await readErrorBody(goal)).toBe(true);
    const goalId = (await goal.json()).goal?.id as string | undefined;
    const jpeg = await sharp({ create: { width: 60, height: 80, channels: 3, background: '#7c3aed' } }).jpeg().toBuffer();
    const intent = await api.post('/api/upload/post-media/intent', { data: { type: 'image/jpeg', size: jpeg.length } });
    expect(intent.ok(), await readErrorBody(intent)).toBe(true);
    const { path, signedUrl } = await intent.json();
    expect((await api.put(signedUrl, { data: jpeg, headers: { 'Content-Type': 'image/jpeg' } })).ok()).toBe(true);
    const photo = await api.post('/api/training/photos', { data: { path, takenOn: today() } });
    expect(photo.ok(), await readErrorBody(photo)).toBe(true);
    photoId = ((await (await api.get('/api/training/photos')).json()).photos[0] as { id: string }).id;

    // ── Every response about the athlete that the visitor's browser receives, on every view. ──
    const pageV = await ctxV.newPage();
    const seen: Array<{ url: string; body: string }> = [];
    const about = (url: string) => url.includes('/api/') && (url.includes(owner.id) || seed.workouts.some(id => url.includes(id)));
    pageV.on('response', response => {
      const url = response.url();
      if (!about(url) || !(response.headers()['content-type'] ?? '').includes('json')) return;
      void response.text().then(body => seen.push({ url, body })).catch(() => undefined);
    });
    const base = `/athlete/${owner.id}?tab=training`;
    const root = pageV.locator('[data-training-tab]');
    const words: Array<{ where: string; text: string }> = [];
    const open = async (where: string, search: string) => {
      await pageV.goto(`${base}${search}`);
      await expect(pageV.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 });
      // The page keeps a live connection open, so the network is never "idle": wait for the cards instead.
      await expect(root.locator('[data-training-skeleton]')).toHaveCount(0);
      await pageV.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => undefined);
      words.push({ where, text: await root.first().innerText() });
      expect(await fits(pageV), where).toBe(true);
    };
    await open('overview', '');
    await expect(pageV.locator('[data-strong-lift="bench_press"]')).toBeVisible();
    await expect(pageV.locator('[data-training-weeks]')).toBeVisible();
    await shot(pageV, 'overview');
    await open('progress', '&view=progress');
    await open('a lift', '&view=progress&lift=bench_press');
    await expect(pageV.locator('[data-lift-card="bench_press"]')).toBeVisible();
    await shot(pageV, 'lift');
    await open('records', '&view=progress&show=records');
    await open('body', '&view=progress&show=body');
    await open('muscles (not offered)', '&view=progress&show=muscles');
    await expect(pageV.locator('[data-training-progress-part="muscles"]')).toHaveCount(0);
    await open('calendar', '&view=calendar');
    await open('a workout', `&view=calendar&session=${seed.clipWorkout}`);
    await expect(pageV.locator('[data-workout-page]')).toBeVisible();
    await shot(pageV, 'workout');
    await open('routines (not offered)', '&view=routines');
    await expect(pageV.getByRole('tablist', { name: 'Training views' }).getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar']);

    // The athlete's own cards are on none of them.
    for (const hook of ['[data-training-start]', '[data-training-settings]', '[data-training-goals]', '[data-progress-photos]', '[data-body-weight]', '[data-training-focus]', '[data-training-new]', '[data-training-test-add]', '[data-training-log-past]']) {
      await expect(pageV.locator(hook), hook).toHaveCount(0);
    }

    expect(seen.length).toBeGreaterThan(8);
    for (const { url, body } of seen) {
      const name = url.replace(E2E_BASE_URL, '');
      for (const key of FORBIDDEN_KEYS) expect(body, `${name} holds ${key}`).not.toContain(`"${key}"`);
      // An activity's row keeps an `effort` key with nothing in it for a visitor: no effort VALUE leaves.
      expect(body, `${name} holds an effort`).not.toMatch(/"effort":\s*\d/);
      // No weigh-in row, no photo's address, no goal.
      expect(body, `${name} holds a body row`).not.toMatch(/"metric_category":\s*"body"/);
      expect(body, `${name} holds a photo`).not.toContain('progress/');
      if (goalId) expect(body, `${name} holds the goal`).not.toContain(goalId);
      if (photoId) expect(body, `${name} holds the photo`).not.toContain(photoId);
      for (const id of seed.routines) expect(body, `${name} holds a routine`).not.toContain(id);
    }

    // The routes the page never calls for a visitor answer nothing of the athlete's either.
    expect((await vApi.get(`/api/training/goals?profileId=${owner.id}`)).status()).toBe(404);
    expect((await vApi.get(`/api/training/photos/${photoId}/file`)).status()).toBe(404);
    expect((await (await vApi.get(`/api/training/photos?profileId=${owner.id}`)).json()).photos).toEqual([]);
    expect((await (await vApi.get(`/api/workout-routines?profileId=${owner.id}`)).json()).routines).toEqual([]);
    expect((await vApi.get(`/api/workout-routines/${seed.routines[0]}`)).ok()).toBe(false);
    expect(JSON.stringify(await (await vApi.get(`/api/workouts/muscles?profileId=${owner.id}`)).json())).not.toContain(seed.workouts[0]);

    // ── Workouts private: the line, in the reader's words, where the bars and the Calendar were. Never a zero. ──
    expect((await privacy({ hidden: false, body: false, records: false, workouts: true })).error).toBeNull();
    await open('overview, workouts private', '');
    await expect(pageV.locator('[data-training-private="workouts"]')).toHaveText('Maya keeps workouts private');
    await expect(pageV.locator('[data-training-weeks]')).toHaveCount(0);
    await expect(pageV.locator('[data-training-streak]')).toHaveCount(0);
    await expect(pageV.locator('[data-training-nothing]')).toHaveCount(0);
    expect(await root.innerText()).not.toMatch(/\b0 (days|lbs|kg|workouts|sessions)\b|hasn.t recorded/i);
    await shot(pageV, 'workouts-private');
    await open('calendar, workouts private', '&view=calendar');
    await expect(root).toContainText('Maya keeps workouts private');
    expect(await root.innerText()).not.toMatch(/\b0 (days|lbs|kg|workouts|sessions)\b|hasn.t recorded/i);
    expect((await vApi.get(`/api/workouts/${seed.clipWorkout}`)).ok()).toBe(false);

    // ── Bests private: no strongest lifts, no lift, no fitness test; nothing is left empty in their place. ──
    expect((await privacy({ hidden: false, body: false, records: true, workouts: false })).error).toBeNull();
    await open('overview, bests private', '');
    await expect(pageV.locator('[data-strong-lift]')).toHaveCount(0);
    await expect(pageV.locator('[data-training-weeks]')).toBeVisible();
    await open('progress, bests private', '&view=progress');
    await expect(pageV.locator('[data-training-test="mile_run"]')).toHaveCount(0);
    await expect(root).not.toContainText('5:48');
    const bests = await (await vApi.get(`/api/profile/${owner.id}/training/bests`)).text();
    expect(bests).not.toMatch(/"heaviest":\s*\d/);

    // ── Body private: no height and no weight, on the card or in any answer. ──
    expect((await privacy({ hidden: false, body: true, records: false, workouts: false })).error).toBeNull();
    const before = seen.length;
    await open('body, measurements private', '&view=progress&show=body');
    await expect(pageV.locator('[data-training-profile-card]')).not.toContainText('lbs');
    for (const { url, body } of seen.slice(before)) expect(body, url).not.toMatch(/"weight(Kg|Display)":\s*("?\d)/);

    // ── All of Training private: one card, and nothing else from the tab. ──
    expect((await privacy({ hidden: true, body: false, records: false, workouts: false })).error).toBeNull();
    await pageV.goto(base);
    await expect(pageV.locator('[data-training-tab="private"]')).toBeVisible({ timeout: 40_000 });
    await expect(pageV.locator('[data-training-private="all"]')).toContainText('Maya keeps training private');
    await expect(pageV.locator('[data-training-private="all"]')).toContainText('Nothing from this tab is shared.');
    await expect(pageV.getByRole('tablist', { name: 'Training views' })).toHaveCount(0);
    words.push({ where: 'all private', text: await root.innerText() });
    expect(await fits(pageV)).toBe(true);
    await shot(pageV, 'all-private');
    for (const url of [`/api/vitals?profileId=${owner.id}`, `/api/workouts?profileId=${owner.id}`, `/api/profile/${owner.id}/training/bests`, `/api/profile/${owner.id}/training/calendar?month=${today().slice(0, 7)}`]) {
      const body = await (await vApi.get(url)).text();
      expect(body, url).not.toContain(seed.workouts[0]);
      expect(body, url).not.toMatch(/"heaviest":\s*\d|"metric_key"/);
    }

    // ── No visitor screen holds the app's owner words (the athlete's own names are theirs to choose). ──
    for (const { where, text } of words) expect(text.match(OWNER_WORDS)?.[0] ?? null, `${where}: ${text.slice(0, 400)}`).toBeNull();
  } finally {
    if (photoId) await api.delete(`/api/training/photos/${photoId}`).catch(() => undefined);
    await ctxV.close();
    await api.dispose();
    await vApi.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training as a visitor: no response holds what is the athlete\'s alone; each private switch shows its line and no zero; no owner words';

test(NAME, async ({ browser }) => {
  test.setTimeout(420_000);
  await visitorPayload(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(420_000);
  await visitorPayload(browser, true);
});
