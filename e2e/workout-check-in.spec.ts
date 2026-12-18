import { test, expect, type Page } from './helpers/test';
import { adminClient, apiAs, E2E_TARGET, loadQaUser, readErrorBody } from './helpers/qa-user';
import { slideConfirm } from './helpers/workouts';

// Dec 17 2026: a workout left open recorded everything up to Finish (one read
// 45 hours). Now a quiet workout asks "Still working out?", Finish after a
// quiet stretch asks when it ended, 32 hours is the most one can record, and
// a finished workout's time can be corrected.

const H = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();

type Api = Awaited<ReturnType<typeof apiAs>>;

/** A live workout whose start and last activity lie in the past. */
async function agedWorkout(api: Api, startedAgoMs: number, quietMs: number): Promise<string> {
  const started = await api.post('/api/workouts', { data: { mode: 'live', title: 'QA Check-in' } });
  expect(started.ok(), await readErrorBody(started)).toBe(true);
  const id = (await started.json()).session.id as string;
  const now = Date.now();
  const { error } = await adminClient().from('workout_sessions').update({ started_at: iso(now - startedAgoMs), last_activity_at: iso(now - quietMs) }).eq('id', id);
  expect(error).toBeNull();
  return id;
}

const sessionOf = async (api: Api, id: string) => (await (await api.get(`/api/workouts/${id}`)).json()).session as { status: string; duration_seconds: number | null; started_at: string; ended_at: string; last_activity_at: string };
const dialog = (page: Page, hook: string) => page.locator(`[data-workout-time-dialog="${hook}"]`);

async function fitsTheScreen(page: Page, hook: string) {
  const box = await dialog(page, hook).locator('[role="dialog"]').boundingBox();
  const view = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(view.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(view.height);
}

test('a quiet workout asks; leaving the page is not activity; "no" records the last set\'s time; the time can be corrected @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(150_000);
  const api = await apiAs('state.json');
  let id = '';
  try {
    id = await agedWorkout(api, 14 * H, 12 * H);
    const before = (await sessionOf(api, id)).last_activity_at;

    // Opened and left unanswered: the page going away must not count as a set.
    await page.goto(`/app/workout/${id}`);
    await expect(dialog(page, 'check-in-open')).toBeVisible({ timeout: 20_000 });
    await fitsTheScreen(page, 'check-in-open');
    await page.reload();
    await expect(dialog(page, 'check-in-open')).toBeVisible({ timeout: 20_000 });
    expect((await sessionOf(api, id)).last_activity_at).toBe(before);

    // "No, I finished at …": two hours, not fourteen.
    await expect(page.locator('[data-check-in-last]')).toContainText('2 h');
    await expect(page.locator('[data-check-in-now]')).toContainText('14 h');
    await page.locator('[data-check-in-last]').click();
    await page.waitForURL(`**/app/workout/${id}?step=summary`, { timeout: 20_000 });
    const done = await sessionOf(api, id);
    expect(done.status).toBe('completed');
    expect(Math.abs((done.duration_seconds ?? 0) - 7200)).toBeLessThanOrEqual(2);

    // The time, corrected from the editor.
    await page.goBack();
    await page.locator('[data-workout-edit-time]').click();
    await expect(dialog(page, 'edit')).toBeVisible();
    await page.locator('[data-workout-time-hours]').fill('33');
    await page.locator('[data-workout-time-save]').click();
    await expect(page.locator('[data-workout-time-error]')).toContainText('32 hours');
    await page.locator('[data-workout-time-hours]').fill('1');
    await page.locator('[data-workout-time-minutes]').fill('15');
    await page.locator('[data-workout-time-save]').click();
    await expect(dialog(page, 'edit')).toBeHidden({ timeout: 15_000 });
    const fixed = await sessionOf(api, id);
    expect(fixed.duration_seconds).toBe(4500);
    expect(Date.parse(fixed.ended_at) - Date.parse(fixed.started_at)).toBe(4500_000);
  } finally {
    if (id) await api.delete(`/api/workouts/${id}`);
    await api.dispose();
  }
});

