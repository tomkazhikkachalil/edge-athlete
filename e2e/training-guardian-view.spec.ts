import { test, expect, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { adminClient, bypassHeaders, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, mintStorageState } from './helpers/qa-user';

// A guardian on their athlete's Training (Tom, Dec 11 2026): the owner's view, READ-ONLY.
// The routes already answer a guardian as the owner; the page used to draw that in the
// visitor's layout. Now it shows what the athlete sees — a workout not posted yet and
// marked so, the rest time, all three body tiles — and offers nothing that writes (every
// write behind those buttons is the caller's own account). A visitor's page is unchanged.

async function guardianView(browser: Browser, phone: boolean) {
  test.skip(!guardianFlagOn(), 'guardian profiles are off in this environment');
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const ids = [parent.id, visitor.id];
  const use = test.info().project.use as Record<string, unknown>;
  const ctxFor = async (u: typeof parent) => browser.newContext({ ...ownContextOptions(use, phone), storageState: await mintStorageState(u), extraHTTPHeaders: bypassHeaders() });
  const parentCtx = await ctxFor(parent);
  const visitorCtx = await ctxFor(visitor);
  try {
    const child = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qatrain${n}`, ageYears: 14 });
    // No weight on file: only the owner's side has a tile for an unset value.
    const up = await admin.from('profiles').update({ onboarded_at: new Date().toISOString(), visibility: 'public', height_cm: 160 }).eq('id', child);
    expect(up.error, up.error?.message).toBeNull();
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000 - 3_600_000).toISOString();
    const seeded = await admin.from('workout_sessions').insert([
      // Posted (decided): everyone's. Not decided yet: the owner's side only.
      { profile_id: child, title: `QA shared legs ${n}`, status: 'completed', source: 'manual', started_at: at(2), ended_at: at(2), duration_seconds: 1800, last_activity_at: at(2), share_decided_at: at(2) },
      { profile_id: child, title: `QA undecided push ${n}`, status: 'completed', source: 'manual', started_at: at(1), ended_at: at(1), duration_seconds: 2400, last_activity_at: at(1) },
    ]).select('id, title');
    expect(seeded.error, seeded.error?.message).toBeNull();
    const undecided = seeded.data!.find(s => s.title.includes('undecided'))!.id as string;

    // ── The guardian: the owner's view… ──
    const page = await parentCtx.newPage();
    // (Training tab redesign, Task A, Dec 14 2026: the sessions are listed on Calendar, not on the Overview.)
    await page.goto(`/athlete/${child}?tab=training`);
    const views = page.getByRole('tablist', { name: 'Training views' });
    await expect(views).toBeVisible({ timeout: 40_000 });
    // Both workouts count in the card's week (the undecided one too): the owner's side.
    await expect(page.locator('[data-training-profile-card] [data-training-streak]')).toHaveAttribute('data-training-streak', /^[1-9]/);
    // The weeks' window (time, volume, load) is a read the guardian has.
    await expect(page.locator('[data-training-weeks-door]')).toBeVisible();
    // …and nothing that writes: no Start, no gear, no Routines tab, no muscle map.
    await expect(page.locator('[data-training-start]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Training settings' })).toHaveCount(0);
    await expect(views.getByRole('tab')).toHaveText(['Overview', 'Progress', 'Calendar']);
    for (const label of ['Log Past Workout', 'Log Training', 'Add Metric']) await expect(page.getByRole('button', { name: label })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/guardian-training-${phone ? 'phone' : 'large'}.png`);

    // Body: all three tiles, the unset weight as a dash (a visitor gets only the ones with a value), and no Add Metric.
    await page.goto(`/athlete/${child}?tab=training&view=progress&show=body`);
    await expect(page.locator('[data-training-body-card] > *')).toHaveCount(3, { timeout: 40_000 });
    await expect(page.locator('[data-training-body-age]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Metric' })).toHaveCount(0);
    await expect(page.locator('[data-training-progress-part="muscles"]')).toHaveCount(0);

    // Calendar: both workouts are listed; the undecided one's card says so, and carries no Edit, Share, routine or Delete.
    await page.goto(`/athlete/${child}?tab=training&view=calendar`);
    const entry = (p: typeof page, title: string) => p.locator('[data-calendar-workout], [data-calendar-row="workout"]').filter({ hasText: title });
    await expect(entry(page, `QA shared legs ${n}`)).toBeVisible({ timeout: 40_000 });
    // The "+" (Log Past Workout) is the athlete's own.
    await expect(page.locator('[data-training-log-past]')).toHaveCount(0);
    await expect(entry(page, `QA undecided push ${n}`)).toBeVisible({ timeout: 40_000 });
    // Its Workout page says it is not posted, shows the owner's facts, and carries no Edit, Share, routine, Delete or "Do it again".
    await entry(page, `QA undecided push ${n}`).click();
    const card = page.locator('[data-workout-page]');
    await expect(card.locator(`[data-workout-not-posted="${undecided}"]`)).toHaveText('Not posted', { timeout: 40_000 });
    await expect(card.locator('[data-workout-finish-posting], [data-workout-edit], [data-workout-menu], [data-workout-again]')).toHaveCount(0);
    for (const label of [/^Edit/, /Share to Feed/, /Finish posting/, /Delete/, /routine/i, /Do it again/]) await expect(card.getByRole('button', { name: label })).toHaveCount(0);

    // The same route by handle (/u): the same view.
    await page.goto(`/u/qatrain${n}?tab=training&view=calendar&session=${undecided}`);
    await expect(page.locator(`[data-workout-not-posted="${undecided}"]`)).toBeVisible({ timeout: 40_000 });
    await expect(page.locator('[data-training-start]')).toHaveCount(0);

    // ── A visitor: unchanged — the shared workout only, the tiles with a value only, no marker. ──
    const vPage = await visitorCtx.newPage();
    await vPage.goto(`/athlete/${child}?tab=training&view=calendar`);
    await expect(entry(vPage, `QA shared legs ${n}`)).toBeVisible({ timeout: 40_000 });
    await expect(vPage.getByText(`QA undecided push ${n}`)).toHaveCount(0);
    await expect(vPage.locator('[data-workout-not-posted]')).toHaveCount(0);
    await expect(vPage.locator('[data-training-weeks-door]')).toHaveCount(0);
    await vPage.goto(`/athlete/${child}?tab=training&view=progress&show=body`);
    await expect(vPage.locator('[data-training-body-card] > *')).toHaveCount(1, { timeout: 40_000 });
  } finally {
    await parentCtx.close();
    await visitorCtx.close();
    for (const id of ids) await deleteQaUser(id);
  }
}

const NAME = 'a guardian on their athlete\'s Training sees the owner\'s view, read-only; a visitor\'s page is unchanged';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await guardianView(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await guardianView(browser, true);
});
