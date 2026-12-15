import { test, expect, request as pwRequest, type Browser, type Page } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';
import { liveWire } from './helpers/activities';
import { uploadSetClip } from './helpers/training-seed';
import { VISITOR_HIDDEN_EXERCISE_FIELDS, VISITOR_HIDDEN_SESSION_FIELDS, VISITOR_HIDDEN_SET_FIELDS } from '../src/lib/workouts/visitor-projection';

// Training tab redesign, Task D (Dec 15 2026): the Calendar (a month grid with dots, the selected day, the
// month's other entries, the "+" that logs a past workout on that date) and the Workout page (the clip, the
// readouts, the bests, the effort, the muscles, the sets, Edit, "Do it again"). As the athlete and as a
// visitor: what a visitor RECEIVES is checked in the response bodies, not only on the page. Its own accounts.

const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const set = (n: number, reps: number, weight: number, extra: Record<string, unknown> = {}) => ({ setNumber: n, reps, weight, weightUnit: 'lbs', durationSeconds: null, distance: null, distanceUnit: null, completedAt: null, media: [], ...extra });
const lift = (name: string, exerciseKey: string, sets: unknown[]) => ({ name, exerciseKey, category: 'strength', notes: null, sets });
/** The words a visitor's copy of a workout must not hold. */
const FORBIDDEN = [...VISITOR_HIDDEN_SESSION_FIELDS, ...VISITOR_HIDDEN_EXERCISE_FIELDS, ...VISITOR_HIDDEN_SET_FIELDS].filter(n => n !== 'notes');