test('a workout started by a tap stores the zone the browser is in (347) @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(90_000);
  const api = await apiAs('state.json');
  let id = '';
  try {
    await page.goto('/app/workout/start');
    await slideConfirm(page.locator('[data-workout-start]'));
    await page.waitForURL(/\/app\/workout\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    id = page.url().match(/\/app\/workout\/([0-9a-f-]{36})/)![1];
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(zone).toBeTruthy();
    expect((await adminClient().from('workout_sessions').select('time_zone').eq('id', id).single()).data?.time_zone).toBe(zone);
  } finally {
    if (id) await api.delete(`/api/workouts/${id}`);
    await api.dispose();
  }
});

// Production only, and only when asked (E2E_WAIT_FOR_SCHEDULE=1): the schedule
// runs every 10 minutes, so this waits for it. Staging has no schedule.
test('the schedule itself sends the bell on production', async () => {
  test.skip(E2E_TARGET !== 'prod' || process.env.E2E_WAIT_FOR_SCHEDULE !== '1', 'waits up to 13 minutes for production\'s own schedule');
  test.setTimeout(15 * 60_000);
  const api = await apiAs('state.json');
  const me = loadQaUser('user.json');
  let id = '';
  try {
    id = await agedWorkout(api, 4 * H, 3.2 * H);
    const hourIn = (zone: string) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    const day = ['Pacific/Auckland', 'Asia/Kolkata', 'Europe/London', 'America/Toronto', 'America/Los_Angeles', 'Pacific/Honolulu'].find(z => hourIn(z) >= 9 && hourIn(z) < 20)!;
    expect((await adminClient().from('workout_sessions').update({ time_zone: day }).eq('id', id)).error).toBeNull();
    await expect
      .poll(async () => ((await adminClient().from('notifications').select('id').eq('user_id', me.id).eq('metadata->>check_in_workout_id', id)).data ?? []).length, { timeout: 13 * 60_000, intervals: [30_000] })
      .toBe(1);
  } finally {
    if (id) await api.delete(`/api/workouts/${id}`);
    await api.dispose();
  }
});

test('"yes" keeps it open and is remembered; Finish after a quiet hour asks when; a race with nothing logged takes a typed time @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(150_000);
  const api = await apiAs('state.json');
  let id = '';
  try {
    id = await agedWorkout(api, 5 * H, 5 * H);
    await page.goto(`/app/workout/${id}`);
    await expect(dialog(page, 'check-in-open')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-check-in-last]'), 'nothing was logged: there is no last set to end at').toHaveCount(0);
    await page.locator('[data-check-in-keep]').click();
    await expect(dialog(page, 'check-in-open')).toBeHidden();
    await expect.poll(async () => Date.now() - Date.parse((await sessionOf(api, id)).last_activity_at), { timeout: 15_000 }).toBeLessThan(60_000);
    await page.reload();
    await expect(page.locator('[data-live-clock]')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1_000);
    await expect(dialog(page, 'check-in-open')).toHaveCount(0);

    // Quiet for two hours: opening says nothing, Finish asks.
    await adminClient().from('workout_sessions').update({ last_activity_at: iso(Date.now() - 2 * H) }).eq('id', id);
    await page.reload();
    await expect(page.locator('[data-live-clock]')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(dialog(page, 'check-in-finish')).toBeVisible();
    await fitsTheScreen(page, 'check-in-finish');
    await page.locator('[data-check-in-other]').click();
    await page.locator('[data-workout-time-hours]').fill('9');
    await page.locator('[data-workout-time-save]').click();
    await expect(page.locator('[data-workout-time-error]')).toContainText('longer than this workout has been open');
    await page.locator('[data-workout-time-hours]').fill('4');
    await page.locator('[data-workout-time-minutes]').fill('10');
    await page.locator('[data-workout-time-save]').click();
    await page.waitForURL(`**/app/workout/${id}?step=summary`, { timeout: 20_000 });
    expect((await sessionOf(api, id)).duration_seconds).toBe(15_000);
  } finally {
    if (id) await api.delete(`/api/workouts/${id}`);
    await api.dispose();
  }
});

