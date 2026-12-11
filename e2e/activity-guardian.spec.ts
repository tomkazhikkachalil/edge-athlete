import { readFileSync } from 'fs';
import { test, expect, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { liveWire } from './helpers/activities';
import { adminClient, bypassHeaders, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, mintStorageState } from './helpers/qa-user';

// The activity page by family seat (Tom, Dec 11 2026): the seat's authority decides, on the
// server as well as on the screen. A full guardian keeps the owner's controls and every write
// lands on the CHILD's account, never the guardian's own. A view-only seat reads the activity
// and gets no control; each write route refuses it.

async function activityBySeat(browser: Browser, phone: boolean) {
  test.skip(!guardianFlagOn(), 'guardian profiles are off in this environment');
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
  const helper = await createQaUser({ displayName: 'Gran Lee', firstName: 'Gran', lastName: 'Lee' });
  const ids = [parent.id, helper.id];
  const use = test.info().project.use as Record<string, unknown>;
  const ctxFor = async (u: typeof parent) => browser.newContext({ ...ownContextOptions(use, phone), storageState: await mintStorageState(u), extraHTTPHeaders: bypassHeaders() });
  const parentCtx = await ctxFor(parent);
  const helperCtx = await ctxFor(helper);
  try {
    const child = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qaact${n}`, ageYears: 14 });
    const seat = await admin.from('profile_access').insert({ user_id: helper.id, profile_id: child, role: 'viewer', granted_by: parent.id });
    expect(seat.error, seat.error?.message).toBeNull();
    const api = parentCtx.request;
    let res = await api.post(`/api/guardian/athletes/${child}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);

    // ── The guardian records for the child: the row is the child's.
    res = await api.post('/api/activities', { data: { activity: liveWire({ t0: Date.now() - 3 * 3_600_000, n: 600, stepM: 3, name: `QA seat run ${n}`, type: 'run' }), targetProfileId: child } });
    expect(res.status(), await res.text()).toBe(201);
    const { id } = await res.json();
    const row = async () => (await admin.from('activities').select('profile_id, name, only_me, post_id').eq('id', id).maybeSingle()).data;
    expect((await row())?.profile_id).toBe(child);

    // ── A full guardian: the owner's controls, and they work on the child's activity.
    const page = await parentCtx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`/activities/${id}`);
    await expect(page.locator('[data-activity-name]')).toHaveText(`QA seat run ${n}`, { timeout: 40_000 });
    const controls = page.locator('[data-activity-owner]');
    await expect(controls).toBeVisible();
    for (const name of ['Edit', 'Delete']) await expect(controls.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(controls.locator('[data-activity-only-me]')).toBeVisible();
    await expect(controls.locator('[data-activity-share]')).toBeVisible();
    await expect(controls.locator('[data-activity-photo-controls]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/activity-guardian-${phone ? 'phone' : 'large'}.png`);

    // Edit the name.
    await controls.getByRole('button', { name: 'Edit', exact: true }).click();
    const form = page.locator('[data-activity-edit-form]');
    await form.locator('input').first().fill(`QA seat run edited ${n}`);
    await form.locator('[data-activity-edit-save]').click();
    await expect(page.locator('[data-activity-name]')).toHaveText(`QA seat run edited ${n}`);
    expect(await row()).toMatchObject({ profile_id: child, name: `QA seat run edited ${n}` });
    // Hide from the profile, and show again.
    await controls.locator('[data-activity-only-me]').click();
    await expect.poll(async () => (await row())?.only_me).toBe(true);
    await expect(controls.locator('[data-activity-only-me]')).toContainText('Show on my profile');
    await controls.locator('[data-activity-only-me]').click();
    await expect.poll(async () => (await row())?.only_me).toBe(false);
    // Post to the feed: the post is the child's.
    await controls.locator('[data-activity-share]').click();
    await page.locator('[data-activity-share-post]').click();
    await expect.poll(async () => (await row())?.post_id ?? null, { timeout: 30_000 }).not.toBeNull();
    const postId = (await row())!.post_id as string;
    const post = (await admin.from('posts').select('profile_id').eq('id', postId).single()).data;
    expect(post?.profile_id).toBe(child);
    // Nothing was written to the guardian's own account.
    expect((await admin.from('activities').select('id', { count: 'exact', head: true }).eq('profile_id', parent.id)).count).toBe(0);
    expect((await admin.from('posts').select('id', { count: 'exact', head: true }).eq('profile_id', parent.id)).count).toBe(0);

    // ── A view-only seat: reads it, gets no control…
    const seen = await helperCtx.request.get(`/api/activities/${id}`);
    expect(seen.status(), await seen.text()).toBe(200);
    expect((await seen.json()).activity.owner).toBeNull();
    const hPage = await helperCtx.newPage();
    await hPage.goto(`/activities/${id}`);
    await expect(hPage.locator('[data-activity-name]')).toHaveText(`QA seat run edited ${n}`, { timeout: 40_000 });
    await expect(hPage.locator('[data-activity-owner]')).toHaveCount(0);
    for (const name of ['Edit', 'Delete']) await expect(hPage.getByRole('button', { name, exact: true })).toHaveCount(0);
    for (const hook of ['[data-activity-only-me]', '[data-activity-share]', '[data-activity-feed-remove]', '[data-activity-photo-input]']) await expect(hPage.locator(hook)).toHaveCount(0);
    expect(await hPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await tallShot(hPage, `${process.env.EA_SHOTS}/activity-view-only-${phone ? 'phone' : 'large'}.png`);

    // …and every write route refuses it.
    const h = helperCtx.request;
    const before = await row();
    expect((await h.patch(`/api/activities/${id}`, { data: { name: 'Taken over' } })).status()).toBe(404);
    expect((await h.patch(`/api/activities/${id}`, { data: { onlyMe: true } })).status()).toBe(404);
    expect((await h.delete(`/api/activities/${id}`)).status()).toBe(404);
    expect((await h.post(`/api/activities/${id}/media`, { data: { targetProfileId: child } })).status()).toBe(403);
    // Without naming the child she acts as herself: not her activity.
    expect((await h.post(`/api/activities/${id}/media`, { data: {} })).status()).toBe(404);
    expect((await h.post('/api/posts', { data: { postType: 'general', caption: 'Not mine', visibility: 'public', stats_data: { type: 'activity', activity_id: id }, targetProfileId: child } })).status()).toBe(403);
    expect((await h.put('/api/posts', { data: { postId, onFeed: false } })).status()).toBe(403);
    expect((await h.delete(`/api/posts?postId=${postId}`)).status()).toBeGreaterThanOrEqual(400);
    expect(await row()).toEqual(before);
    expect((await admin.from('posts').select('id', { count: 'exact', head: true }).eq('id', postId)).count).toBe(1);
    expect((await admin.from('posts').select('id', { count: 'exact', head: true }).eq('profile_id', helper.id)).count).toBe(0);
  } finally {
    await parentCtx.close();
    await helperCtx.close();
    for (const id of ids) await deleteQaUser(id);
  }
}

const NAME = 'the activity page by family seat: a full guardian keeps the controls and writes the child\'s account; a view-only seat reads and every write is refused';

test(NAME, async ({ browser }) => {
  test.setTimeout(240_000);
  await activityBySeat(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await activityBySeat(browser, true);
});
