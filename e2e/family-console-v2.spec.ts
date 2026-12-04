import { readFileSync, mkdirSync } from 'fs';
import { test, expect, type Page } from './helpers/test';
import {
  adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL,
} from './helpers/qa-user';

// Family console redesign, Phase 1 (docs/specs/family-console.md, Dec 2026).
// Behind the build-time flag NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2, which is
// OFF in .env.local and CI: this spec green-skips there, and the existing
// guardian specs keep proving today's console. To run it:
//   NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2=1 npx playwright test family-console-v2 --project=mobile
// (the flag must be set for the BUILD too — the webServer build inherits it).
// FAMILY_SHOTS=<dir> also writes a screenshot of each screen. @mobile

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

const SHOTS = process.env.FAMILY_SHOTS;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}
async function noOverflow(page: Page, label: string) {
  const width = page.viewportSize()?.width ?? 390;
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `${label}: no horizontal overflow`).toBeLessThanOrEqual(width);
}

test('Family console v2: menu card and badge, home, review, athlete tabs, setup steps @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };

  try {
    // ── Seed: a parent, Maya (set up, two posts waiting), Theo (not set up).
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    userIds.push(parent.id);
    await admin.from('profiles').update({ user_type: 'parent' }).eq('id', parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 11 });
    const theo = await createQaChild(parent.id, { firstName: 'Theo', lastName: 'Lee', handle: `qatheo${n}`, ageYears: 14 });
    const state = await mintStorageState(parent);
    const ctx = await browser.newContext({ storageState: state as never, viewport, baseURL: E2E_BASE_URL });
    const api = ctx.request;

    let res = await api.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: {
        method: 'typed_signature',
        evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') },
      },
    });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);

    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    for (const caption of [`First goal of the season ${n}`, `Practice photo ${n}`]) {
      res = await childCtx.request.post('/api/posts', { data: { caption, visibility: 'private' } });
      expect(res.ok(), await res.text()).toBe(true);
    }
    await childCtx.close();

    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);

    // ── Screen 0: the Profile tab's number, the card in the menu and on the profile.
    await page.goto('/athlete');
    const profileCard = page.locator('main, body').locator('[data-family-menu-card]').first();
    await expect(profileCard).toBeVisible();
    await expect(profileCard).toContainText('Maya and Theo');
    // Two posts + one setup (Theo's consent and login gaps count once).
    await expect(profileCard.locator('[data-family-menu-count]')).toHaveText('3 need you');
    await expect(page.locator('[data-tab="profile"] [data-family-needs-badge]')).toHaveText('3');
    await shot(page, '00-profile-card');
    await page.getByRole('button', { name: 'Toggle mobile menu' }).click();
    await expect(page.locator('nav [data-family-menu-card]').first()).toBeVisible();
    await shot(page, '00-drawer');

    // ── Screen 1: home.
    await page.goto('/app/guardian');
    const home = page.locator('[data-family-home]');
    await expect(home).toBeVisible();
    await expect(home.getByRole('heading', { name: 'Lee family' })).toBeVisible();
    await expect(home.locator('[data-family-needs-total]')).toHaveText('3');
    await expect(home.locator('[data-family-need="approve_post"]')).toHaveCount(2);
    const setup = home.locator('[data-family-need="setup"]');
    await expect(setup).toContainText("Finish Theo's setup");
    await expect(setup).toContainText('1 of 3');
    await expect(home.locator(`[data-family-plate="${theo}"]`)).toContainText('Sign consent');
    await expect(home.locator(`[data-family-plate="${maya}"]`).getByRole('button', { name: 'Post as' })).toBeVisible();
    await noOverflow(page, 'home');
    await shot(page, '01-home');

    // Approve the first post inline: the same PATCH today's approvals page sends.
    const firstCard = home.locator('[data-family-need="approve_post"]').filter({ hasText: `First goal of the season ${n}` });
    await firstCard.getByRole('button', { name: 'Approve' }).click();
    await expect(home.locator('[data-family-need="approve_post"]')).toHaveCount(1);
    await expect(home.locator('[data-family-needs-total]')).toHaveText('2');
    const { data: approved } = await admin.from('posts').select('status').eq('profile_id', maya).eq('caption', `First goal of the season ${n}`).single();
    expect(approved?.status).toBe('published');

    // ── Screen 3: full-screen review, send back with a quick note.
    await home.locator('[data-family-need="approve_post"]').getByRole('link', { name: `Practice photo ${n}` }).click();
    const review = page.locator('[data-family-review]');
    await expect(review).toBeVisible();
    await expect(review.getByText('Review · 1 of 1')).toBeVisible();
    await expect(review.locator('[data-family-review-card="post"]')).toContainText(`Practice photo ${n}`);
    await expect(page.locator('[data-tab-bar]')).toHaveCount(0);
    await noOverflow(page, 'review');
    await shot(page, '03-review');
    await review.getByRole('button', { name: 'Send back' }).click();
    const sheet = page.getByRole('dialog', { name: 'Send back to Maya' });
    await sheet.getByRole('button', { name: 'Different photo' }).click();
    await shot(page, '03-review-send-back');
    await sheet.getByRole('button', { name: 'Send to Maya' }).click();
    await expect(review.getByText('All done. Nothing else is waiting.')).toBeVisible();
    const { data: sentBack } = await admin.from('posts').select('status, review_note').eq('profile_id', maya).eq('caption', `Practice photo ${n}`).single();
    expect(sentBack).toMatchObject({ status: 'changes_requested', review_note: 'Different photo' });

    // ── Screen 2: the athlete page, four tabs over the same sections.
    await page.goto(`/app/guardian/athlete/${maya}`);
    const hero = page.locator('[data-family-athlete-hero]');
    await expect(hero.getByRole('heading', { name: 'Maya Lee' })).toBeVisible();
    await expect(hero.getByRole('tab', { name: 'Controls' })).toHaveAttribute('aria-selected', 'true');
    const messageFold = page.locator('[data-family-fold="Who can message"]');
    await expect(messageFold).toContainText('Nobody');
    await messageFold.getByRole('button').first().click();
    await page.getByRole('button', { name: /Mutual fans/ }).click();
    await expect(messageFold.getByRole('button').first()).toContainText('Mutual fans');
    await expect.poll(async () => (await admin.from('profiles').select('messaging_permission').eq('id', maya).single()).data?.messaging_permission).toBe('mutual_fans');
    await noOverflow(page, 'athlete controls');
    await shot(page, '02-athlete-controls');

    await hero.getByRole('tab', { name: 'People' }).click();
    await expect(page.locator('[data-family-fold="Fans"]')).toBeVisible();
    await expect(page.locator('[data-family-fold="Talks with"]')).toBeVisible();
    await expect(page.locator('[data-family-fold="Blocked"]')).toBeVisible();
    await expect(page.getByText('You see who and how often, never what was said.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Safety' })).toHaveCount(0);
    await shot(page, '02-athlete-people');

    await hero.getByRole('tab', { name: 'Schedule' }).click();
    await expect(page.getByText('Nothing scheduled in the next two weeks.')).toBeVisible();
    await shot(page, '02-athlete-schedule');

    await hero.getByRole('tab', { name: 'Account' }).click();
    await expect(page.getByRole('heading', { name: 'Consent' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Hand over the keys' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Withdraw consent/ })).toBeVisible();
    await expect(page.locator('[data-family-fold="Guardians and family"]')).toBeVisible();
    await noOverflow(page, 'athlete account');
    await shot(page, '02-athlete-account');

    // ── Screen 11: the step bar across add athlete → consent → login.
    await page.goto('/app/guardian/add-athlete');
    await expect(page.locator('[data-family-setup-step="1"]')).toContainText('Step 1 of 3 · Athlete');
    await shot(page, '11-step1');
    await page.goto('/app/guardian');
    await home.locator('[data-family-need="setup"]').click();
    await expect(page).toHaveURL(new RegExp(`/app/guardian/consent/${theo}\\?setup=1`));
    await expect(page.locator('[data-family-setup-step="2"]')).toContainText('Step 2 of 3 · Consent');
    await shot(page, '11-step2');
    await page.goto(`/app/guardian/credentials/${theo}?setup=1`);
    await expect(page.locator('[data-family-setup-step="3"]')).toContainText('Step 3 of 3 · Login');
    await expect(page.getByRole('link', { name: /Skip, I.ll manage it for now/ })).toBeVisible();
    await shot(page, '11-step3');
    // Coming back later to view consent is not a setup visit: no step bar.
    await page.goto(`/app/guardian/consent/${maya}`);
    await expect(page.getByText(/consent/i).first()).toBeVisible();
    await expect(page.locator('[data-family-setup-step]')).toHaveCount(0);

    // ── Screen 4: the cooling-off dial (a seeded transfer in cooling_off).
    const { error: seedError } = await admin.from('profile_transfers').insert({
      profile_id: maya,
      state: 'cooling_off',
      initiated_by: 'guardian',
      guardian_post_role: 'viewer',
      dob_snapshot: '2015-06-15',
      athlete_contact_email: `edgeqa-handover-${n}@edgeathlete.ca`,
      contact_verified_at: new Date().toISOString(),
      athlete_confirmed_at: new Date().toISOString(),
      guardian_confirmed_at: new Date().toISOString(),
      cooling_off_ends_at: new Date(Date.now() + 3.5 * 86_400_000).toISOString(),
    });
    expect(seedError, seedError?.message).toBeNull();
    await page.goto(`/app/transfer/${maya}`);
    const dial = page.locator('[data-family-handover-dial]');
    await expect(dial.getByRole('img', { name: '4 days left' })).toBeVisible();
    await expect(dial).toContainText('You keep view only');
    await expect(dial).toContainText('Confirmed');
    await expect(page.getByRole('button', { name: 'Cancel the handover' })).toBeVisible();
    await noOverflow(page, 'handover');
    await shot(page, '04-handover');
    await admin.from('profile_transfers').delete().eq('profile_id', maya);
    // Dark theme: the same screens on the app's dark tokens.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.goto('/app/guardian');
    await expect(home).toBeVisible();
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await shot(page, '01-home-dark');
    await page.close();
    await ctx.close();

    // ── Desktop: three columns, the avatar's number, the dropdown card.
    const desk = await browser.newContext({ storageState: state as never, viewport: { width: 1280, height: 900 }, baseURL: E2E_BASE_URL });
    const dp = await desk.newPage();
    dp.setDefaultTimeout(20_000);
    await dp.goto('/app/guardian');
    await expect(dp.locator(`[data-family-panel="${maya}"]`)).toBeVisible();
    await dp.getByRole('complementary', { name: 'Athletes' }).getByRole('button', { name: /Theo/ }).click();
    await expect(dp.locator(`[data-family-panel="${theo}"]`)).toContainText('Sign consent');
    await expect(dp.locator('[data-profile-menu-trigger] [data-family-needs-badge]')).toHaveText('1');
    await shot(dp, '05-desktop');
    await dp.locator('[data-profile-menu-trigger]').click();
    await expect(dp.locator('[data-family-menu-card]').first()).toBeVisible();
    await shot(dp, '05-desktop-menu');
    await desk.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});