test('the server records at most 32 hours; the bell asks once per quiet stretch; the question past 32 hours offers no "just now"', async ({ page }) => {
  test.setTimeout(90_000);
  const api = await apiAs('state.json');
  const me = loadQaUser('user.json');
  let id = '';
  try {
    id = await agedWorkout(api, 45 * H, 4 * H);
    const secret = process.env.CRON_SECRET;
    // Production's own schedule sends its bells; only staging is run by hand.
    if (secret && E2E_TARGET !== 'prod') {
      const bells = async () => ((await adminClient().from('notifications').select('id, title').eq('user_id', me.id).eq('metadata->>check_in_workout_id', id)).data ?? []);
      for (let run = 0; run < 2; run += 1) {
        const res = await api.get('/api/cron/reminders', { headers: { Authorization: `Bearer ${secret}` } });
        expect(res.ok(), await readErrorBody(res)).toBe(true);
        expect(await bells()).toEqual([expect.objectContaining({ title: 'Still working out?' })]);
      }
      // Quiet hours (347): "yes" starts a new quiet stretch and stores the zone. Where it is night, no bell; where it is day, one more.
      const hourIn = (zone: string) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
      const zones = ['Pacific/Auckland', 'Asia/Kolkata', 'Europe/London', 'America/Toronto', 'America/Los_Angeles', 'Pacific/Honolulu'];
      const night = zones.find(z => hourIn(z) >= 23 || hourIn(z) < 7)!;
      const day = zones.find(z => hourIn(z) >= 9 && hourIn(z) < 21)!;
      const quietAgain = async (zone: string, agoMs: number) => {
        const yes = await api.patch(`/api/workouts/${id}`, { data: { stillGoing: { at: iso(Date.now() - agoMs), timeZone: zone } } });
        expect(yes.ok(), await readErrorBody(yes)).toBe(true);
        expect((await adminClient().from('workout_sessions').select('time_zone').eq('id', id).single()).data?.time_zone).toBe(zone);
        const res = await api.get('/api/cron/reminders', { headers: { Authorization: `Bearer ${secret}` } });
        expect(res.ok(), await readErrorBody(res)).toBe(true);
        return (await res.json()).checkIns as { held: number };
      };
      expect((await quietAgain(night, 3.5 * H)).held).toBeGreaterThanOrEqual(1);
      expect(await bells()).toHaveLength(1);
      await quietAgain(day, 3.2 * H);
      expect(await bells()).toHaveLength(2);
      const bad = await api.patch(`/api/workouts/${id}`, { data: { stillGoing: { at: iso(Date.now() - 3.1 * H), timeZone: 'Mars/Olympus' } } });
      expect(bad.ok(), await readErrorBody(bad)).toBe(true);
      expect((await adminClient().from('workout_sessions').select('time_zone').eq('id', id).single()).data?.time_zone).toBe(day);
    }
    await page.goto(`/app/workout/${id}`);
    await expect(dialog(page, 'check-in-open')).toContainText('passed 32 hours', { timeout: 20_000 });
    await expect(page.locator('[data-check-in-now]')).toHaveCount(0);
    await fitsTheScreen(page, 'check-in-open');
    const fin = await api.patch(`/api/workouts/${id}`, { data: { finish: { endedAt: new Date().toISOString() } } });
    expect(fin.ok(), await readErrorBody(fin)).toBe(true);
    expect((await fin.json()).session.duration_seconds).toBe(32 * 3600);
  } finally {
    if (id) await api.delete(`/api/workouts/${id}`);
    await api.dispose();
  }
});