async function calendar(browser: Browser, phone: boolean) {
  const admin = adminClient();
  // EA_THEME=dark runs the same test on a dark account (for the pictures).
  const dark = process.env.EA_THEME === 'dark';
  const owner = await createQaUser({ displayName: 'Maya Calendar', firstName: 'Maya', lastName: 'Calendar', themePrefs: { mode: dark ? 'on' : 'off' } });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ownerState = await mintStorageState(owner);
  const visitorState = await mintStorageState(visitor);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const vApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const own = ownContextOptions(test.info().project.use as Record<string, unknown>, phone);
  const ctx = await browser.newContext({ ...own, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const ctxV = await browser.newContext({ ...own, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  for (const c of [ctx, ctxV]) c.setDefaultTimeout(30_000);
  const shot = async (p: Page, name: string) => {
    if (process.env.EA_SHOTS) await tallShot(p, `${process.env.EA_SHOTS}/calendar-${name}-${phone ? 'phone' : 'large'}-${test.info().project.name}${dark ? '-dark' : ''}.png`);
  };

  // A whole past month, two back: its days are fixed whatever today is.
  const now = new Date();
  const today = key(now);
  const past = new Date(now.getFullYear(), now.getMonth() - 2, 1, 12);
  const M = `${past.getFullYear()}-${pad(past.getMonth() + 1)}`;
  const on = (day: number, hour: number) => new Date(past.getFullYear(), past.getMonth(), day, hour).toISOString();
  const monthName = past.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const log = async (title: string, startedAt: string, exercises: unknown[], decided = true): Promise<string> => {
    const made = await api.post('/api/workouts', { data: { mode: 'manual', title, startedAt, durationSeconds: 1800, exercises } });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    const id = (await made.json()).session.id as string;
    if (decided) expect((await api.patch(`/api/workouts/${id}`, { data: { decided: true } })).ok()).toBe(true);
    return id;
  };

  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();
    const clip = await uploadSetClip(api);
    // Today: one workout with everything in it (a warm-up, reps left, rests, a drop set, a best, a clip, an effort).
    const todayId = await log('Push Day', new Date(Date.now() - 60_000).toISOString(), [
      lift('Bench Press', 'bench_press', [
        set(1, 10, 95, { setType: 'warmup', setTypeManual: true, restSeconds: 60 }),
        // A best is counted on a set that was ticked (completedAt), as the recorder writes it.
        set(2, 5, 200, { rir: 2, restSeconds: 150, isPb: true, completedAt: new Date(Date.now() - 120_000).toISOString(), media: [{ url: clip, type: 'image' }] }),
        set(3, 8, 160, { setType: 'drop', setTypeManual: true, restSeconds: 30 }),
      ]),
      lift('Squat', 'squat', [set(1, 5, 250, { setType: 'failure', setTypeManual: true, rir: 0, restSeconds: 180 })]),
    ]);
    expect((await api.patch(`/api/workouts/${todayId}`, { data: { effort: 8 } })).ok()).toBe(true);
    // The past month: two workouts on the 5th, an undecided one on the 8th, an activity on the 12th, a test and a weigh-in on the 20th.
    const legId = await log('Leg Day', on(5, 10), [lift('Squat', 'squat', [set(1, 5, 225)])]);
    const pullId = await log('Evening pull', on(5, 18), [lift('Barbell Row', 'barbell_row', [set(1, 8, 150), set(2, 8, 150)])]);
    const draftId = await log('Draft push', on(8, 9), [lift('Bench Press', 'bench_press', [set(1, 5, 150)])], false);
    const act = await api.post('/api/activities', { data: { activity: liveWire({ t0: Date.parse(on(12, 9)), name: 'Park loop' }) } });
    expect(act.ok(), await readErrorBody(act)).toBe(true);
    const jump = await api.post('/api/vitals', { data: { metric_key: 'vertical_jump', metric_category: 'power', metric_label: 'Vertical Jump', unit: 'in', value: 25.5, recorded_at: `${M}-20` } });
    expect(jump.ok(), await readErrorBody(jump)).toBe(true);
    const weigh = await api.post('/api/vitals/body-measurement', { data: { recorded_at: `${M}-20`, height: null, weight: { display: 181, unit: 'lbs' } } });
    expect(weigh.ok(), await readErrorBody(weigh)).toBe(true);

    // ── The route: a month is asked for by its instants and days; anything else is refused. ──
    const first = new Date(past.getFullYear(), past.getMonth(), 1);
    const next = new Date(past.getFullYear(), past.getMonth() + 1, 1);
    const lastDay = key(new Date(past.getFullYear(), past.getMonth() + 1, 0));
    const monthUrl = `/api/profile/${owner.id}/training/calendar?from=${encodeURIComponent(first.toISOString())}&to=${encodeURIComponent(next.toISOString())}&first=${M}-01&last=${lastDay}`;
    const mine = await api.get(monthUrl);
    expect(mine.headers()['cache-control']).toBe('private, no-store');
    const mineEntries = ((await mine.json()) as { entries: Array<{ kind: string; id: string }> }).entries;
    expect(mineEntries.map(e => e.kind).sort()).toEqual(['activity', 'test', 'weighin', 'workout', 'workout', 'workout']);
    expect((await api.get(`/api/profile/${owner.id}/training/calendar?from=2020-01-01T00:00:00Z&to=2026-01-01T00:00:00Z&first=2020-01-01&last=2020-01-31`)).status()).toBe(400);
    expect((await api.get(`/api/profile/${owner.id}/training/calendar`)).status()).toBe(400);

    // ── The athlete: the current month, today selected, today's workout as a card, the "+". ──
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training&view=calendar');
    // The undecided workout raises the app's "Pick up where you left off?" prompt: not now.
    await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click({ timeout: 30_000 });
    const cal = page.locator('[data-training-calendar]');
    await expect(cal).toHaveAttribute('data-calendar-state', 'ready', { timeout: 40_000 });
    await expect(cal).toHaveAttribute('data-training-calendar', today.slice(0, 7));
    await expect(cal.locator('[data-calendar-month]')).toHaveText(now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    const dayKey = (d: string) => cal.locator(`[data-calendar-day="${d}"]`);
    await expect(dayKey(today)).toHaveAttribute('aria-pressed', 'true');
    await expect(dayKey(today).locator('[data-calendar-dots]')).toHaveAttribute('data-calendar-dots', 'workout');
    // The month ahead holds nothing: its key is off.
    await expect(cal.locator('[data-calendar-next]')).toBeDisabled();
    const selected = cal.locator('[data-calendar-selected]');
    await expect(selected).toHaveAttribute('data-calendar-selected', today);
    await expect(selected.getByRole('heading')).toHaveText('Today');
    const card = selected.locator(`[data-calendar-workout="${todayId}"]`);
    await expect(card).toContainText('Push Day');
    // A warm-up is not counted (the summary's own rule): 3 sets; 5×200 + 8×160 + 5×250 = 3,530 lbs.
    await expect(card.locator('[data-calendar-workout-line]')).toHaveText('30 min · 3 sets · 3,530 lbs');
    await expect(card.locator('[data-calendar-best]')).toHaveText('Best');
    await expect(card.locator('[data-calendar-clip] img')).toBeVisible();
    // A date is 48 px tall; across, seven share the row (44 px each does not fit a phone: at least 36). The "+" is 44 × 44.
    const dateBox = (await dayKey(today).boundingBox())!;
    expect(dateBox.height).toBeGreaterThanOrEqual(44);
    expect(dateBox.width).toBeGreaterThanOrEqual(phone ? 36 : 44);
    const plusBox = (await selected.locator('[data-training-log-past]').boundingBox())!;
    expect(Math.min(plusBox.width, plusBox.height)).toBeGreaterThanOrEqual(44);
    expect(await fits(page)).toBe(true);
    await shot(page, 'owner-today');

    // ── The "+" opens the back-dated editor with that date filled in. ──
    await selected.locator(`[data-training-log-past="${today}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/app/workout/new\\?date=${today}$`), { timeout: 30_000 });
    await expect(page.locator('input[type="date"]')).toHaveValue(today, { timeout: 30_000 });
    await page.goBack();
    await expect(cal).toHaveAttribute('data-calendar-state', 'ready', { timeout: 40_000 });

    // ── Two months back: the month is in the address; its latest day with an entry is shown. ──
    await cal.locator('[data-calendar-prev]').click();
    await cal.locator('[data-calendar-prev]').click();
    await expect(page).toHaveURL(new RegExp(`\\?tab=training&view=calendar&month=${M}$`));
    await expect(cal.locator('[data-calendar-month]')).toHaveText(monthName);
    await expect(cal).toHaveAttribute('data-calendar-state', 'ready', { timeout: 30_000 });
    await expect(dayKey(`${M}-20`)).toHaveAttribute('aria-pressed', 'true');
    await expect(dayKey(`${M}-20`).locator('[data-calendar-dots]')).toHaveAttribute('data-calendar-dots', 'test weighin');
    await expect(dayKey(`${M}-05`).locator('[data-calendar-dots]')).toHaveAttribute('data-calendar-dots', 'workout');
    await expect(dayKey(`${M}-12`).locator('[data-calendar-dots]')).toHaveAttribute('data-calendar-dots', 'activity');
    await expect(dayKey(`${M}-13`).locator('[data-calendar-dot]')).toHaveCount(0);
    // The dots are named.
    await expect(cal.locator('[data-calendar-legend] li')).toHaveText(['Workout', 'Activity', 'Fitness test', 'Weigh-in']);
    await expect(selected.locator('[data-calendar-row]')).toHaveText(['Vertical JumpFitness test25.5 in', 'Weigh-inWeigh-in181 lbs']);
    // The month's other entries, newest first; the workout with two sets says so.
    const earlier = cal.locator('[data-calendar-earlier] [data-calendar-row]');
    await expect(earlier).toHaveCount(4);
    await expect(earlier.nth(0)).toContainText('Park loop');
    await expect(earlier.nth(1)).toContainText('Draft push');
    // The workout still waiting for its answer says so on its row (the athlete's side only).
    await expect(earlier.nth(1).locator(`[data-workout-finish-posting="${draftId}"]`)).toHaveText('Finish posting');
    await expect(cal.locator('[data-workout-finish-posting]')).toHaveCount(1);
    await expect(earlier.nth(2)).toContainText('Evening pull');
    await expect(earlier.nth(2)).toContainText('30 min · 2 sets · 2,400 lbs');
    await expect(earlier.nth(3)).toContainText('Leg Day');
    expect(await fits(page)).toBe(true);
    await shot(page, 'owner-past-month');
    if (process.env.EA_SHOTS) {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await shot(page, 'owner-past-month-dark');
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    }

    // ── A date selects its day, and the address names it; a refresh keeps it. ──
    await dayKey(`${M}-05`).click();
    await expect(page).toHaveURL(new RegExp(`&month=${M}&day=${M}-05$`));
    await expect(selected.locator(`[data-calendar-workout="${pullId}"]`)).toBeVisible();
    await expect(selected.locator('[data-calendar-row]')).toHaveText([/Leg Day/]);
    await page.reload();
    await expect(selected.locator(`[data-calendar-workout="${pullId}"]`)).toBeVisible({ timeout: 40_000 });
    // A workout opens its own page; Back returns to the day it was opened from.
    await selected.locator(`[data-calendar-workout="${pullId}"]`).click();
    await expect(page).toHaveURL(new RegExp(`view=calendar&session=${pullId}$`));
    const wp = page.locator('[data-workout-page]');
    await expect(wp.locator('[data-workout-title]')).toHaveText('Evening pull', { timeout: 30_000 });
    await wp.locator('[data-workout-back]').click();
    await expect(page).toHaveURL(new RegExp(`&month=${M}&day=${M}-05$`));
    await expect(selected.locator(`[data-calendar-workout="${pullId}"]`)).toBeVisible({ timeout: 30_000 });

    // ── An old History address names its month. ──
    await page.goto(`/athlete?tab=training&view=history&week=${M}-12`);
    await expect(page).toHaveURL(new RegExp(`\\?tab=training&view=calendar&month=${M}$`), { timeout: 30_000 });
    await expect(cal.locator('[data-calendar-month]')).toHaveText(monthName, { timeout: 30_000 });
    await page.goto(`/athlete?tab=training&view=calendar&year=${now.getFullYear() - 1}`);
    await expect(page).toHaveURL(new RegExp(`\\?tab=training&view=calendar&month=${now.getFullYear() - 1}-12$`), { timeout: 30_000 });

    // ── The Workout page, as the athlete. ──
    await page.goto(`/athlete?tab=training&view=calendar&session=${todayId}`);
    await expect(wp.locator('[data-workout-title]')).toHaveText('Push Day', { timeout: 40_000 });
    await expect(wp.locator('[data-workout-media]')).toBeVisible();
    await expect(wp.locator('[data-workout-readout="time"]')).toContainText('30');
    await expect(wp.locator('[data-workout-readout="sets"]')).toContainText('3');
    await expect(wp.locator('[data-workout-readout="volume"]')).toContainText('3,530');
    await expect(wp.locator('[data-workout-best]')).toHaveText(['Best · Bench Press 5 reps × 200 lbs']);
    await expect(wp.locator('[data-workout-effort]')).toHaveAttribute('data-workout-effort', '8');
    await expect(wp.locator('[data-workout-muscle]').first()).toBeVisible();
    // An exercise's row opens to its sets: the set's type in words, and for the athlete the reps left and the rest.
    await wp.locator('[data-post-set-line="e:0"]').click();
    const rows = wp.locator('[data-post-set-row]');
    await expect(rows.nth(0)).toHaveText('Warm up · 10 reps × 95 lbs · rest 1:00');
    await expect(rows.nth(1)).toHaveText('Set 1 · 5 reps × 200 lbs · PB · 2 left · rest 2:30 · clip');
    await expect(rows.nth(2)).toContainText('Drop set');
    await wp.locator('[data-post-set-line="e:1"]').click();
    await expect(wp.locator('[data-post-set-row]').last()).toContainText('To failure');
    await expect(wp.locator('[data-post-set-row]').last()).toContainText('0 left');
    // Edit holds the editor, the feed, a routine and Delete.
    await wp.locator('[data-workout-edit]').click();
    await expect(wp.locator('[data-workout-menu] button')).toHaveText(['Edit workout', 'Share to Feed', 'Save as routine', 'Delete workout']);
    await wp.locator('[data-workout-edit]').click();
    await expect(wp.locator('[data-workout-menu]')).toHaveCount(0);
    for (const sel of ['[data-workout-back]', '[data-workout-edit]', '[data-workout-again]']) expect((await wp.locator(sel).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await fits(page)).toBe(true);
    await shot(page, 'owner-workout');
    if (process.env.EA_SHOTS) {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await shot(page, 'owner-workout-dark');
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    }
    // Opened by its link, Back goes to the Calendar.
    await wp.locator('[data-workout-back]').click();
    await expect(page).toHaveURL(/\?tab=training&view=calendar$/);
    await expect(cal).toBeVisible();
    // An undecided workout says so to its athlete.
    await page.goto(`/athlete?tab=training&view=calendar&session=${draftId}`);
    await expect(wp.locator(`[data-workout-finish-posting="${draftId}"]`)).toBeVisible({ timeout: 40_000 });

    // ── "Do it again": a new workout with the same exercises and what was done then. ──
    await page.goto(`/athlete?tab=training&view=calendar&session=${legId}`);
    await wp.locator('[data-workout-again]').click();
    await page.waitForURL(/\/app\/workout\/[0-9a-f-]{36}$/, { timeout: 40_000 });
    const againId = page.url().split('/').pop()!;
    expect(againId).not.toBe(legId);
    const again = ((await (await api.get(`/api/workouts/${againId}`)).json()) as { session: { status: string; title: string; exercises: Array<{ name: string; sets: Array<{ reps: number; weight: number; completed_at: string | null }> }> } }).session;
    expect(again.status).toBe('active');
    expect(again.title).toBe('Leg Day');
    expect(again.exercises.map(e => e.name)).toEqual(['Squat']);
    expect(again.exercises[0].sets.map(s => [s.reps, Number(s.weight), s.completed_at])).toEqual([[5, 225, null]]);
    expect((await api.delete(`/api/workouts/${againId}`)).ok()).toBe(true);
    // Only the athlete's own finished workout can be done again.
    expect((await vApi.post('/api/workouts', { data: { mode: 'live', fromSessionId: legId } })).status()).toBe(404);
    expect((await api.post('/api/workouts', { data: { mode: 'live', fromSessionId: 'nope' } })).status()).toBe(400);

    // ── A visitor: what they RECEIVE. No rest, effort, reps left, muscles, planner fields or timer fields, anywhere. ──
    const one = await vApi.get(`/api/workouts/${todayId}`);
    expect(one.ok()).toBe(true);
    const oneText = await one.text();
    const list = await (await vApi.get(`/api/workouts?profileId=${owner.id}`)).text();
    const history = await (await vApi.get(`/api/profile/${owner.id}/training/history`)).text();
    const weeks = await (await vApi.get(`/api/profile/${owner.id}/training/history?sessions=1`)).text();
    const timeline = await (await vApi.get(`/api/profile/${owner.id}/training/timeline`)).text();
    for (const [name, body] of [['one workout', oneText], ['the list', list], ['history', history], ['the weeks', weeks], ['the timeline', timeline]] as const) {
      // An activity's row keeps an `effort` key with nothing in it for a visitor: no effort VALUE leaves, in any row.
      for (const word of FORBIDDEN.filter(w => w !== 'effort')) expect(body, `${name} holds ${word}`).not.toContain(`"${word}"`);
      expect(body, `${name} holds an effort`).not.toMatch(/"effort":\s*\d/);
      expect(body, name).not.toContain('"restSeconds"');
      expect(body, name).not.toContain(draftId);
    }
    // The sets themselves are there: reps, weight, the type, the best, the clip.
    const got = JSON.parse(oneText) as { session: { exercises: Array<{ sets: Array<Record<string, unknown>> }> } };
    expect(got.session.exercises[0].sets[1]).toMatchObject({ reps: 5, weight: 200, is_pb: true });
    expect(got.session.exercises[0].sets[0].set_type).toBe('warmup');
    expect((got.session.exercises[0].sets[1].media as unknown[]).length).toBe(1);
    // The athlete's own copy keeps everything.
    const ownText = await (await api.get(`/api/workouts/${todayId}`)).text();
    for (const word of ['rest_seconds', 'rir', 'effort', 'primary_muscles']) expect(ownText).toContain(`"${word}"`);
    // The Calendar's rows for a visitor: no weigh-in, no undecided workout.
    const theirs = ((await (await vApi.get(monthUrl)).json()) as { entries: Array<{ kind: string; id: string }>; isOwner: boolean });
    expect(theirs.isOwner).toBe(false);
    expect(theirs.entries.map(e => e.kind).sort()).toEqual(['activity', 'test', 'workout', 'workout']);
    expect(theirs.entries.some(e => e.id === draftId)).toBe(false);

    // ── A visitor: the page. ──
    const v = await ctxV.newPage();
    await v.goto(`/athlete/${owner.id}?tab=training&view=calendar&month=${M}`);
    const vCal = v.locator('[data-training-calendar]');
    await expect(vCal).toHaveAttribute('data-calendar-state', 'ready', { timeout: 40_000 });
    await expect(vCal.locator(`[data-calendar-day="${M}-20"] [data-calendar-dots]`)).toHaveAttribute('data-calendar-dots', 'test');
    await expect(vCal.locator(`[data-calendar-day="${M}-08"] [data-calendar-dot]`)).toHaveCount(0);
    await expect(vCal.locator('[data-calendar-legend] li')).toHaveText(['Workout', 'Activity', 'Fitness test']);
    await expect(v.locator('[data-training-log-past]')).toHaveCount(0);
    await expect(vCal).not.toContainText('Draft push');
    await expect(vCal).not.toContainText('Weigh-in');
    await shot(v, 'visitor-past-month');
    await v.goto(`/athlete/${owner.id}?tab=training&view=calendar&session=${todayId}`);
    const vwp = v.locator('[data-workout-page]');
    await expect(vwp.locator('[data-workout-title]')).toHaveText('Push Day', { timeout: 40_000 });
    await expect(vwp.locator('[data-workout-media]')).toBeVisible();
    await expect(vwp.locator('[data-workout-best]')).toHaveCount(1);
    await expect(vwp.locator('[data-workout-effort], [data-workout-muscles], [data-workout-edit], [data-workout-again], [data-workout-menu], [data-workout-finish-posting], [data-workout-not-posted]')).toHaveCount(0);
    await vwp.locator('[data-post-set-line="e:0"]').click();
    await expect(vwp.locator('[data-post-set-row]').nth(0)).toHaveText('Warm up · 10 reps × 95 lbs');
    await expect(vwp.locator('[data-post-set-row]').nth(1)).toHaveText('Set 1 · 5 reps × 200 lbs · PB · clip');
    await expect(vwp.locator('[data-set-rest], [data-set-reps-left]')).toHaveCount(0);
    // None of the athlete's words on a visitor's screen.
    for (const word of ['Edit', 'Do it again', 'Delete', 'Finish posting', 'Log']) await expect(vwp.getByRole('button', { name: word })).toHaveCount(0);
    expect(await fits(v)).toBe(true);
    await shot(v, 'visitor-workout');
    // An undecided workout is no workout at all to a visitor.
    await v.goto(`/athlete/${owner.id}?tab=training&view=calendar&session=${draftId}`);
    await expect(v.locator('[data-timeline-empty="session"]')).toHaveText('This workout is not available', { timeout: 40_000 });

    // ── Personal bests private: the visitor's month has no test. ──
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: true, workouts: false } }).eq('id', owner.id)).error).toBeNull();
    const noTests = ((await (await vApi.get(monthUrl)).json()) as { entries: Array<{ kind: string }> }).entries;
    expect(noTests.map(e => e.kind).sort()).toEqual(['activity', 'workout', 'workout']);

    // ── Workouts private: hidden is said, never shown as an empty month. ──
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id)).error).toBeNull();
    expect(await (await vApi.get(monthUrl)).json()).toEqual({ entries: [], isOwner: false, hidden: 'workouts' });
    expect((await vApi.get(`/api/workouts/${todayId}`)).status()).toBe(403);
    await v.goto(`/athlete/${owner.id}?tab=training&view=calendar`);
    await expect(v.locator('[data-training-private="workouts"]')).toHaveText('Maya keeps workouts private', { timeout: 40_000 });
    await expect(v.locator('[data-calendar-day]')).toHaveCount(0);
    await expect(v.getByText(/0 (days|lbs|sets)|hasn.t recorded/)).toHaveCount(0);
    await shot(v, 'visitor-workouts-private');
  } finally {
    await ctx.close();
    await ctxV.close();
    await api.dispose();
    await vApi.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Training → Calendar and the Workout page: the month, the dots, the day, the "+", the old addresses, "Do it again", and what a visitor receives';

test(NAME, async ({ browser }) => {
  test.setTimeout(300_000);
  await calendar(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(300_000);
  await calendar(browser, true);
});
