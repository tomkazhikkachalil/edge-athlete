import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// The Training tab report of Dec 10 2026, four numbers the screen got wrong:
// height / weight / age never arrived (the tab read two payload names the route
// no longer sent); a streak stopped at every clock change; 59:59 read "60 min";
// a test's change read "+1.3000000000000007 in". Its own accounts. The browser
// is put in Toronto, where the clocks change: in UTC the streak never broke.

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY - 3 * 3_600_000).toISOString();
const day = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const bench = { name: 'Bench Press', exerciseKey: 'bench_press', category: 'strength', notes: null, sets: [1, 2, 3].map(n => ({ setNumber: n, reps: 5, weight: 100, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [] })) };

async function numbers(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const owner = await createQaUser({ displayName: 'Numbers Nia', firstName: 'Numbers', lastName: 'Nia' });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ownerState = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const own = { ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), timezoneId: 'America/Toronto' };
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  try {
    const prof = await admin.from('profiles').update({ visibility: 'public', dob: '2008-05-14', height_cm: 178, weight_kg: 80.7, weight_display: 178, weight_unit: 'lbs' }).eq('id', owner.id);
    expect(prof.error, prof.error?.message).toBeNull();
    // One workout in each of the last 28 weeks: half a year back always crosses a clock change.
    // The newest runs 59 minutes 59 seconds.
    const WEEKS = 28;
    for (let w = 0; w < WEEKS; w++) {
      const made = await api.post('/api/workouts', { data: { mode: 'manual', title: `QA week ${w}`, startedAt: daysAgo(w * 7), durationSeconds: w === 0 ? 3599 : 1800, exercises: [bench] } });
      expect(made.ok(), await readErrorBody(made)).toBe(true);
      expect((await api.patch(`/api/workouts/${(await made.json()).session.id}`, { data: { decided: true } })).ok()).toBe(true);
    }
    for (const [ago, value] of [[40, 24.2], [5, 25.5]] as const) {
      const r = await api.post('/api/vitals', { data: { metric_key: 'vertical_jump', metric_category: 'speed', metric_label: 'Vertical Jump', unit: 'in', value, recorded_at: day(ago) } });
      expect(r.ok(), await readErrorBody(r)).toBe(true);
    }

    // ── The owner: height, weight and age on the profile card; the streak is every week. ──
    // (Training tab redesign, Task A, Dec 14 2026: the card replaces the greeting's doors and the streak badge.)
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training');
    await expect(page.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 });
    const profileCard = page.locator('[data-training-profile-card]');
    await expect(profileCard.locator('[data-training-card-facts]')).toHaveText('5\'10" · 178 lbs · 18 years old', { timeout: 20_000 }); // "years old" is for a screen reader only
    await expect(profileCard.locator('[data-training-streak]')).toHaveAttribute('data-training-streak', String(WEEKS));
    await expect(profileCard).toContainText('week streak');
    // 59:59 is an hour: asserted on the Calendar's week below (the Overview's "Recent sessions" rows,
    // which also wrote a session's time, left with the Task A shell).
    // The streak is counted from when EVERY session started, all-time: the route sends those beside the year's list.
    const year = await (await api.get(`/api/profile/${owner.id}/training/history?sessions=1`)).json();
    expect((year.streakStarts as string[]).length).toBe(WEEKS);
    expect(Object.keys(year).sort()).toEqual(['activities', 'streakStarts', 'workouts']);
    // (The "latest best" line and its never-cut width check left with the Task A shell: the Overview has no such line.)
    // The strongest lift is the bench, whole at this width.
    const strong = page.locator('[data-strong-lift="bench_press"]');
    await expect(strong).toContainText('100 lbs', { timeout: 20_000 });
    expect(await strong.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const shot = async (name: string) => {
      if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/numbers-${name}-${test.info().project.name}.png`);
    };
    await shot('overview');

    // ── Calendar (the History list): the list asks for the reader's OWN day (not UTC's), and a week writes
    //    a session's time in words: "1 h", never "60 min" and never the stopwatch "59:59". ──
    const local = await page.evaluate(() => {
      const p = (n: number) => String(n).padStart(2, '0');
      const key = (d: Date) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      const newest = new Date(Date.now() - 3 * 3_600_000); // when the newest workout started
      return { today: key(new Date()), week: key(new Date(newest.getFullYear(), newest.getMonth(), newest.getDate() - ((newest.getDay() + 6) % 7))) };
    });
    // The Calendar (Task D) asks for the reader's own month: its first day is the reader's, not UTC's.
    const asked = page.waitForRequest(r => r.url().includes('/training/calendar?'), { timeout: 40_000 });
    await page.goto('/athlete?tab=training&view=calendar');
    expect(new URL((await asked).url()).searchParams.get('first')).toBe(`${local.today.slice(0, 7)}-01`);
    // An old week address lands on its month; the newest workout's line writes its hour as "1 h".
    await page.goto(`/athlete?tab=training&view=calendar&week=${local.week}`);
    await expect(page).toHaveURL(/view=calendar(&month=\d{4}-\d{2})?$/, { timeout: 30_000 });
    const weekRow = page.locator('[data-calendar-workout], [data-calendar-row="workout"]').first();
    await expect(weekRow).toContainText('1 h', { timeout: 30_000 });
    await expect(weekRow).not.toContainText('60 min');
    await expect(weekRow).not.toContainText('59:59');
    await shot('week');

    // ── A typed-in max is not a session: the bench chart draws the 28 logged sessions, not 29 points. ──
    const typed = await api.post('/api/vitals', { data: { metric_key: 'bench_press', metric_category: 'strength', metric_label: 'Bench Press', value: 300, value_display: '300 lbs', unit: 'lbs', recorded_at: day(2), source: 'tested_max' } });
    expect(typed.ok(), await readErrorBody(typed)).toBe(true);
    await page.goto('/athlete?tab=training&view=progress&lift=bench_press&range=all');
    const bench300 = page.locator('[data-exercise-detail="bench_press"]');
    await expect(bench300.locator('[data-exercise-best="heaviest"]')).toContainText('300 lbs', { timeout: 30_000 });
    await expect(bench300.locator('[data-exercise-session]')).toHaveCount(WEEKS + 1); // the typed-in max keeps its line in the list
    await expect(bench300.locator(`svg[aria-label*="${WEEKS} sessions, latest 100 lbs"]`)).toHaveCount(1);
    await shot('bench');
    const typedId = Object.values((await typed.json()) as Record<string, { id: string }>)[0].id;
    expect((await api.delete(`/api/vitals?id=${typedId}`)).status()).toBe(200);

    // ── Body & tests opens with the card: height, weight, and (the owner's) age. ──
    await page.goto('/athlete?tab=training&view=progress&show=body');
    const card = page.locator('[data-training-body-card]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText('5\'10"');
    await expect(card).toContainText('178 lbs');
    await expect(card.locator('[data-training-body-age]')).toContainText('18');
    // A test's change is a readable number (the tests are on Progress since Task F, Dec 15 2026).
    await page.goto('/athlete?tab=training&view=progress');
    await page.getByText('Vertical Jump', { exact: true }).first().click({ timeout: 30_000 });
    await expect(page.getByText('+1.3 in since first recorded')).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    // The settings window opens with what is saved, not blank.
    // Two gears are in the page (one per width); the one on screen is the one to press.
    await page.locator('[aria-label="Training settings"]:visible').first().click({ timeout: 15_000 });
    await expect(page.getByPlaceholder('e.g. 152.5')).toHaveValue('178', { timeout: 15_000 });
    await page.keyboard.press('Escape');

    // ── A visitor: height, weight and the age as a number (Tom, Dec 10 2026). The birth date is in
    //    nothing the visitor's browser receives. With Body private the card keeps the age alone. ──
    const v = await ctxV.newPage();
    await v.goto(`/athlete/${owner.id}?tab=training&view=progress&show=body`);
    const cardV = v.locator('[data-training-body-card]');
    await expect(cardV).toBeVisible({ timeout: 40_000 });
    await expect(cardV).toContainText('5\'10"');
    await expect(cardV.locator('[data-training-body-age]')).toHaveText('18Age');
    expect(await v.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const url of [`/api/vitals?profileId=${owner.id}`, `/api/profile?id=${owner.id}`]) {
      const res = await ctxV.request.get(url);
      expect(res.ok(), await readErrorBody(res)).toBe(true);
      const text = await res.text();
      expect(text, url).not.toContain('2008-05-14');
      expect(text, url).toContain('"age":18');
    }
    // The owner still gets their own date, for the form and the "age at this entry" notes.
    expect(await (await api.get(`/api/vitals?profileId=${owner.id}`)).json()).toMatchObject({ athleteBirthday: '2008-05-14', currentBodyMetrics: { age: 18, dob: '2008-05-14' } });
    await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: true, records: false, workouts: false } }).eq('id', owner.id);
    await v.reload();
    await expect(v.getByRole('tablist', { name: 'Training views' })).toBeVisible({ timeout: 40_000 });
    await expect(v.locator('[data-training-body="visitor"]')).toBeVisible({ timeout: 20_000 });
    await expect(cardV.locator('[data-training-body-age]')).toHaveText('18Age');
    await expect(cardV).not.toContainText('Height');
    await expect(cardV).not.toContainText('Weight');
    // The profile card follows the same switch: no height, no weight.
    await expect(v.locator('[data-training-profile-card]')).not.toContainText('178 lbs');
    await expect(v.locator('[data-training-profile-card]')).not.toContainText('5\'10"');
  } finally {
    await ctx.close();
    await ctxV.close();
    await api.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training numbers: height and weight arrive, a streak runs through a clock change, 59:59 is an hour, a change is a readable number';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await numbers(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await numbers(browser, true);
});
