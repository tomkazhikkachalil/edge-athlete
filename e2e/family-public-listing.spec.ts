import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';
import { publicListingFor } from '../src/lib/family/public-listing-server';

// "On public team pages" (docs/specs/family-console.md, "Where the family
// console meets public sites"): the guardian's switch, what the website
// builder's function answers, and a lock. Public pages themselves are not
// touched in this phase. @mobile

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

test('on public team pages: the guardian hides the athlete, the function says hidden, a lock hides too @mobile', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const stranger = await createQaUser({ displayName: 'Sam Stranger', firstName: 'Sam', lastName: 'Stranger' });
    ids.push(parent.id, stranger.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 13 });
    const ctx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    const strangerCtx = await browser.newContext({ storageState: (await mintStorageState(stranger)) as never, baseURL: E2E_BASE_URL });
    const safety = `/api/guardian/athletes/${maya}/safety`;
    const answer = async () => (await publicListingFor(admin, [maya, stranger.id])).get(maya);

    // Nothing set: today. An account nobody manages is always shown-masked.
    expect(await answer()).toBe('shown-masked');
    expect((await publicListingFor(admin, [maya, stranger.id])).get(stranger.id)).toBe('shown-masked');
    expect((await strangerCtx.request.patch(safety, { data: { publicListing: 'hidden' } })).status()).toBe(403);
    expect((await ctx.request.patch(safety, { data: { publicListing: 'everywhere' } })).status()).toBe(400);

    // The guardian's switch, on a phone.
    const page = await ctx.newPage();
    await page.goto(`/app/guardian/athlete/${maya}?tab=controls`);
    const card = page.locator('[data-family-public-listing]');
    await expect(card).toHaveAttribute('data-family-public-listing', 'masked');
    await card.locator('[data-family-public-listing-choice="hidden"]').click();
    await expect(card).toHaveAttribute('data-family-public-listing', 'hidden');
    const box = await card.boundingBox();
    const width = page.viewportSize()?.width ?? 390;
    expect(box && box.x >= 0 && box.x + box.width <= width + 1, 'the card fits the screen').toBeTruthy();
    expect(await answer()).toBe('hidden');
    // Recorded, and the athlete is told plainly.
    const { data: recent } = await admin.from('family_activity').select('kind, detail').eq('profile_id', maya).eq('kind', 'public_listing_changed');
    expect(recent?.[0]?.detail).toMatchObject({ setting: 'hidden' });
    await expect.poll(async () => ((await admin.from('notifications').select('title').eq('user_id', maya).eq('type', 'family_notice')).data ?? []).map(r => r.title)).toContain('You are no longer shown on public team pages');

    // One guardian: showing again is immediate.
    await card.locator('[data-family-public-listing-choice="masked"]').click();
    await expect(card).toHaveAttribute('data-family-public-listing', 'masked');
    expect(await answer()).toBe('shown-masked');

    // A lock stops everything public; unlocking brings the answer back.
    let res = await ctx.request.post(safety, { data: { action: 'lock' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await answer()).toBe('hidden');
    res = await ctx.request.post(safety, { data: { action: 'unlock' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await answer()).toBe('shown-masked');
    await ctx.close();
    await strangerCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
