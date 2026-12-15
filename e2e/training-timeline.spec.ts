import { test, expect, request as pwRequest } from './helpers/test';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState } from './helpers/qa-user';

// Training's timeline ("one wave", phase 2, Nov 2026) read one narrow row a session; its Year → Month → Week
// levels became the Calendar's month grid (Training tab redesign, Task D, Dec 15 2026). A month has its own
// address, the old addresses land on a month, a workout opens its own page and Back returns to the month.
// A visitor never receives a hidden or undecided workout.

test('the timeline read and the Calendar\'s months: a month by its address, the old addresses, a workout\'s page and Back; a visitor never gets a hidden or undecided workout @mobile', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await createQaUser({ displayName: 'Tia Timeline', firstName: 'Tia', lastName: 'Timeline' });
  const visitor = await createQaUser({ displayName: 'Vic Visitor', firstName: 'Vic', lastName: 'Visitor' });
  const admin = adminClient();
  const ownerState = await mintStorageState(owner);
  const visitorState = await mintStorageState(visitor);
  const ownerApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const visitorApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState: visitorState, viewport: { width: 375, height: 812 }, extraHTTPHeaders: bypassHeaders() });
  try {
    const { error: visErr } = await admin.from('profiles').update({ visibility: 'public' }).eq('id', owner.id);
    expect(visErr, visErr?.message).toBeNull();

    // Fixed days at noon UTC (the same calendar day in any zone the suite runs in). Nov 10 2025 is a Monday.
    const decided = new Date().toISOString();
    const row = (day: string, title: string, extra: Record<string, unknown> = {}) => {
      const started = `${day}T12:00:00.000Z`;
      return { profile_id: owner.id, title, status: 'completed', source: 'manual', started_at: started, ended_at: new Date(Date.parse(started) + 1800_000).toISOString(), duration_seconds: 1800, last_activity_at: started, share_decided_at: decided as string | null, profile_hidden_at: null as string | null, ...extra };
    };
    const { data: inserted, error: insErr } = await admin.from('workout_sessions').insert([
      row('2025-11-10', 'QA tl A', { effort: 6 }),
      row('2025-11-12', 'QA tl B'),
      row('2025-11-30', 'QA tl C'),
      row('2025-12-01', 'QA tl D'),
      row('2025-03-05', 'QA tl E'),
      row('2024-06-03', 'QA tl F'),
      row('2025-11-11', 'QA tl hidden', { profile_hidden_at: decided }),
      row('2025-11-13', 'QA tl undecided', { share_decided_at: null }),
      // One a minute ago: this week's, whenever the suite runs — the Overview's doors need a current week.
      { ...row('2025-01-01', 'QA tl now'), started_at: new Date(Date.now() - 60_000).toISOString(), ended_at: new Date().toISOString(), duration_seconds: 60 },
    ]).select('id, title');
    expect(insErr, insErr?.message).toBeNull();
    const idOf = (title: string) => (inserted ?? []).find(r => r.title === title)!.id as string;

    // ── The API: one narrow row a session; the visitor's seven, the owner's nine.
    const res = await visitorApi.get(`/api/profile/${owner.id}/training/timeline`);
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('private, no-store');
    const seen = (await res.json()) as { sessions: Array<Record<string, unknown>>; isOwner: boolean };
    expect(seen.isOwner).toBe(false);
    expect(seen.sessions).toHaveLength(7);
    expect(seen.sessions.map(s => s.id)).not.toContain(idOf('QA tl hidden'));
    expect(seen.sessions.map(s => s.id)).not.toContain(idOf('QA tl undecided'));
    expect(Object.keys(seen.sessions[0]).sort()).toEqual(['distanceM', 'id', 'kind', 'seconds', 'startedAt', 'title']);
    expect(((await (await ownerApi.get(`/api/profile/${owner.id}/training/timeline`)).json()) as { sessions: unknown[] }).sessions).toHaveLength(9);
    expect((await visitorApi.get('/api/profile/00000000-0000-4000-8000-000000000000/training/timeline')).status()).toBe(404);
    // The Workouts privacy aspect hides it from the visitor.
    await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id);
    const hid = (await (await visitorApi.get(`/api/profile/${owner.id}/training/timeline`)).json()) as { sessions: unknown[]; hidden?: boolean };
    expect(hid.hidden).toBe(true);
    expect(hid.sessions).toHaveLength(0);
    await admin.from('profiles').update({ vitals_privacy: null }).eq('id', owner.id);

    // ── The screen, at phone width, as the visitor. The year / month / week levels became the Calendar's month
    // grid (Training tab redesign, Task D, Dec 15 2026): a month by its own address, the old addresses on a month.
    const page = await ctx.newPage();
    const cal = page.locator('[data-training-calendar]');
    const dots = (day: string) => cal.locator(`[data-calendar-day="${day}"] [data-calendar-dots]`);
    await page.goto(`/athlete/${owner.id}?tab=training&view=calendar&month=2025-11`);
    await expect(cal).toHaveAttribute('data-training-calendar', '2025-11', { timeout: 30_000 });
    await expect(cal.locator('[data-calendar-month]')).toHaveText('November 2025');
    // The three shared days carry a dot; the hidden (11th) and the undecided (13th) workout's days carry none.
    for (const day of ['2025-11-10', '2025-11-12', '2025-11-30']) await expect(dots(day)).toHaveAttribute('data-calendar-dots', 'workout', { timeout: 30_000 });
    for (const day of ['2025-11-11', '2025-11-13']) await expect(dots(day)).toHaveAttribute('data-calendar-dots', '');
    // A past month opens on its latest day with an entry; the others are listed under it, newest first.
    await expect(cal.locator('[data-calendar-selected]')).toHaveAttribute('data-calendar-selected', '2025-11-30');
    await expect(cal.locator(`[data-calendar-selected] [data-calendar-workout="${idOf('QA tl C')}"]`)).toContainText('QA tl C');
    const others = cal.locator('[data-calendar-earlier] [data-calendar-row]');
    await expect(others).toHaveCount(2);
    await expect(others.nth(0)).toContainText('QA tl B');
    await expect(others.nth(1)).toContainText('QA tl A');
    await expect(cal).not.toContainText('QA tl hidden');
    await expect(cal).not.toContainText('QA tl undecided');
    await expect(cal.locator('[data-training-log-past]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // A day is a key: the 10th's workout. Its row is a door to the workout's own page, read-only for the visitor.
    await cal.locator('[data-calendar-day="2025-11-10"]').click();
    await expect(page).toHaveURL(/view=calendar&month=2025-11&day=2025-11-10$/);
    await cal.locator(`[data-calendar-selected] [data-calendar-workout="${idOf('QA tl A')}"]`).click();
    await expect(page).toHaveURL(new RegExp(`session=${idOf('QA tl A')}$`));
    const sessionPage = page.locator(`[data-timeline-session-page="${idOf('QA tl A')}"]`);
    await expect(sessionPage).toContainText('QA tl A', { timeout: 20_000 });
    await expect(sessionPage.locator('[data-workout-when]')).toContainText('Nov 10, 2025');
    await expect(sessionPage.getByRole('button', { name: 'Edit' })).toHaveCount(0);
    // The effort is the athlete's: not on the page, and not in what the visitor received.
    await expect(sessionPage.locator('[data-workout-effort]')).toHaveCount(0);
    expect(await (await visitorApi.get(`/api/workouts/${idOf('QA tl A')}`)).text()).not.toMatch(/"effort":\s*\d/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Back returns to the month and the day it was opened from.
    await page.goBack();
    await expect(cal.locator('[data-calendar-selected]')).toHaveAttribute('data-calendar-selected', '2025-11-10', { timeout: 20_000 });

    // The month before, and the month after: the keys beside the heading.
    await cal.locator('[data-calendar-next]').click();
    await expect(page).toHaveURL(/month=2025-12$/);
    await expect(cal.locator(`[data-calendar-workout="${idOf('QA tl D')}"]`)).toBeVisible({ timeout: 20_000 });
    await cal.locator('[data-calendar-prev]').click();
    await expect(cal.locator('[data-calendar-month]')).toHaveText('November 2025');

    // The old addresses land on a month: a week on the month that holds it, a year on its last month.
    await page.goto(`/athlete/${owner.id}?tab=training&view=calendar&week=2025-11-30`);
    await expect(page).toHaveURL(/view=calendar&month=2025-11/, { timeout: 30_000 });
    await expect(cal.locator('[data-calendar-month]')).toHaveText('November 2025');
    await page.goto(`/athlete/${owner.id}?tab=training&view=calendar&year=2025`);
    await expect(page).toHaveURL(/view=calendar&month=2025-12/, { timeout: 30_000 });
    await expect(cal.locator('[data-calendar-month]')).toHaveText('December 2025');

    // From the Overview the Calendar tab opens this month, where the newest workout is today's.
    await page.goto(`/athlete/${owner.id}?tab=training`);
    const views = page.getByRole('tablist', { name: 'Training views' });
    await expect(views).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-training-weeks-door]')).toHaveCount(0);
    await views.getByRole('tab', { name: 'Calendar' }).click();
    await expect(page).toHaveURL(/\?tab=training&view=calendar$/);
    await expect(cal.locator(`[data-calendar-workout="${idOf('QA tl now')}"]`)).toBeVisible({ timeout: 20_000 });
    await expect(cal.locator('[data-calendar-next]')).toBeDisabled();
    // The newest workout's page, by its own address.
    await page.goto(`/athlete/${owner.id}?tab=training&view=calendar&session=${idOf('QA tl now')}`);
    await expect(page.locator(`[data-timeline-session-page="${idOf('QA tl now')}"]`)).toContainText('QA tl now', { timeout: 20_000 });

    // The hidden and the undecided workout have no page for a visitor — by address either; a blocked visitor has none at all.
    for (const title of ['QA tl hidden', 'QA tl undecided']) {
      expect((await visitorApi.get(`/api/workouts/${idOf(title)}`)).status()).toBe(404);
    }
    await page.goto(`/athlete/${owner.id}?tab=training&view=calendar&session=${idOf('QA tl hidden')}`);
    await expect(page.locator('[data-timeline-empty="session"]')).toBeVisible({ timeout: 30_000 });
    const open = await visitorApi.get(`/api/workouts/${idOf('QA tl A')}`);
    expect(open.status()).toBe(200);
    expect(open.headers()['cache-control']).toBe('private, no-store');
    expect((await ownerApi.get(`/api/workouts/${idOf('QA tl undecided')}`)).status()).toBe(200);
    // The two older Training reads answer the visitor, privately — until the block.
    for (const path of [`/api/workouts?profileId=${owner.id}`, `/api/vitals?profileId=${owner.id}`]) {
      const read = await visitorApi.get(path);
      expect(read.status(), path).toBe(200);
      expect(read.headers()['cache-control'], path).toBe('private, no-store');
    }
    const { error: blockErr } = await admin.from('user_blocks').insert({ blocker_id: owner.id, blocked_id: visitor.id });
    expect(blockErr, blockErr?.message).toBeNull();
    expect((await visitorApi.get(`/api/workouts/${idOf('QA tl A')}`)).status()).toBe(403);
    for (const path of [`/api/workouts?profileId=${owner.id}`, `/api/vitals?profileId=${owner.id}`, `/api/profile/${owner.id}/training/timeline`]) {
      expect((await visitorApi.get(path)).status(), path).toBeGreaterThanOrEqual(403);
    }
    expect((await ownerApi.get(`/api/workouts?profileId=${owner.id}`)).status()).toBe(200);
  } finally {
    await ctx.close();
    await ownerApi.dispose();
    await visitorApi.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
});
