import { test, expect } from './helpers/test';
import { adminClient, loadQaUser } from './helpers/qa-user';

/**
 * Stats hub at phone width (Web & Mobile Ship Together): the layered
 * performance hub must be REACHABLE at 390×844 — the ?tab=stats&sport=
 * deep link on the public route (anonymous, where the CDN-cached aggregate
 * feeds the chips), and the Overview strip-tap path into a sport layer.
 *
 * Shared-QA-user hygiene: seeds public visibility, a handle, rated rounds
 * and hockey settings; afterAll restores private/null and deletes the
 * seeded rows so later specs meet the state they pin.
 */

const user = () => loadQaUser('user.json');
const probeHandle = () => `hubqa${user().id.replace(/-/g, '').slice(0, 10)}`;

test.beforeAll(async () => {
  const admin = adminClient();
  const u = user();
  await admin.from('profiles').update({ visibility: 'public', handle: probeHandle() }).eq('id', u.id);
  const { data: existing } = await admin
    .from('golf_rounds').select('id').eq('profile_id', u.id).like('course', 'Hub QA%');
  if ((existing?.length ?? 0) === 0) {
    await admin.from('golf_rounds').insert([
      { profile_id: u.id, date: '2026-08-01', course: 'Hub QA National', holes: 18, par: 72, gross_score: 92, course_rating: 71.4, slope_rating: 128 },
      { profile_id: u.id, date: '2026-08-08', course: 'Hub QA National', holes: 18, par: 72, gross_score: 88, course_rating: 71.4, slope_rating: 128 },
      { profile_id: u.id, date: '2026-08-15', course: 'Hub QA Links', holes: 18, par: 71, gross_score: 95, course_rating: 70.2, slope_rating: 122 },
    ]);
  }
  await admin.from('sport_settings').upsert(
    [{ profile_id: u.id, sport_key: 'ice_hockey', settings: { competitive_level: 'aaa' } }],
    { onConflict: 'profile_id,sport_key' }
  );
});

test.afterAll(async () => {
  const admin = adminClient();
  const u = user();
  await admin.from('golf_rounds').delete().eq('profile_id', u.id).like('course', 'Hub QA%');
  await admin.from('sport_settings').delete().eq('profile_id', u.id).eq('sport_key', 'ice_hockey');
  await admin.from('profiles').update({ visibility: 'private', handle: null }).eq('id', u.id);
});

test('@mobile anonymous /u/: the old golf deep link opens the sport cards; golf\'s card opens its sport profile, trends and all', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: 'e2e/.auth/anon.json',
  });
  const page = await context.newPage();
  // Golf kept a layer on this tab until "one wave" phase 3: its old address now opens the cards, each a door.
  await page.goto(`/u/@${probeHandle()}?tab=stats&sport=golf`);
  const cards = page.locator('#stats-hub-sports');
  await expect(cards.locator('[data-sport-profile-door="ice_hockey"]')).toHaveAttribute('href', new RegExp(`/u/${probeHandle()}/sport/ice_hockey$`), { timeout: 15_000 });
  await expect(cards.locator('[data-sport-profile-door="golf"]')).toHaveAttribute('href', new RegExp(`/u/${probeHandle()}/sport/golf$`));
  await expect(page.locator('[data-sports-all]')).toHaveCount(0);
  await cards.locator('[data-sport-profile-door="golf"]').click();
  await expect(page.locator('[data-sport-level="career"]')).toBeVisible({ timeout: 30_000 });
  // The trends open for an anonymous viewer too (the trends endpoint's anonymous-public gate). Since Dec 10 2026
  // they are a section of the career's Details page, opened from the Overview.
  await page.locator('[data-golf-dig-row="trends"]').click();
  await expect(page.locator('[data-golf-trends]').getByText('Avg to par · last 5')).toBeVisible({ timeout: 15_000 });
  await context.close();
});

// Since Nov 2026 a sport WITH a sport profile opens it from the strip.
test('@mobile /u/ Overview strip-tap opens that sport\'s profile', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: 'e2e/.auth/anon.json',
  });
  const page = await context.newPage();
  await page.goto(`/u/@${probeHandle()}`);

  const sports = page.locator('#sports');
  await sports.scrollIntoViewIfNeeded();
  await sports.getByRole('button', { name: 'Ice Hockey stats' }).click();

  await expect(page).toHaveURL(new RegExp(`/u/${probeHandle()}/sport/ice_hockey$`), { timeout: 15_000 });
  const profile = page.locator('[data-sport-profile="ice_hockey"]');
  await expect(profile).toBeVisible({ timeout: 15_000 });
  await expect(profile.locator('[data-sport-profile-facts]').getByText('AAA', { exact: true })).toBeVisible({ timeout: 15_000 });
  await context.close();
});
