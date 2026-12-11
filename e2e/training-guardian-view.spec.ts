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
    await page.goto(`/athlete/${child}?tab=training`);
    const recent = page.locator('[data-training-recent-sessions]');
    await expect(recent.getByText(`QA undecided push ${n}`)).toBeVisible({ timeout: 40_000 });
    await expect(recent.getByText(`QA shared legs ${n}`)).toBeVisible();
    await expect(page.locator(`[data-training-not-posted="${undecided}"]`)).toHaveText('Not posted');
    // …and nothing that writes.
    await expect(page.locator('[data-training-start]')).toHaveCount(0);
    await expect(page.locator(`[data-training-finish-posting="${undecided}"]`)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Training settings' })).toHaveCount(0);
    for (const label of ['Log Past Workout', 'Log Training', 'Add Metric']) await expect(page.getByRole('button', { name: label })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Muscles', exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/guardian-training-${phone ? 'phone' : 'large'}.png`);

    // Body: all three tiles, the unset weight as a dash (a visitor gets only the ones with a value), and no Add Metric.
    await page.goto(`/athlete/${child}?tab=training&view=body`);
    await expect(page.locator('[data-training-body-card] > *')).toHaveCount(3, { timeout: 40_000 });
    await expect(page.locator('[data-training-body-age]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Metric' })).toHaveCount(0);

    // History: the undecided workout's card says so, and carries no Edit, Share, routine or Delete.
    await page.goto(`/athlete/${child}?tab=training&view=history`);
    const card = page.locator('[data-history-item="workout"]').filter({ hasText: `QA undecided push ${n}` });
    await expect(card).toBeVisible({ timeout: 40_000 });
    await expect(card.locator(`[data-workout-not-posted="${undecided}"]`)).toHaveText('Not posted');
    await expect(card.locator('[data-workout-finish-posting]')).toHaveCount(0);
    await card.getByRole('button').first().click();
    for (const label of [/^Edit/, /Share to Feed/, /Finish posting/, /Delete/, /routine/i]) await expect(card.getByRole('button', { name: label })).toHaveCount(0);

    // The same route by handle (/u): the same view.
    await page.goto(`/u/qatrain${n}?tab=training`);
    await expect(page.locator(`[data-training-not-posted="${undecided}"]`)).toBeVisible({ timeout: 40_000 });
    await expect(page.locator('[data-training-start]')).toHaveCount(0);

    // ── A visitor: unchanged — the shared workout only, the tiles with a value only, no marker. ──
    const vPage = await visitorCtx.newPage();
    await vPage.goto(`/athlete/${child}?tab=training`);
    await expect(vPage.locator('[data-training-recent-sessions]').getByText(`QA shared legs ${n}`)).toBeVisible({ timeout: 40_000 });
    await expect(vPage.getByText(`QA undecided push ${n}`)).toHaveCount(0);
    await expect(vPage.locator('[data-training-not-posted]')).toHaveCount(0);
    await vPage.goto(`/athlete/${child}?tab=training&view=body`);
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
