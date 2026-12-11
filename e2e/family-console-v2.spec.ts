import { readFileSync, mkdirSync } from 'fs';
import { test, expect, type Page } from './helpers/test';
import { captionField, composeFooter, postSlide, slidePost } from './helpers/composer';
import { createQaOrg, deleteQaOrgs, rosterSeasonId } from './helpers/org';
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
    // Phase 3: "Post as" is gone; a guardian posts WITH the athlete.
    await expect(home.getByRole('button', { name: 'Post as' })).toHaveCount(0);
    await expect(home.locator(`[data-family-plate="${maya}"] [data-family-post-with="${maya}"]`)).toHaveText('Post with Maya');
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
    await expect(page.locator('[data-family-setup-step="1"]')).toContainText('Step 1 of 4 · Athlete');
    await shot(page, '11-step1');
    await page.goto('/app/guardian');
    await home.locator('[data-family-need="setup"]').click();
    await expect(page).toHaveURL(new RegExp(`/app/guardian/consent/${theo}\\?setup=1`));
    await expect(page.locator('[data-family-setup-step="2"]')).toContainText('Step 2 of 4 · Consent');
    await shot(page, '11-step2');
    await page.goto(`/app/guardian/credentials/${theo}?setup=1`);
    await expect(page.locator('[data-family-setup-step="3"]')).toContainText('Step 3 of 4 · Login');
    await expect(page.getByRole('button', { name: /Skip, I.ll manage it for now/ })).toBeVisible();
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

test('Family console v2, Controls: Quick set, a level changes what the server does, the athlete asks, the guardian allows @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    userIds.push(parent.id);
    await admin.from('profiles').update({ user_type: 'parent' }).eq('id', parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const theo = await createQaChild(parent.id, { firstName: 'Theo', lastName: 'Lee', handle: `qatheo${n}`, ageYears: 9 });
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
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const postAsMaya = async (caption: string) => {
      const r = await childCtx.request.post('/api/posts', { data: { caption, visibility: 'private' } });
      expect(r.ok(), await r.text()).toBe(true);
      const { data } = await admin.from('posts').select('status').eq('profile_id', maya).eq('caption', caption).single();
      return data?.status as string;
    };
    const savedLevels = async () =>
      (await admin.from('athlete_controls').select('posts, comments, chats_kids, chats_adults, notifications').eq('profile_id', maya).maybeSingle()).data;

    // Nothing saved: today's rule. A post is held.
    expect(await savedLevels()).toBeNull();
    expect(await postAsMaya(`Before controls ${n}`)).toBe('pending_approval');

    // ── Screen 8: the guardian's Controls.
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`/app/guardian/athlete/${maya}`);
    const panel = page.locator('[data-family-controls="ready"]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Suggested for 14: Growing');
    await expect(panel.locator('[data-family-preset-current]')).toHaveAttribute('data-family-preset-current', 'close');
    await expect(panel.locator('[data-family-control-row="posts"]')).toHaveAttribute('data-level', 'together');
    // Chats with adults stops at Heads up.
    await expect(panel.locator('[data-family-control-row="chats_adults"]').getByRole('radio')).toHaveCount(2);
    await expect(panel.locator('[data-family-control-row="posts"]').getByRole('radio')).toHaveCount(3);
    await noOverflow(page, 'controls');
    await shot(page, '08-controls-close');

    // Quick set: Growing, after a confirm.
    await panel.locator('[data-family-preset="growing"]').click();
    await page.getByRole('button', { name: 'Set Growing' }).click();
    await expect(panel.locator('[data-family-preset-current]')).toHaveAttribute('data-family-preset-current', 'growing');
    await expect(panel.locator('[data-family-control-row="posts"]')).toHaveAttribute('data-level', 'heads_up');
    expect(await savedLevels()).toEqual({ posts: 'heads_up', comments: 'heads_up', chats_kids: 'heads_up', chats_adults: 'together', notifications: 'heads_up' });
    const { data: afterGrowing } = await admin.from('profiles').select('visibility, messaging_permission, comment_moderation').eq('id', maya).single();
    expect(afterGrowing).toEqual({ visibility: 'private', messaging_permission: 'mutual_fans', comment_moderation: 'instant' });
    await expect(page.locator('[data-family-fold="Who can message"]')).toContainText('Mutual fans');
    await shot(page, '08-controls-growing');

    // Heads up: the post publishes and the guardian is told.
    expect(await postAsMaya(`Growing post ${n}`)).toBe('published');
    await expect.poll(async () =>
      (await admin.from('notifications').select('id').eq('user_id', parent.id).eq('type', 'post_heads_up')).data?.length ?? 0
    ).toBe(1);

    // One row back to Together: Custom, and the next post is held again.
    await panel.locator('[data-family-control-row="posts"]').getByRole('radio', { name: 'Together' }).click();
    await expect(panel.locator('[data-family-control-row="posts"]')).toHaveAttribute('data-level', 'together');
    await expect(panel.locator('[data-family-preset-current]')).toHaveAttribute('data-family-preset-current', 'custom');
    await expect.poll(async () => (await savedLevels())?.posts).toBe('together');
    expect(await postAsMaya(`Together again ${n}`)).toBe('pending_approval');

    // "Maya sees this": the athlete's wording, no selectors.
    await panel.locator('[data-family-athlete-view]').click();
    await expect(panel.locator('[data-family-control-row="chats_kids"]')).toContainText('Jordan sees who, never what');
    await expect(panel.getByRole('radio')).toHaveCount(0);
    await shot(page, '08-controls-athlete-view');
    await panel.locator('[data-family-athlete-view]').click();

    // The safety feed names the change.
    const { data: audit } = await admin.from('safety_settings_audit').select('field, old_value, new_value').eq('profile_id', maya).eq('field', 'control_posts').order('created_at', { ascending: true });
    expect(audit).toEqual([
      { field: 'control_posts', old_value: 'together', new_value: 'heads_up' },
      { field: 'control_posts', old_value: 'heads_up', new_value: 'together' },
    ]);

    // ── Screen 9: the athlete's read-only view, and Ask.
    const childPage = await childCtx.newPage();
    childPage.setDefaultTimeout(20_000);
    await childPage.goto('/settings?tab=privacy');
    const mine = childPage.locator('[data-family-athlete-controls]');
    await expect(mine).toBeVisible();
    await expect(mine).toContainText('Set by Jordan');
    await expect(mine.locator('[data-family-athlete-row="posts"]')).toContainText('Jordan OKs each post first');
    await expect(mine.getByRole('radio')).toHaveCount(0);
    await noOverflow(childPage, 'athlete controls');
    await mine.locator('[data-family-athlete-row="posts"]').getByRole('button', { name: 'Ask' }).click();
    await expect(mine.locator('[data-family-athlete-row="posts"] [data-family-asked]')).toBeVisible();
    await shot(childPage, '09-controls-athlete');
    // The athlete cannot change a level themselves.
    res = await childCtx.request.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'their_own' } } });
    expect(res.status()).toBe(403);
    // One open ask per row.
    res = await childCtx.request.post('/api/profile/controls/asks', { data: { row: 'posts' } });
    expect(res.status()).toBe(409);
    await childPage.close();

    // ── Needs you: Allow.
    await page.goto('/app/guardian');
    const askCard = page.locator('[data-family-need="control_ask"]');
    await expect(askCard).toContainText('Maya asked for more freedom: Posts');
    await shot(page, '13-ask-card');
    await askCard.getByRole('button', { name: 'Allow' }).click();
    await expect(askCard).toHaveCount(0);
    await expect.poll(async () => (await savedLevels())?.posts).toBe('heads_up');
    const { data: asks } = await admin.from('control_asks').select('status, decided_by').eq('profile_id', maya);
    expect(asks).toEqual([{ status: 'allowed', decided_by: parent.id }]);
    await expect.poll(async () =>
      (await admin.from('notifications').select('id').eq('user_id', maya).eq('type', 'control_ask_result')).data?.length ?? 0
    ).toBe(1);
    // The plate names the preset (read with the roster, so after a reload).
    await page.reload();
    await expect(page.locator(`[data-family-plate="${maya}"]`)).toContainText(/Growing/i);

    // ── Setup, step 4: a preset for a new athlete.
    await page.goto(`/app/guardian/setup-controls/${theo}?setup=1`);
    await expect(page.locator('[data-family-setup-step="4"]')).toContainText('Step 4 of 4 · Controls');
    const cards = page.locator('[data-family-controls="setup"]');
    await expect(cards).toContainText('Suggested for 9: Close');
    await expect(cards.locator('[data-family-preset="close"]')).toHaveAttribute('aria-pressed', 'true');
    await shot(page, '11-step4');
    await cards.locator('[data-family-preset="growing"]').click();
    await expect(cards.locator('[data-family-preset="growing"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-family-setup-finish]').click();
    await expect(page.locator('[data-family-home]')).toBeVisible();
    expect((await admin.from('athlete_controls').select('posts').eq('profile_id', theo).single()).data?.posts).toBe('heads_up');
    // Consent is not approved for Theo: Heads up or not, his post is still held.
    await page.close();
    await childCtx.close();
    await ctx.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

test('Family console v2, co-posting: Post with the athlete, the athlete OKs or declines, both names, no Post as @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  const statusOf = async (caption: string) =>
    (await admin.from('posts').select('id, status, profile_id, created_by_user_id').eq('caption', caption).maybeSingle()).data;

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    userIds.push(parent.id);
    await admin.from('profiles').update({ user_type: 'parent' }).eq('id', parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const theo = await createQaChild(parent.id, { firstName: 'Theo', lastName: 'Lee', handle: `qatheo${n}`, ageYears: 9 });
    const state = await mintStorageState(parent);
    const ctx = await browser.newContext({ storageState: state as never, viewport, baseURL: E2E_BASE_URL });
    const api = ctx.request;
    for (const id of [maya, theo]) {
      const res = await api.post(`/api/guardian/athletes/${id}/consent`, {
        multipart: {
          method: 'typed_signature',
          evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') },
        },
      });
      expect(res.ok(), await res.text()).toBe(true);
    }
    // Maya can sign in; Theo has no login.
    let res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);

    // ── No "Post as": a leftover selection is cleared, no yellow bar, no switcher.
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto('/app/guardian');
    const home = page.locator('[data-family-home]');
    await expect(home).toBeVisible();
    await page.evaluate(id => window.localStorage.setItem('ea:active-profile', id), maya);
    await page.reload();
    await expect(home).toBeVisible();
    await expect(page.locator(`[data-family-post-with="${maya}"]`).first()).toBeVisible();
    await expect(page.getByText('Posting as')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Post as' })).toHaveCount(0);
    expect(await page.evaluate(() => window.localStorage.getItem('ea:active-profile'))).toBeNull();

    // ── Screen 7: Post with Maya. The switch is on: it waits for her.
    const ask = `Tournament weekend ${n}`;
    await page.locator(`[data-family-post-with="${maya}"]`).first().click();
    const plate = page.locator('[data-copost-plate]');
    await expect(plate).toContainText('Maya Lee with you');
    await expect(plate).toContainText('Goes on Maya\u2019s profile');
    await expect(page.locator('[data-copost-ask-first]')).toHaveAttribute('data-copost-ask-first', 'on');
    await expect(page.locator('[data-copost-how-it-shows]')).toContainText('with Jordan · Guardian');
    await expect(page.locator('[data-copost-seen-by]')).toHaveText('Maya\u2019s fans');
    await captionField(page).fill(ask);
    await expect(composeFooter(page).locator('[data-slide-label]')).toHaveText('Slide to send to Maya');
    await noOverflow(page, 'post with');
    await shot(page, '07-post-with-ok-first');
    // The slide's keyboard path (its name says where the post goes).
    const sendKey = postSlide(page);
    await expect(sendKey).toHaveAttribute('aria-label', 'Slide to send to Maya');
    await expect(sendKey).not.toHaveAttribute('aria-disabled', 'true');
    await sendKey.focus();
    await sendKey.press('Enter');
    await expect(page.locator('[data-family-sent-note]')).toContainText('Sent to Maya');
    let row = await statusOf(ask);
    expect(row).toMatchObject({ status: 'pending_athlete_ok', profile_id: maya, created_by_user_id: parent.id });
    // The guardian's home shows it waiting, uncounted; the athlete was asked.
    await expect(page.locator('[data-family-need="copost_waiting"]')).toContainText('Waiting on Maya\u2019s OK');
    const { data: asked } = await admin.from('notifications').select('type, title').eq('user_id', maya).eq('type', 'copost_request');
    expect(asked).toEqual([{ type: 'copost_request', title: 'Jordan wants to post with you' }]);
    // Nobody else is served it, and the guardian cannot OK it for her.
    res = await api.get(`/api/posts?userId=${maya}`);
    expect(JSON.stringify(await res.json())).not.toContain(ask);
    res = await api.patch('/api/posts', { data: { postId: row!.id, action: 'athlete_ok' } });
    expect(res.status()).toBe(403);
    res = await api.patch('/api/posts', { data: { postId: row!.id, action: 'approve' } });
    expect(res.status()).toBe(400);
    await shot(page, '07-waiting-row');

    // ── Screen 12: Maya sees the request and says OK.
    const kid = await childCtx.newPage();
    kid.setDefaultTimeout(20_000);
    await kid.goto('/athlete');
    await expect(kid.locator('[data-managed-with]')).toContainText('Managed with Jordan');
    const link = kid.locator('[data-copost-request-link]');
    await expect(link).toContainText('Jordan wants to post with you');
    await shot(kid, '12-managed-with');
    await link.click();
    const request = kid.locator('[data-post-detail] [data-copost-request]');
    await expect(request).toContainText('Jordan wants to post with you');
    await noOverflow(kid, 'athlete request');
    await shot(kid, '12-copost-request');
    await request.locator('[data-copost-ok]').click();
    await expect(kid.locator('[data-post-detail] [data-copost-posted]')).toBeVisible();
    row = await statusOf(ask);
    expect(row?.status).toBe('published');
    const { data: told } = await admin.from('notifications').select('title').eq('user_id', parent.id).eq('type', 'copost_result');
    expect(told).toEqual([{ title: 'Maya said OK. Your post is up' }]);
    // A second answer changes nothing.
    res = await childCtx.request.patch('/api/posts', { data: { postId: row!.id, action: 'athlete_decline' } });
    expect(res.status()).toBe(400);
    // Both names on the card.
    await kid.reload();
    await expect(kid.locator('[data-post-detail] [data-post-byline]')).toHaveText('with Jordan · Guardian');
    await shot(kid, '12-both-names');

    // ── "Not this one": a second request, declined. It is gone, the guardian is told.
    const no = `Not this one ${n}`;
    res = await api.post('/api/posts', { data: { caption: no, visibility: 'private', targetProfileId: maya, athleteOkFirst: true } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await statusOf(no))?.status).toBe('pending_athlete_ok');
    await kid.goto('/athlete');
    await kid.locator('[data-copost-request-link]').click();
    await kid.locator('[data-post-detail] [data-copost-request]').locator('[data-copost-decline]').click();
    await expect(kid.locator('[data-post-detail] [data-copost-declined]')).toBeVisible();
    expect((await statusOf(no))?.status).toBe('rejected');
    // After a reload it is still HER no, never "Not approved by a guardian".
    await kid.goto(`/feed?post=${(await statusOf(no))!.id}`);
    await expect(kid.locator('[data-post-rejected="by-athlete"]').first()).toContainText('You said not this one');
    await expect(kid.locator('[data-post-rejected="by-guardian"]')).toHaveCount(0);
    const { data: toldNo } = await admin.from('notifications').select('title').eq('user_id', parent.id).eq('type', 'copost_result').order('created_at', { ascending: false }).limit(1);
    expect(toldNo?.[0]?.title).toBe('Maya said not this one');

    // ── The guardian cancels one that is still waiting.
    const gone = `Changed my mind ${n}`;
    res = await api.post('/api/posts', { data: { caption: gone, visibility: 'private', targetProfileId: maya, athleteOkFirst: true } });
    expect(res.ok(), await res.text()).toBe(true);
    await page.reload();
    await page.locator('[data-family-need="copost_waiting"]').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Delete the post' }).click();
    await expect(page.locator('[data-family-need="copost_waiting"]')).toHaveCount(0);
    expect(await statusOf(gone)).toBeNull();

    // ── Theo has no login: no switch, and the post goes straight up (as today).
    const direct = `Theo at practice ${n}`;
    await page.locator(`[data-family-post-with="${theo}"]`).first().click();
    await expect(page.locator('[data-copost-plate]')).toContainText('Theo Lee with you');
    await expect(page.locator('[data-copost-ask-first]')).toHaveCount(0);
    await captionField(page).fill(direct);
    await expect(composeFooter(page).locator('[data-slide-label]')).toHaveText('Slide to post');
    await shot(page, '07-post-with-no-login');
    await slidePost(page);
    await expect(page.locator('[data-family-sent-note]')).toContainText('Posted on Theo');
    expect(await statusOf(direct)).toMatchObject({ status: 'published', profile_id: theo, created_by_user_id: parent.id });
    // Asking for the OK anyway changes nothing for an athlete who cannot answer.
    res = await api.post('/api/posts', { data: { caption: `${direct} 2`, visibility: 'private', targetProfileId: theo, athleteOkFirst: true } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await statusOf(`${direct} 2`))?.status).toBe('published');

    await kid.close();
    await page.close();
    await childCtx.close();
    await ctx.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

test('Family console v2, co-chat: an adult and the athlete only chat with a guardian in it; groups, leaving, a follow is no exception, the handover close @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  const conv = async (id: string) =>
    (await admin.from('conversations').select('type, cochat_for, paused_at, closed_at').eq('id', id).single()).data;
  const row = async (id: string, profileId: string) =>
    (await admin.from('conversation_participants').select('held_at, left_at, seat_for').eq('conversation_id', id).eq('profile_id', profileId).maybeSingle()).data;

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const coach = await createQaUser({ displayName: 'Sam Daniels', firstName: 'Sam', lastName: 'Daniels' });
    const oldFriend = await createQaUser({ displayName: 'Pat Old', firstName: 'Pat', lastName: 'Old' });
    const fan = await createQaUser({ displayName: 'Fay Fan', firstName: 'Fay', lastName: 'Fan' });
    userIds.push(parent.id, coach.id, oldFriend.id, fan.id);
    await admin.from('profiles').update({ user_type: 'parent' }).eq('id', parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const ctx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, viewport, baseURL: E2E_BASE_URL });
    const api = ctx.request;
    let res = await api.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    const child = childCtx.request;
    res = await child.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const open = async (user: typeof coach) => browser.newContext({ storageState: (await mintStorageState(user)) as never, viewport, baseURL: E2E_BASE_URL });
    const coachCtx = await open(coach);
    const oldCtx = await open(oldFriend);
    const fanCtx = await open(fan);
    // The messaging setting is its own dial (it decides who may write at all).
    const openDoor = () => admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    await openDoor();

    // ── Before Controls are saved: an approved adult and Maya have an ordinary chat.
    await admin.from('approved_contacts').upsert(
      { child_profile_id: maya, contact_profile_id: oldFriend.id, status: 'approved', source: 'guardian_decision' },
      { onConflict: 'child_profile_id,contact_profile_id' }
    );
    res = await oldCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const oldId = (await res.json()).conversationId as string;
    res = await oldCtx.request.post(`/api/messages/${oldId}/messages`, { data: { type: 'text', content: `Old hello ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await conv(oldId)).toMatchObject({ type: 'direct', cochat_for: null });
    // A fan Maya follows: a follow is no exception.
    await admin.from('follows').insert({ follower_id: maya, following_id: fan.id, status: 'accepted' });
    await admin.from('approved_contacts').upsert(
      { child_profile_id: maya, contact_profile_id: fan.id, status: 'approved', source: 'guardian_decision' },
      { onConflict: 'child_profile_id,contact_profile_id' }
    );
    res = await fanCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const fanId = (await res.json()).conversationId as string;

    // ── The guardian saves Controls with Chats with adults at Together.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { chats_adults: 'together', posts: 'heads_up' } } });
    expect(res.ok(), await res.text()).toBe(true);
    await openDoor();
    // Both old chats are now paused co-chats, the followed fan's too.
    expect(await conv(oldId)).toMatchObject({ type: 'group', cochat_for: maya });
    expect((await conv(oldId))?.paused_at).toBeTruthy();
    expect(await conv(fanId)).toMatchObject({ type: 'group', cochat_for: maya });
    res = await oldCtx.request.post(`/api/messages/${oldId}/messages`, { data: { type: 'text', content: 'still there?' } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('cochat_paused');
    res = await child.post(`/api/messages/${oldId}/messages`, { data: { type: 'text', content: 'hi' } });
    expect(res.status()).toBe(403);
    res = await fanCtx.request.post(`/api/messages/${fanId}/messages`, { data: { type: 'text', content: `Fan hello ${n}` } });
    expect((await res.json()).code).toBe('cochat_paused');

    // ── A new adult writes first: Maya sees nothing, the guardian is asked.
    res = await coachCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const made = await res.json();
    expect(made).toMatchObject({ cochat: true, waiting: true });
    const coachId = made.conversationId as string;
    res = await coachCtx.request.post(`/api/messages/${coachId}/messages`, { data: { type: 'text', content: `Practice moved to 5 ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await child.get(`/api/messages/${coachId}`)).status()).toBe(404);
    expect((await row(coachId, maya))?.held_at).toBeTruthy();
    // No second thread on a retry.
    res = await coachCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect((await res.json()).conversationId).toBe(coachId);

    // The coach's side says it is waiting.
    const coachPage = await coachCtx.newPage();
    coachPage.setDefaultTimeout(20_000);
    await coachPage.goto(`/messages/${coachId}`);
    await expect(coachPage.locator('[data-cochat-banner="wait"]')).toContainText('Waiting for a parent to join');
    await shot(coachPage, '06-co-chat-waiting');

    // ── The guardian's Needs you: three chats to join. Join the coach's.
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto('/app/guardian');
    const home = page.locator('[data-family-home]');
    await expect(home.locator('[data-family-need="cochat_request"]')).toHaveCount(3);
    const card = home.locator('[data-family-need="cochat_request"]').filter({ hasText: 'Sam Daniels and Maya want to chat' });
    await expect(card).toContainText('You see everything said in it');
    await noOverflow(page, 'needs you with co-chat');
    await shot(page, '06-co-chat-request');
    await card.getByRole('button', { name: 'Join the chat' }).click();
    await page.waitForURL(`**/messages/${coachId}`);
    await expect(page.locator('[data-cochat-banner="ok"]')).toContainText('Adults only reach Maya with you in the chat');
    await expect(page.locator('[data-cochat-subtitle]')).toHaveText('With Maya and you');
    await expect(page.getByText(`Practice moved to 5 ${n}`)).toBeVisible();
    await expect(page.getByPlaceholder('Message the group')).toBeVisible();
    await noOverflow(page, 'co-chat thread');
    await shot(page, '06-co-chat');
    expect(await row(coachId, parent.id)).toMatchObject({ seat_for: maya, left_at: null });
    expect((await row(coachId, maya))?.held_at).toBeNull();

    // Maya sees it from the first message; everyone can write; the guardian is labelled.
    res = await child.get(`/api/messages/${coachId}`);
    expect(res.ok(), await res.text()).toBe(true);
    expect(JSON.stringify(await res.json())).toContain(`Practice moved to 5 ${n}`);
    res = await api.post(`/api/messages/${coachId}/messages`, { data: { type: 'text', content: `Thanks Sam ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await child.post(`/api/messages/${coachId}/messages`, { data: { type: 'text', content: `See you there ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    await coachPage.reload();
    await expect(coachPage.locator('[data-cochat-banner="ok"]')).toContainText('A parent is in this chat with Maya');
    await expect(coachPage.locator('[data-bubble-role]').first()).toContainText('Guardian');
    // Nobody is added to a co-chat, and the adult cannot remove the guardian.
    res = await coachCtx.request.post(`/api/messages/${coachId}/participants`, { data: { profileIds: [fan.id] } });
    expect(res.status()).toBe(403);
    res = await coachCtx.request.delete(`/api/messages/${coachId}/participants/${parent.id}`);
    expect(res.status()).toBe(403);

    // ── The guardian leaves: paused, and asked again. Joining re-opens it.
    res = await api.delete(`/api/messages/${coachId}/participants/${parent.id}`);
    expect(res.ok(), await res.text()).toBe(true);
    expect((await conv(coachId))?.paused_at).toBeTruthy();
    res = await child.post(`/api/messages/${coachId}/messages`, { data: { type: 'text', content: 'anyone?' } });
    expect((await res.json()).code).toBe('cochat_paused');
    res = await api.post(`/api/guardian/athletes/${maya}/cochats/${coachId}`, { data: { decision: 'join' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await conv(coachId))?.paused_at).toBeNull();

    // ── Maya writes first to a new adult: the same, the other way round.
    const scout = await createQaUser({ displayName: 'Rae Scout', firstName: 'Rae', lastName: 'Scout' });
    userIds.push(scout.id);
    res = await child.post('/api/messages', { data: { type: 'direct', participantId: scout.id } });
    expect(res.ok(), await res.text()).toBe(true);
    const scoutId = (await res.json()).conversationId as string;
    expect(await conv(scoutId)).toMatchObject({ type: 'group', cochat_for: maya });
    expect((await row(scoutId, scout.id))?.held_at).toBeTruthy();
    // Decline: both leave, the contact is denied.
    res = await api.post(`/api/guardian/athletes/${maya}/cochats/${scoutId}`, { data: { decision: 'decline' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await row(scoutId, maya))?.left_at).toBeTruthy();
    expect((await child.get(`/api/messages/${scoutId}`)).status()).toBe(404);
    const { data: denied } = await admin.from('approved_contacts').select('status').eq('child_profile_id', maya).eq('contact_profile_id', scout.id).single();
    expect(denied?.status).toBe('denied');

    // ── The Growing dial (mutual followers only): a stranger is refused as
    // before; a mutual follower gets in, and it is still a co-chat.
    await admin.from('profiles').update({ messaging_permission: 'mutual_fans' }).eq('id', maya);
    const mentor = await createQaUser({ displayName: 'Mo Mentor', firstName: 'Mo', lastName: 'Mentor' });
    const stranger = await createQaUser({ displayName: 'Sol Stranger', firstName: 'Sol', lastName: 'Stranger' });
    userIds.push(mentor.id, stranger.id);
    await admin.from('follows').insert([
      { follower_id: maya, following_id: mentor.id, status: 'accepted' },
      { follower_id: mentor.id, following_id: maya, status: 'accepted' },
    ]);
    const mentorCtx = await open(mentor);
    const strangerCtx = await open(stranger);
    res = await strangerCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.status()).toBe(403);
    res = await mentorCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await res.json()).toMatchObject({ cochat: true, waiting: true });
    await mentorCtx.close();
    await strangerCtx.close();
    await openDoor();

    // ── A group with an adult in it: hidden from Maya until her guardian joins.
    res = await coachCtx.request.post('/api/messages', { data: { type: 'group', name: `U14 Blue ${n}`, participantIds: [maya, fan.id] } });
    expect(res.ok(), await res.text()).toBe(true);
    const groupId = (await res.json()).conversationId as string;
    expect((await row(groupId, maya))?.held_at).toBeTruthy();
    expect((await child.get(`/api/messages/${groupId}`)).status()).toBe(404);
    await page.goto('/app/guardian');
    const groupCard = home.locator('[data-family-need="cochat_request"]').filter({ hasText: 'Maya is in a group chat with an adult' });
    await expect(groupCard).toContainText('You will see the whole group');
    await groupCard.getByRole('button', { name: 'Join the chat' }).click();
    await page.waitForURL(`**/messages/${groupId}`);
    await expect(page.locator('[data-cochat-banner="ok"]')).toContainText('You see the whole group');
    expect((await row(groupId, maya))?.held_at).toBeNull();
    expect((await child.get(`/api/messages/${groupId}`)).ok()).toBe(true);
    await coachPage.goto(`/messages/${groupId}`);
    await expect(coachPage.locator('[data-cochat-banner="ok"]')).toHaveText('Parents are in this chat');
    await shot(coachPage, '06-co-chat-group');

    // ── A guardian who is an ordinary member counts as the seat; with them
    // gone the group is judged again (the security pass, Dec 4).
    res = await coachCtx.request.post('/api/messages', { data: { type: 'group', name: `Car pool ${n}`, participantIds: [maya, parent.id] } });
    expect(res.ok(), await res.text()).toBe(true);
    const poolId = (await res.json()).conversationId as string;
    expect((await row(poolId, maya))?.held_at).toBeNull(); // her guardian is in the room
    // The join door opens only a chat that is waiting for a guardian (or has one seated).
    res = await api.post(`/api/guardian/athletes/${maya}/cochats/${poolId}`, { data: { decision: 'join' } });
    expect(res.status()).toBe(404);
    res = await api.post(`/api/guardian/athletes/${maya}/cochats/${poolId}`, { data: { decision: 'decline' } });
    expect(res.status()).toBe(404);
    expect((await row(poolId, maya))?.left_at).toBeNull();
    // The group's admin removes the guardian: Maya's row is held at once.
    res = await coachCtx.request.delete(`/api/messages/${poolId}/participants/${parent.id}`);
    expect(res.ok(), await res.text()).toBe(true);
    expect((await row(poolId, maya))?.held_at).toBeTruthy();
    expect((await child.get(`/api/messages/${poolId}`)).status()).toBe(404);
    // Now it IS waiting: the guardian can join, and the room opens again.
    res = await api.post(`/api/guardian/athletes/${maya}/cochats/${poolId}`, { data: { decision: 'join' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await row(poolId, maya))?.held_at).toBeNull();
    expect((await row(poolId, parent.id))?.seat_for).toBe(maya);

    // ── The Controls screen says what a guardian sees.
    await page.goto(`/app/guardian/athlete/${maya}`);
    const panel = page.locator('[data-family-controls="ready"]');
    await expect(panel.locator('[data-family-control-row="chats_adults"]')).toContainText('You are in every chat with an adult');
    await expect(panel).toContainText('You only see chats you have joined. Chats between kids are never shown to you.');
    await noOverflow(page, 'controls with co-chat');

    // ── The handover's close: seats end, co-chats are read-only, nothing stays hidden.
    const { endCoChatsAtHandover } = await import('../src/lib/family/cochat-server');
    await endCoChatsAtHandover(admin, maya);
    expect((await conv(coachId))?.closed_at).toBeTruthy();
    expect((await row(coachId, parent.id))?.left_at).toBeTruthy();
    res = await child.get(`/api/messages/${coachId}`);
    expect(res.ok(), await res.text()).toBe(true);
    res = await child.post(`/api/messages/${coachId}/messages`, { data: { type: 'text', content: 'hello?' } });
    expect((await res.json()).code).toBe('cochat_closed');

    await coachPage.close();
    await page.close();
    for (const c of [coachCtx, oldCtx, fanCtx, childCtx, ctx]) await c.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

test('Family console v2, co-managers: a helper with abilities, alerts per person, both guardians agree to loosen, Recent @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const other = await createQaUser({ displayName: 'Alex Lee', firstName: 'Alex', lastName: 'Lee' });
    const gran = await createQaUser({ displayName: 'Gran Lee', firstName: 'Gran', lastName: 'Lee' });
    userIds.push(parent.id, other.id, gran.id);
    await admin.from('profiles').update({ user_type: 'parent' }).in('id', [parent.id, other.id, gran.id]);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const open = async (user: typeof parent) => browser.newContext({ storageState: (await mintStorageState(user)) as never, viewport, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const api = ctx.request;
    let res = await api.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const postAsMaya = async (caption: string) => {
      const r = await childCtx.request.post('/api/posts', { data: { caption, visibility: 'private' } });
      expect(r.ok(), await r.text()).toBe(true);
      return (await admin.from('posts').select('id, status').eq('profile_id', maya).eq('caption', caption).single()).data!;
    };
    const access = async (userId: string) =>
      (await admin.from('profile_access').select('role, can_schedule, can_approvals, can_chats, label, alerts').eq('user_id', userId).eq('profile_id', maya).maybeSingle()).data;
    const bells = async (userId: string, type: string) =>
      (await admin.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('type', type)).count ?? 0;
    const queueKinds = async (c: typeof ctx) => ((await (await c.request.get('/api/guardian/queue')).json()).items as Array<{ kind: string }>).map(i => i.kind);

    // ── A second guardian (the cap stays two).
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: other.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    const otherCtx = await open(other);

    // ── Invite a helper: a role word and Schedule only. The invite carries them.
    res = await api.post(`/api/guardian/athletes/${maya}/guardians`, { data: { email: gran.email, role: 'viewer', abilities: ['schedule', 'controls'], label: ' Grandparent ' } });
    expect(res.ok(), await res.text()).toBe(true);
    const token = ((await res.json()).inviteUrl as string).split('/invite/')[1];
    const granCtx = await open(gran);
    res = await granCtx.request.post(`/api/invites/${token}/claim`);
    expect(res.ok(), await res.text()).toBe(true);
    expect(await access(gran.id)).toEqual({ role: 'viewer', can_schedule: true, can_approvals: false, can_chats: false, label: 'Grandparent', alerts: 'all' });

    // ── The roster by seat (Dec 11 2026): a full guardian reads the birth date,
    //    a view-only seat gets the age and never the date; her screen still shows the age.
    const rosterText = async (c: typeof ctx) => (await c.request.get('/api/guardian/athletes')).text();
    const rowOf = (text: string) => (JSON.parse(text).athletes as Array<Record<string, unknown>>).find(a => a.id === maya)!;
    const parentRow = rowOf(await rosterText(ctx));
    expect(parentRow.dob).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(typeof parentRow.age).toBe('number');
    const granRoster = await rosterText(granCtx);
    expect(granRoster).not.toContain('"dob"');
    const granSeatRow = rowOf(granRoster);
    expect(granSeatRow.age).toBe(parentRow.age);
    expect(granSeatRow.dobKnown).toBe(true);
    const granHome = await granCtx.newPage();
    await granHome.goto('/app/guardian');
    await expect(granHome.getByText(`${parentRow.age} · @qamaya${n}`).first()).toBeVisible({ timeout: 20_000 });
    await noOverflow(granHome, 'a view-only seat\'s Family home');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await granHome.screenshot({ path: `${SHOTS}/view-only-seat-home.png` }); }
    await granHome.close();

    // ── Schedule only: she cannot review, change Controls, join chats or manage people.
    const first = await postAsMaya(`Helper test one ${n}`);
    expect(first.status).toBe('pending_approval');
    expect(await queueKinds(granCtx)).not.toContain('approve_post');
    res = await granCtx.request.patch('/api/posts', { data: { postId: first.id, action: 'approve' } });
    expect(res.status()).toBe(403);
    res = await granCtx.request.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'their_own' } } });
    expect(res.status()).toBe(403);
    res = await granCtx.request.post(`/api/guardian/athletes/${maya}/cochats/00000000-0000-4000-8000-000000000000`, { data: { decision: 'join' } });
    expect(res.status()).toBe(403);
    res = await granCtx.request.patch(`/api/guardian/athletes/${maya}/guardians`, { data: { userId: gran.id, abilities: ['approvals', 'chats'] } });
    expect(res.status()).toBe(403);
    res = await granCtx.request.patch(`/api/guardian/athletes/${maya}/managers`, { data: { loosenNeedsBoth: true } });
    expect(res.status()).toBe(403);
    expect(await bells(gran.id, 'post_pending_approval')).toBe(0);

    // ── Screen 10: the guardian's Managers. Give Gran Approvals.
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`/app/guardian/athlete/${maya}`);
    await page.locator('[data-family-athlete-hero]').getByRole('tab', { name: 'Account' }).click();
    const panel = page.locator('[data-family-managers="ready"]');
    await expect(panel).toBeVisible();
    const granRow = panel.locator(`[data-family-manager="${gran.id}"]`);
    await expect(granRow.locator('[data-family-manager-role]')).toHaveText('Grandparent');
    await expect(granRow.locator('[data-lamp="schedule"]')).toHaveAttribute('data-on', 'true');
    await expect(granRow.locator('[data-lamp="controls"]')).toHaveAttribute('data-on', 'false');
    await expect(panel.locator(`[data-family-manager="${other.id}"] [data-lamp="controls"]`)).toHaveAttribute('data-on', 'true');
    await granRow.getByRole('button').first().click();
    await granRow.locator('[data-family-ability="approvals"]').click();
    await expect(granRow.locator('[data-lamp="approvals"]')).toHaveAttribute('data-on', 'true');
    expect(await access(gran.id)).toMatchObject({ can_schedule: true, can_approvals: true, can_chats: false });
    await noOverflow(page, 'managers');
    await shot(page, '10-managers');

    // ── Now she reviews: the queue shows her the post, she is told about the next one, she approves.
    expect(await queueKinds(granCtx)).toEqual(['approve_post']);
    // The review screen loads the post for her too (it was empty for a helper).
    const granPending = ((await (await granCtx.request.get('/api/guardian/pending-posts')).json()).posts as Array<{ id: string }>).map(p => p.id);
    expect(granPending).toContain(first.id);
    await postAsMaya(`Helper test two ${n}`);
    expect(await bells(gran.id, 'post_pending_approval')).toBe(1);
    res = await granCtx.request.patch('/api/posts', { data: { postId: first.id, action: 'approve' } });
    expect(res.ok(), await res.text()).toBe(true);
    // First to act: the second answer finds nothing waiting.
    res = await api.patch('/api/posts', { data: { postId: first.id, action: 'approve' } });
    expect(res.status()).toBe(400);

    // ── Her own alerts: Weekly summary only → no more bells; the guardian still gets them.
    const granPage = await granCtx.newPage();
    granPage.setDefaultTimeout(20_000);
    await granPage.goto('/app/guardian');
    await expect(granPage.locator('[data-family-helper-chip]')).toHaveText('Helper');
    const mine = granPage.locator(`[data-family-helper="${maya}"]`);
    await expect(mine).toContainText('Grandparent · Schedule, Approvals');
    await expect(granPage.locator('[data-family-need="approve_post"]')).toHaveCount(1);
    await mine.getByRole('radio', { name: 'Weekly summary only' }).click();
    await expect(mine.locator('[data-family-alerts]')).toHaveAttribute('data-family-alerts', 'digest');
    await expect.poll(async () => (await access(gran.id))?.alerts).toBe('digest');
    await noOverflow(granPage, 'helper home');
    await shot(granPage, '10-helper-home');
    const parentBells = await bells(parent.id, 'post_pending_approval');
    await postAsMaya(`Helper test three ${n}`);
    expect(await bells(gran.id, 'post_pending_approval')).toBe(1);
    expect(await bells(parent.id, 'post_pending_approval')).toBe(parentBells + 1);

    // ── How you decide: both must agree to loosen.
    await page.reload();
    await page.locator('[data-family-athlete-hero]').getByRole('tab', { name: 'Account' }).click();
    await expect(panel.locator('[data-family-recent]')).toContainText('Gran approved a post');
    await expect(panel.locator('[data-family-recent]')).toContainText('Jordan changed what Gran can do');
    await panel.locator('[data-family-loosen-switch]').click();
    await expect(panel.locator('[data-family-loosen-switch]')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => (await admin.from('athlete_family_settings').select('loosen_needs_both').eq('profile_id', maya).maybeSingle()).data?.loosen_needs_both).toBe(true);
    const levels = async () => (await admin.from('athlete_controls').select('posts, comments').eq('profile_id', maya).maybeSingle()).data;
    // Tightening (and a first save that loosens nothing) goes straight through.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'together' } } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()).waiting).toBeUndefined();
    expect(await levels()).toMatchObject({ posts: 'together' });
    // Loosening waits: nothing is saved, the other guardian is asked, not the asker.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'heads_up' } } });
    expect(res.ok(), await res.text()).toBe(true);
    const waiting = await res.json();
    expect(waiting).toMatchObject({ waiting: true, loosened: ['posts'] });
    expect(await levels()).toMatchObject({ posts: 'together' });
    expect(await queueKinds(ctx)).not.toContain('control_agreement');
    expect(await queueKinds(otherCtx)).toContain('control_agreement');
    expect(await queueKinds(granCtx)).not.toContain('control_agreement');
    res = await api.post(`/api/guardian/control-agreements/${waiting.agreementId}`, { data: { decision: 'agree' } });
    expect(res.status()).toBe(403);
    res = await granCtx.request.post(`/api/guardian/control-agreements/${waiting.agreementId}`, { data: { decision: 'agree' } });
    expect(res.status()).toBe(404);
    // The other guardian agrees from their Needs you.
    const otherPage = await otherCtx.newPage();
    otherPage.setDefaultTimeout(20_000);
    await otherPage.goto('/app/guardian');
    const card = otherPage.locator('[data-family-need="control_agreement"]');
    await expect(card).toContainText('Jordan wants to give Maya more freedom');
    await expect(card).toContainText('Posts to Heads up');
    await noOverflow(otherPage, 'agreement card');
    await shot(otherPage, '10-agreement');
    await card.getByRole('button', { name: 'Agree' }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(async () => (await levels())?.posts).toBe('heads_up');
    expect(await bells(parent.id, 'control_agreement_result')).toBe(1);
    res = await otherCtx.request.post(`/api/guardian/control-agreements/${waiting.agreementId}`, { data: { decision: 'agree' } });
    expect(res.status()).toBe(409);

    // ── "Both must agree" has no way around it (Dec 8 2026). With the switch
    // on, four more actions wait for the other guardian: nothing changes first.
    const safetyUrl = `/api/guardian/athletes/${maya}/safety`;
    const managersUrl = `/api/guardian/athletes/${maya}/managers`;
    const agreeAs = async (c: typeof otherCtx, id: string, decision: 'agree' | 'not_yet') => c.request.post(`/api/guardian/control-agreements/${id}`, { data: { decision } });
    // Turning the switch off.
    res = await api.patch(managersUrl, { data: { loosenNeedsBoth: false } });
    let asked = await res.json();
    expect(asked).toMatchObject({ ok: true, waiting: true });
    expect((await (await api.get(managersUrl)).json()).loosenNeedsBoth).toBe(true);
    expect((await agreeAs(ctx, asked.agreementId, 'agree')).status()).toBe(403);
    expect((await agreeAs(otherCtx, asked.agreementId, 'not_yet')).ok()).toBe(true);
    expect((await (await api.get(managersUrl)).json()).loosenNeedsBoth).toBe(true);
    // Pre-approving club coaches: waits, then lands when the other agrees.
    res = await api.patch(safetyUrl, { data: { clubVerified: 'pre_approved' } });
    asked = await res.json();
    expect(asked).toMatchObject({ waiting: true, clubVerified: 'ask' });
    expect((await agreeAs(otherCtx, asked.agreementId, 'agree')).ok()).toBe(true);
    expect((await (await api.get(safetyUrl)).json()).clubVerified).toBe('pre_approved');
    // Tightening back needs nobody.
    res = await api.patch(safetyUrl, { data: { clubVerified: 'ask' } });
    expect((await res.json()).waiting).toBeUndefined();
    // Quiet hours: setting them needs nobody, turning them off waits.
    res = await api.patch(safetyUrl, { data: { quiet: { start: '21:00', end: '07:00', tz: 'America/Toronto' } } });
    expect((await res.json()).waiting).toBeUndefined();
    res = await api.patch(safetyUrl, { data: { quiet: null } });
    asked = await res.json();
    expect(asked.waiting).toBe(true);
    expect(asked.quiet).toMatchObject({ start: '21:00' });
    expect((await agreeAs(otherCtx, asked.agreementId, 'agree')).ok()).toBe(true);
    expect((await (await api.get(safetyUrl)).json()).quiet).toBeNull();
    // Removing the other guardian: they are asked, in words about them.
    const guardiansUrl = `/api/guardian/athletes/${maya}/guardians`;
    const isGuardian = async (id: string) => ((await admin.from('profile_access').select('role').eq('profile_id', maya).eq('user_id', id).maybeSingle()).data?.role ?? null);
    res = await api.delete(guardiansUrl, { data: { guardianUserId: other.id } });
    asked = await res.json();
    expect(asked).toMatchObject({ ok: true, waiting: true });
    expect(await isGuardian(other.id)).toBe('guardian');
    const removeCard = await otherCtx.newPage();
    await removeCard.goto('/app/guardian');
    await expect(removeCard.locator('[data-family-need="control_agreement"]')).toContainText('wants to remove you as Maya’s guardian'.replace('’', "'"));
    await removeCard.close();
    expect((await agreeAs(otherCtx, asked.agreementId, 'not_yet')).ok()).toBe(true);
    expect(await isGuardian(other.id)).toBe('guardian');

    // ── Abilities off again: she is view only, and the queue is empty for her.
    res = await api.patch(`/api/guardian/athletes/${maya}/guardians`, { data: { userId: gran.id, abilities: [] } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await queueKinds(granCtx)).toEqual([]);

    for (const p of [page, granPage, otherPage]) await p.close();
    for (const c of [ctx, otherCtx, granCtx, childCtx]) await c.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

test('Family console v2, safety: quiet hours hold messages, pre-approved club coaches, Lock now and unlock @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const orgIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const other = await createQaUser({ displayName: 'Alex Lee', firstName: 'Alex', lastName: 'Lee' });
    const coach = await createQaUser({ displayName: 'Sam Daniels', firstName: 'Sam', lastName: 'Daniels' });
    const friend = await createQaUser({ displayName: 'Pat Old', firstName: 'Pat', lastName: 'Old' });
    const stranger = await createQaUser({ displayName: 'Nat New', firstName: 'Nat', lastName: 'New' });
    userIds.push(parent.id, other.id, coach.id, friend.id, stranger.id);
    await admin.from('profiles').update({ user_type: 'parent' }).in('id', [parent.id, other.id]);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const open = async (user: typeof parent) => browser.newContext({ storageState: (await mintStorageState(user)) as never, viewport, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const api = ctx.request;
    let res = await api.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    const child = childCtx.request;
    res = await child.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: other.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    const otherCtx = await open(other);
    const coachCtx = await open(coach);
    const friendCtx = await open(friend);
    const strangerCtx = await open(stranger);
    const safety = `/api/guardian/athletes/${maya}/safety`;
    const bells = async (userId: string, type: string) =>
      (await admin.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('type', type)).count ?? 0;
    const queue = async (c: typeof ctx) => (await (await c.request.get('/api/guardian/queue')).json()).items as Array<{ kind: string; id: string; change?: { unlock?: boolean } }>;
    const threadTexts = async (c: typeof child, id: string) =>
      ((await (await c.get(`/api/messages/${id}`)).json()).messages as Array<{ content: string | null }>).map(m => m.content);
    const unread = async (c: typeof child) => (await (await c.get('/api/messages/unread-count')).json()).count as number;
    const profileNow = async () => (await admin.from('profiles').select('visibility, messaging_permission').eq('id', maya).single()).data!;

    // Controls: posts are Maya's own, chats with adults at Heads up for now. The door is open.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'their_own', chats_adults: 'heads_up' } } });
    expect(res.ok(), await res.text()).toBe(true);
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    await admin.from('approved_contacts').upsert(
      { child_profile_id: maya, contact_profile_id: friend.id, status: 'approved', source: 'guardian_decision' },
      { onConflict: 'child_profile_id,contact_profile_id' }
    );
    res = await friendCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const friendChat = (await res.json()).conversationId as string;

    // An ordinary message arrives and counts, as always.
    res = await friendCtx.request.post(`/api/messages/${friendChat}/messages`, { data: { type: 'text', content: `Day hello ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await unread(child)).toBe(1);
    const listed = ((await (await child.get('/api/messages')).json()).conversations as Array<{ id: string; unread_count: number; last_message: { content: string } | null }>).find(c => c.id === friendChat);
    expect(listed?.unread_count).toBe(1);
    expect(listed?.last_message?.content).toBe(`Day hello ${n}`);

    // ── Quiet hours: a window around now. Only a guardian sets it.
    const hhmm = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    const quiet = { start: hhmm(new Date(Date.now() - 3_600_000)), end: hhmm(new Date(Date.now() + 3_600_000)), tz: 'UTC' };
    res = await friendCtx.request.patch(safety, { data: { quiet } });
    expect(res.status()).toBe(403);
    res = await api.patch(safety, { data: { quiet: { ...quiet, tz: 'Mars/Base' } } });
    expect(res.status()).toBe(400);
    res = await api.patch(safety, { data: { quiet } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()).quiet).toEqual(quiet);
    expect((await (await child.get('/api/profile/controls')).json()).quiet).toEqual(quiet);

    // A message to Maya waits: the sender sees it, Maya does not, nothing counts, no bell.
    const bellsBefore = await bells(maya, 'new_message');
    const unreadBefore = await unread(child);
    res = await friendCtx.request.post(`/api/messages/${friendChat}/messages`, { data: { type: 'text', content: `Late hello ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    const held = (await admin.from('messages').select('quiet_for, deliver_after').eq('conversation_id', friendChat).eq('content', `Late hello ${n}`).single()).data!;
    expect(held.quiet_for).toBe(maya);
    expect(Date.parse(held.deliver_after as string)).toBeGreaterThan(Date.now());
    expect(await threadTexts(friendCtx.request, friendChat)).toContain(`Late hello ${n}`);
    expect(await threadTexts(child, friendChat)).not.toContain(`Late hello ${n}`);
    expect(await unread(child)).toBe(unreadBefore);
    expect(await bells(maya, 'new_message')).toBe(bellsBefore);
    // Maya can still write, and her message is never held.
    res = await child.post(`/api/messages/${friendChat}/messages`, { data: { type: 'text', content: `Night reply ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('messages').select('quiet_for').eq('conversation_id', friendChat).eq('content', `Night reply ${n}`).single()).data?.quiet_for).toBeNull();
    // Her guardian always gets through.
    res = await api.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const parentChat = (await res.json()).conversationId as string;
    res = await api.post(`/api/messages/${parentChat}/messages`, { data: { type: 'text', content: `Goodnight ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('messages').select('quiet_for').eq('conversation_id', parentChat).eq('content', `Goodnight ${n}`).single()).data?.quiet_for).toBeNull();
    expect(await threadTexts(child, parentChat)).toContain(`Goodnight ${n}`);
    expect(await unread(child)).toBe(unreadBefore + 1);
    // Quiet hours off: what waited is there.
    res = await api.patch(safety, { data: { quiet: null } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await threadTexts(child, friendChat)).toContain(`Late hello ${n}`);
    // The guardian's message counted at once; the one that waited counts now.
    expect(await unread(child)).toBe(unreadBefore + 2);

    // ── Club verified adults: the coach is staff at a club Maya is on the roster of.
    const club = await createQaOrg(admin, 'club', { name: `QA Safety Club ${n}`, sport_key: 'ice_hockey', owner_profile_id: stranger.id });
    orgIds.push(club.id);
    const { error: seedError } = await admin.from('memberships').insert([
      { org_id: club.id, profile_id: maya, kind: 'roster', role: 'member', status: 'active' },
      { org_id: club.id, profile_id: coach.id, kind: 'staff', role: 'staff', status: 'active' },
    ]);
    expect(seedError).toBeNull();
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { chats_adults: 'together' } } });
    expect(res.ok(), await res.text()).toBe(true);
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    // The guardian is told about the new coach, on the family home.
    const page = await ctx.newPage();
    await page.goto('/app/guardian');
    const coachCard = page.locator('[data-family-need="club_coach"]');
    await expect(coachCard).toContainText('Sam Daniels joined');
    await noOverflow(page, 'coach card');
    await shot(page, '13-club-coach');
    await coachCard.getByRole('button', { name: 'Pre-approve' }).click();
    await expect(coachCard).toHaveCount(0);
    expect((await (await api.get(safety)).json()).clubVerified).toBe('pre_approved');
    expect((await queue(ctx)).map(i => i.kind)).not.toContain('club_coach');
    // The coach's chat opens at once, with both guardians in it. A stranger's still waits.
    res = await coachCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const coachOpen = await res.json();
    expect(coachOpen.waiting).toBe(false);
    const coachChat = coachOpen.conversationId as string;
    const seats = (await admin.from('conversation_participants').select('profile_id, seat_for, held_at').eq('conversation_id', coachChat)).data ?? [];
    expect(seats.filter(r => r.seat_for === maya).map(r => r.profile_id).sort()).toEqual([parent.id, other.id].sort());
    expect(seats.find(r => r.profile_id === maya)?.held_at).toBeNull();
    res = await coachCtx.request.post(`/api/messages/${coachChat}/messages`, { data: { type: 'text', content: `Practice at five ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await threadTexts(child, coachChat)).toContain(`Practice at five ${n}`);
    res = await strangerCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()).waiting).toBe(true);
    // In the thread the coach reads as "Coach".
    await page.goto(`/messages/${coachChat}`);
    await expect(page.locator('[data-bubble-role]').first()).toContainText('Coach');
    await shot(page, '13-coach-chat');

    // ── Lock now: hold the dial.
    const before = await profileNow();
    await admin.from('follows').insert({ follower_id: friend.id, following_id: maya, status: 'accepted' });
    const canView = async () => (await (await friendCtx.request.get(`/api/privacy/check?profileId=${maya}`)).json()).canView as boolean;
    expect(await canView()).toBe(true);
    await page.goto(`/app/guardian/athlete/${maya}?tab=controls`);
    const lock = page.locator('[data-family-lock]');
    await expect(lock).toHaveAttribute('data-family-lock', 'open');
    await expect(page.locator('[data-family-safety="ready"]')).toBeVisible();
    await noOverflow(page, 'controls with safety');
    await shot(page, '14-lock-open');
    const dial = page.locator('[data-family-lock-dial]');
    // A short press does nothing.
    await dial.dispatchEvent('pointerdown');
    await page.waitForTimeout(400);
    await dial.dispatchEvent('pointerup');
    await page.waitForTimeout(300);
    await expect(lock).toHaveAttribute('data-family-lock', 'open');
    // Something waiting to loosen Controls, and a fan request, from before the lock.
    const { data: waitingChange } = await admin.from('control_agreements').insert({ profile_id: maya, requested_by: parent.id, change: { rows: { comments: 'their_own' } } }).select('id').single();
    const { data: fanRequest } = await admin.from('follows').insert({ follower_id: stranger.id, following_id: maya, status: 'pending' }).select('id').single();
    const { data: anyPost } = await admin.from('posts').insert({ profile_id: parent.id, caption: `Open post ${n}`, status: 'published', visibility: 'public' }).select('id').single();
    // A REAL press: down, held past the lock, then up. The release's click
    // lands on a button that now says "tap to unlock" and must not unlock.
    await dial.scrollIntoViewIfNeeded();
    const box = (await dial.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(lock).toHaveAttribute('data-family-lock', 'locked', { timeout: 10_000 });
    await page.waitForTimeout(400);
    await page.mouse.up();
    await page.waitForTimeout(800);
    await expect(lock).toHaveAttribute('data-family-lock', 'locked');
    expect((await admin.from('athlete_locks').select('profile_id').eq('profile_id', maya)).data).toHaveLength(1);
    // Maya is told, plainly: the lock, and the quiet hours set earlier. Never a reason.
    const told = async () => ((await admin.from('notifications').select('title, message').eq('user_id', maya).eq('type', 'family_notice').order('created_at')).data ?? []).map(r => r.title as string);
    expect(await told()).toEqual(expect.arrayContaining(['Jordan locked your account', 'Jordan changed your Controls']));
    expect((await told()).some(t => t.startsWith('Quiet hours are '))).toBe(true);
    expect((await (await child.get('/api/profile/managed-state')).json()).locked).toEqual({ byFirstName: 'Jordan' });
    await noOverflow(page, 'locked');
    await shot(page, '14-locked');
    expect(await profileNow()).toEqual({ visibility: 'private', messaging_permission: 'nobody' });
    expect(await bells(other.id, 'safety_alert')).toBe(1);
    // Hidden from a fan; the guardian still sees it. Posts wait. Nothing starts. No messages. Controls wait.
    expect(await canView()).toBe(false);
    expect((await (await api.get(`/api/privacy/check?profileId=${maya}`)).json()).canView).toBe(true);
    res = await child.post('/api/posts', { data: { caption: `Locked post ${n}`, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('posts').select('status').eq('profile_id', maya).eq('caption', `Locked post ${n}`).single()).data?.status).toBe('pending_approval');
    res = await child.post('/api/group-posts', { data: {} });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('account_locked');
    res = await child.post(`/api/messages/${coachChat}/messages`, { data: { type: 'text', content: 'hi' } });
    expect(res.status()).toBe(403);
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { comments: 'together' } } });
    expect(res.status()).toBe(409);
    expect((await (await child.get('/api/profile/controls')).json()).locked).toBe(true);
    // A lock cannot be undone sideways: the settings screen, the waiting request, an Ask.
    for (const data of [{ messaging_permission: 'everyone' }, { visibility: 'public' }, { comment_moderation: 'instant' }]) {
      res = await api.patch(`/api/guardian/athletes/${maya}`, { data });
      expect(res.status(), JSON.stringify(data)).toBe(409);
      expect((await res.json()).code).toBe('account_locked');
    }
    expect(await profileNow()).toEqual({ visibility: 'private', messaging_permission: 'nobody' });
    expect((await admin.from('control_agreements').select('status').eq('id', waitingChange!.id).single()).data?.status).toBe('withdrawn');
    const { data: lockedAsk } = await admin.from('control_asks').insert({ profile_id: maya, control_row: 'comments', requested_level: 'their_own' }).select('id').single();
    res = await api.post(`/api/guardian/control-asks/${lockedAsk!.id}`, { data: { decision: 'allow' } });
    expect(res.status()).toBe(409);
    expect((await res.json()).code).toBe('account_locked');
    expect((await admin.from('control_asks').select('status').eq('id', lockedAsk!.id).single()).data?.status).toBe('pending');
    await admin.from('control_asks').delete().eq('id', lockedAsk!.id);
    // A lock stops everything public (Tom, Dec 8): comments, a new follow, a new fan, an invite.
    res = await child.post('/api/comments', { data: { postId: anyPost!.id, content: 'hello' } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('account_locked');
    res = await child.post('/api/follow', { data: { followingId: stranger.id } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('account_locked');
    res = await api.post('/api/followers', { data: { action: 'accept', followId: fanRequest!.id, profileId: maya } });
    expect(res.status()).toBe(409);
    expect((await admin.from('follows').select('status').eq('id', fanRequest!.id).single()).data?.status).toBe('pending');
    res = await child.post('/api/calendar/events', { data: { title: `Locked invite ${n}`, starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: new Date(Date.now() + 90_000_000).toISOString(), timezone: 'America/Toronto', guests: { profile_ids: [friend.id], emails: [] } } });
    expect(res.status()).toBe(403);
    // Unfollowing and declining still work.
    res = await api.post('/api/followers', { data: { action: 'reject', followId: fanRequest!.id, profileId: maya } });
    expect(res.ok(), await res.text()).toBe(true);

    // ── Unlock follows "both must agree": it waits for the other guardian.
    res = await api.patch(`/api/guardian/athletes/${maya}/managers`, { data: { loosenNeedsBoth: true } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(safety, { data: { action: 'unlock' } });
    expect(res.ok(), await res.text()).toBe(true);
    const asked = await res.json();
    expect(asked.waiting).toBe(true);
    expect(asked.locked).not.toBeNull();
    const ask = (await queue(otherCtx)).find(i => i.kind === 'control_agreement');
    expect(ask?.change?.unlock).toBe(true);
    expect((await queue(ctx)).some(i => i.kind === 'control_agreement')).toBe(false);
    res = await api.post(`/api/guardian/control-agreements/${ask!.id}`, { data: { decision: 'agree' } });
    expect(res.status()).toBe(403);
    res = await otherCtx.request.post(`/api/guardian/control-agreements/${ask!.id}`, { data: { decision: 'agree' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await (await api.get(safety)).json()).locked).toBeNull();
    expect(await profileNow()).toEqual(before);
    expect(await canView()).toBe(true);

    // ── Without the switch: the other guardian locks, a tap unlocks.
    // Turning the switch off is itself a request: the other guardian agrees.
    res = await api.patch(`/api/guardian/athletes/${maya}/managers`, { data: { loosenNeedsBoth: false } });
    expect(res.ok(), await res.text()).toBe(true);
    const offAsk = await res.json();
    expect(offAsk.waiting).toBe(true);
    res = await otherCtx.request.post(`/api/guardian/control-agreements/${offAsk.agreementId}`, { data: { decision: 'agree' } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await otherCtx.request.post(safety, { data: { action: 'lock' } });
    expect(res.ok(), await res.text()).toBe(true);
    await page.reload();
    await expect(lock).toHaveAttribute('data-family-lock', 'locked');
    await expect(lock).toContainText('Alex locked Maya');
    await dial.click();
    await expect(lock).toHaveAttribute('data-family-lock', 'open');
    expect(await profileNow()).toEqual(before);
    // The keyboard: hold Enter. It repeats while held, and neither a repeat nor the release unlocks.
    await dial.focus();
    await page.keyboard.down('Enter');
    await expect(lock).toHaveAttribute('data-family-lock', 'locked', { timeout: 10_000 });
    await page.keyboard.down('Enter');
    await page.waitForTimeout(300);
    await page.keyboard.up('Enter');
    await page.waitForTimeout(800);
    await expect(lock).toHaveAttribute('data-family-lock', 'locked');
    // A new press is a new decision.
    await dial.click();
    await expect(lock).toHaveAttribute('data-family-lock', 'open');
    expect(await profileNow()).toEqual(before);
    // A load that fails says so, with a way back.
    await page.route('**/api/guardian/athletes/*/safety', route => route.fulfill({ status: 500, body: '{}' }));
    await page.reload();
    await expect(page.locator('[data-family-safety-error="lock"]')).toBeVisible();
    await page.unroute('**/api/guardian/athletes/*/safety');
    await page.locator('[data-family-safety-error="lock"]').getByRole('button', { name: 'Retry' }).click();
    await expect(lock).toHaveAttribute('data-family-lock', 'open');
    // Recent has the record.
    const recent = ((await (await api.get(`/api/guardian/athletes/${maya}/managers`)).json()).recent as Array<{ line: string }>).map(r => r.line);
    expect(recent).toEqual(expect.arrayContaining(['Jordan locked Maya\'s account', 'Alex locked Maya\'s account', 'Jordan unlocked Maya\'s account', 'Jordan asked to unlock the account']));

    // ── Once Maya runs her own account these are nobody's to read or set here.
    await admin.from('profiles').update({ supervision_state: 'self' }).eq('id', maya);
    expect((await api.get(safety)).status()).toBe(404);
    expect((await api.patch(safety, { data: { quiet: null } })).status()).toBe(409);
    expect((await api.post(safety, { data: { action: 'lock' } })).status()).toBe(409);
    expect((await api.get(`/api/guardian/athletes/${maya}/managers`)).status()).toBe(404);
    await admin.from('profiles').update({ supervision_state: 'supervised' }).eq('id', maya);

    await page.close();
    for (const c of [ctx, otherCtx, coachCtx, friendCtx, strangerCtx, childCtx]) await c.close();
  } finally {
    await deleteQaOrgs(admin, orgIds).catch(() => {});
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

test('Family console v2, schedule and live: who can watch a live round, the course, who is taking them, emergency info for the coach @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const orgIds: string[] = [];
  const roundIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const other = await createQaUser({ displayName: 'Alex Lee', firstName: 'Alex', lastName: 'Lee' });
    const coach = await createQaUser({ displayName: 'Sam Daniels', firstName: 'Sam', lastName: 'Daniels' });
    const fan = await createQaUser({ displayName: 'Fay Fan', firstName: 'Fay', lastName: 'Fan' });
    const stranger = await createQaUser({ displayName: 'Nat New', firstName: 'Nat', lastName: 'New' });
    userIds.push(parent.id, other.id, coach.id, fan.id, stranger.id);
    await admin.from('profiles').update({ user_type: 'parent' }).in('id', [parent.id, other.id]);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const open = async (user: typeof parent) => browser.newContext({ storageState: (await mintStorageState(user)) as never, viewport, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const api = ctx.request;
    let res = await api.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    const child = childCtx.request;
    res = await child.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: other.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    const otherCtx = await open(other);
    const coachCtx = await open(coach);
    const fanCtx = await open(fan);
    const strangerCtx = await open(stranger);
    await admin.from('follows').insert({ follower_id: fan.id, following_id: maya, status: 'accepted' });
    const safety = `/api/guardian/athletes/${maya}/safety`;
    const rides = `/api/guardian/athletes/${maya}/rides`;
    type Item = { kind: string; id: string; canWatch?: boolean; askedYou?: boolean; askTarget?: { firstName: string } | null; event?: { id: string } };
    const queue = async (c: typeof ctx) => (await (await c.request.get('/api/guardian/queue')).json()).items as Item[];
    const round = async (id: string) =>
      (await admin.from('group_posts').select('visibility, status, family_live_watch, family_live_location, family_live_restore').eq('id', id).single()).data!;
    const card = async (c: typeof child, id: string) => {
      const r = await c.get(`/api/group-posts/${id}/scorecard`);
      return { status: r.status(), sc: r.ok() ? (await r.json()).scorecard as { group_post: { title: string }; golf_data: { course_name: string | null } } : null };
    };
    const startRound = async () => {
      const r = await child.post('/api/group-posts', {
        data: { type: 'golf_round', title: `Golf at Pine Hills ${n}`, date: new Date().toISOString().split('T')[0], participant_ids: [], golf_data: { course_name: `Pine Hills ${n}`, round_type: 'outdoor', holes_played: 9 } },
      });
      expect(r.ok(), await r.text()).toBe(true);
      const id = ((await r.json()) as { group_post: { id: string } }).group_post.id;
      roundIds.push(id);
      return id;
    };

    // ── Nothing saved: a live round is created exactly as before.
    const plain = await startRound();
    expect(await round(plain)).toMatchObject({ visibility: 'public', family_live_watch: null, family_live_location: null, family_live_restore: null });
    expect((await card(strangerCtx.request, plain)).sc?.golf_data.course_name).toBe(`Pine Hills ${n}`);
    res = await child.patch(`/api/group-posts/${plain}`, { data: { status: 'completed' } });
    expect(res.ok(), await res.text()).toBe(true);

    // ── The guardian sets who can watch and the course, on the Controls tab.
    res = await strangerCtx.request.patch(safety, { data: { liveWatch: 'nobody' } });
    expect(res.status()).toBe(403);
    const page = await ctx.newPage();
    await page.goto(`/app/guardian/athlete/${maya}?tab=controls`);
    await page.locator('[data-family-live-watch-choice="managers"]').click();
    await expect(page.locator('[data-family-live-watch]')).toHaveAttribute('data-family-live-watch', 'managers');
    await page.locator('[data-family-live-location-choice="after"]').click();
    await expect(page.locator('[data-family-live-location]')).toHaveAttribute('data-family-live-location', 'after');
    await noOverflow(page, 'live and time');
    await shot(page, '8-live-and-time');

    // ── Maya starts a round: only the players and her managers can open it.
    const live = await startRound();
    expect(await round(live)).toMatchObject({ visibility: 'participants_only', family_live_watch: 'managers', family_live_location: 'after', family_live_restore: 'public' });
    expect((await card(child, live)).sc?.golf_data.course_name).toBe(`Pine Hills ${n}`);
    expect((await card(fanCtx.request, live)).status).toBe(404);
    expect((await card(strangerCtx.request, live)).status).toBe(404);
    const mine = await card(api, live);
    expect(mine.status).toBe(200);
    expect(mine.sc?.golf_data.course_name).toBe(`Pine Hills ${n}`); // a manager sees the course
    // She cannot open it up herself.
    res = await child.patch(`/api/group-posts/${live}`, { data: { visibility: 'public' } });
    expect((await round(live)).visibility).toBe('participants_only');
    // The guardian's card.
    const liveItem = (await queue(ctx)).find(i => i.kind === 'athlete_live');
    expect(liveItem).toMatchObject({ id: live, canWatch: true });
    await page.goto('/app/guardian');
    const liveCard = page.locator('[data-family-need="athlete_live"]');
    await expect(liveCard).toContainText('Maya is live');
    await expect(liveCard).toHaveAttribute('href', `/live/${live}`);
    await shot(page, '13-is-live');
    // Fans only: the fan gets in, without the course while it is live. A stranger still does not.
    await admin.from('group_posts').update({ family_live_watch: 'fans' }).eq('id', live);
    const fanView = await card(fanCtx.request, live);
    expect(fanView.status).toBe(200);
    expect(fanView.sc?.golf_data.course_name).toBeNull();
    expect(fanView.sc?.group_post.title).toBe('Game');
    expect((await card(strangerCtx.request, live)).status).toBe(404);
    // The round ends: it is public again, and the course shows.
    res = await child.patch(`/api/group-posts/${live}`, { data: { status: 'completed' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await round(live)).toMatchObject({ visibility: 'public', family_live_watch: null, family_live_restore: null });
    expect((await card(strangerCtx.request, live)).sc?.golf_data.course_name).toBe(`Pine Hills ${n}`);
    expect((await queue(ctx)).some(i => i.kind === 'athlete_live')).toBe(false);
    // Everyone may watch, but the course is kept back: the row itself is
    // closed (so no other reader can show the course) and the round's own
    // gate lets everyone in without it.
    await api.patch(safety, { data: { liveWatch: 'everyone' } });
    const open2 = await startRound();
    expect(await round(open2)).toMatchObject({ visibility: 'participants_only', family_live_watch: null, family_live_location: 'after', family_live_restore: 'public' });
    const seen = await card(strangerCtx.request, open2);
    expect(seen.status).toBe(200);
    expect(seen.sc?.golf_data.course_name).toBeNull();
    res = await strangerCtx.request.get(`/api/golf/scorecards?group_post_id=${open2}`);
    expect(res.status()).toBe(404); // the door that reads the row directly finds nothing
    expect((await card(api, open2)).sc?.golf_data.course_name).toBe(`Pine Hills ${n}`);
    res = await child.patch(`/api/group-posts/${open2}`, { data: { status: 'completed' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await round(open2)).visibility).toBe('public');
    // The database stamps a round whoever inserts it (not only the app's route).
    const { data: raw, error: rawError } = await admin.from('group_posts')
      .insert({ creator_id: maya, type: 'golf_round', title: `Raw ${n}`, date: new Date().toISOString().split('T')[0], visibility: 'public', status: 'pending' })
      .select('id, visibility, family_live_location, family_live_restore').single();
    expect(rawError, rawError?.message).toBeNull();
    roundIds.push(raw!.id as string);
    expect(raw).toMatchObject({ visibility: 'participants_only', family_live_location: 'after', family_live_restore: 'public' });
    await admin.from('group_posts').update({ status: 'cancelled' }).eq('id', raw!.id);

    // Nobody: not even a manager; the card says so.
    await api.patch(safety, { data: { liveWatch: 'nobody' } });
    const closed = await startRound();
    expect((await card(api, closed)).status).toBe(404);
    expect((await queue(ctx)).find(i => i.kind === 'athlete_live')).toMatchObject({ id: closed, canWatch: false });
    res = await child.patch(`/api/group-posts/${closed}`, { data: { status: 'completed' } });
    expect(res.ok(), await res.text()).toBe(true);

    // ── Who's taking them: a club practice in three hours.
    const club = await createQaOrg(admin, 'club', { name: `QA Ride Club ${n}`, sport_key: 'ice_hockey', owner_profile_id: stranger.id });
    orgIds.push(club.id);
    const seasonId = await rosterSeasonId(admin, club.id);
    const { error: seedError } = await admin.from('memberships').insert([
      { org_id: club.id, profile_id: maya, kind: 'roster', role: 'member', status: 'active' },
      { org_id: club.id, profile_id: coach.id, kind: 'follow', role: 'manager', status: 'active' },
    ]);
    expect(seedError, seedError?.message).toBeNull();
    const soon = new Date(Date.now() + 30 * 60_000);
    const { data: practice, error: evError } = await admin.from('events')
      .insert({ organizer_id: coach.id, title: `Practice ${n}`, starts_at: soon.toISOString(), ends_at: new Date(soon.getTime() + 3_600_000).toISOString(), timezone: 'America/Toronto', org_id: club.id, category: 'practice' })
      .select('id').single();
    expect(evError, evError?.message).toBeNull();
    const later = new Date(Date.now() + 6 * 3_600_000);
    const { data: game } = await admin.from('events')
      .insert({ organizer_id: coach.id, title: `Game ${n}`, starts_at: later.toISOString(), ends_at: new Date(later.getTime() + 3_600_000).toISOString(), timezone: 'America/Toronto', org_id: club.id, category: 'game' })
      .select('id').single();
    const eventId = practice!.id as string;
    const need = (items: Item[]) => items.find(i => i.kind === 'ride_needed' && i.event?.id === eventId);
    expect(need(await queue(ctx))).toMatchObject({ askedYou: false, askTarget: { firstName: 'Alex' } });
    res = await strangerCtx.request.post(rides, { data: { eventId, action: 'take' } });
    expect(res.status()).toBe(403);
    res = await api.post(rides, { data: { eventId: '00000000-0000-4000-8000-000000000000', action: 'take' } });
    expect(res.status()).toBe(404);
    // Ask Alex, from the card.
    await page.goto('/app/guardian');
    const rideCard = page.locator('[data-family-need="ride_needed"]').filter({ hasText: `Practice ${n}` });
    await expect(rideCard).toContainText('Who’s taking Maya');
    await noOverflow(page, 'ride card');
    await shot(page, '13-whos-taking');
    await rideCard.getByRole('button', { name: 'Ask Alex' }).click();
    await expect(rideCard).toHaveCount(0);
    expect((await admin.from('event_takers').select('taker_id, asked_id').eq('event_id', eventId).eq('profile_id', maya).single()).data).toEqual({ taker_id: null, asked_id: other.id });
    expect((await admin.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', other.id).eq('type', 'carpool_update')).count).toBe(1);
    expect(need(await queue(otherCtx))).toMatchObject({ askedYou: true });
    // Alex says "I will".
    res = await otherCtx.request.post(rides, { data: { eventId, action: 'take' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(need(await queue(otherCtx))).toBeUndefined();
    expect(need(await queue(ctx))).toBeUndefined();
    // The Schedule tab shows it, and Jordan can take over and step back.
    await page.goto(`/app/guardian/athlete/${maya}?tab=schedule`);
    const line = page.locator(`[data-ride-event="${eventId}"]`);
    await expect(line.locator('[data-family-ride-line]')).toHaveText('Alex is taking Maya');
    // Maya sees who is taking her (only the taker's first name), and was told.
    expect((await (await child.get(`/api/profile/rides?eventIds=${eventId}`)).json()).rides).toEqual({ [eventId]: 'Alex' });
    expect((await (await ctx.request.get(`/api/profile/rides?eventIds=${eventId}`)).json()).rides).toEqual({});
    const { data: rideNotices } = await admin.from('notifications').select('title').eq('user_id', maya).eq('type', 'family_notice');
    expect((rideNotices ?? []).some(r => (r.title as string).startsWith('Alex is taking you'))).toBe(true);
    await line.getByRole('button', { name: 'I will' }).click();
    await expect(line.locator('[data-family-ride-line]')).toHaveText('You are taking Maya');
    await noOverflow(page, 'schedule with rides');
    await shot(page, '2-schedule-rides');
    await line.getByRole('button', { name: 'Not me' }).click();
    await expect(line.locator('[data-family-ride-line]')).toHaveText('Who’s taking Maya?');

    // ── Emergency info for the coach: off until a guardian says "During events".
    const { error: regError } = await admin.from('registrations').insert({
      profile_id: maya, season_id: seasonId, org_id: club.id, submitted_by: parent.id,
      answers: { emergencyContact: { name: 'Jordan Lee', phone: '555-0100' }, medicalNotes: `Asthma, carries an inhaler ${n}` },
    });
    expect(regError, regError?.message).toBeNull();
    const emergency = `/api/calendar/events/${eventId}/emergency`;
    // An event made a moment ago does not open the window (thirty minutes).
    res = await coachCtx.request.get(emergency);
    expect(await res.json()).toEqual({ open: false, athletes: [] });
    await admin.from('events').update({ created_at: new Date(Date.now() - 45 * 60_000).toISOString() }).eq('id', eventId);
    res = await coachCtx.request.get(emergency);
    expect(res.ok(), await res.text()).toBe(true);
    expect(await res.json()).toEqual({ open: true, athletes: [] });
    res = await coachCtx.request.post(emergency, { data: { profileId: maya } });
    expect(res.status()).toBe(404);
    await page.locator('[data-family-emergency-choice="during_events"]').click();
    await expect(page.locator('[data-family-emergency]')).toHaveAttribute('data-family-emergency', 'during_events');
    await shot(page, '2-schedule-emergency');
    // Theo is registered at the same club with During events, but is not on its roster or the event.
    const theo = await createQaChild(parent.id, { firstName: 'Theo', lastName: 'Lee', handle: `qatheo${n}`, ageYears: 12 });
    await admin.from('athlete_family_settings').upsert({ profile_id: theo, emergency_info: 'during_events' }, { onConflict: 'profile_id' });
    await admin.from('registrations').insert({ profile_id: theo, season_id: seasonId, org_id: club.id, submitted_by: parent.id, answers: { emergencyContact: { name: 'Jordan Lee', phone: '555-0100' } } });
    // Now the coach of THIS event, inside its window, and nobody else.
    res = await coachCtx.request.get(emergency);
    expect((await res.json()).athletes).toEqual([{ profileId: maya, name: 'Maya Lee' }]);
    expect((await strangerCtx.request.get(emergency)).status()).toBe(404); // no staff seat at the club
    expect((await fanCtx.request.get(emergency)).status()).toBe(404);
    expect((await api.get(emergency)).status()).toBe(404); // a guardian is not the coach
    res = await coachCtx.request.get(`/api/calendar/events/${game!.id}/emergency`);
    expect(await res.json()).toEqual({ open: false, athletes: [] }); // six hours away: closed
    res = await fanCtx.request.post(emergency, { data: { profileId: maya } });
    expect(res.status()).toBe(404);
    res = await coachCtx.request.post(emergency, { data: { profileId: theo } });
    expect(res.status()).toBe(404); // registered at the club, but not on this event
    res = await coachCtx.request.post(emergency, { data: { profileId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await res.json()).toEqual({ profileId: maya, name: 'Maya Lee', contactName: 'Jordan Lee', contactPhone: '555-0100', medicalNotes: `Asthma, carries an inhaler ${n}` });
    // The family sees who looked.
    const recent = ((await (await api.get(`/api/guardian/athletes/${maya}/managers`)).json()).recent as Array<{ line: string }>).map(r => r.line);
    expect(recent).toContain(`Sam Daniels viewed Maya's emergency info at Practice ${n}`);
    // Back to Never: nothing for the coach.
    await api.patch(safety, { data: { emergencyInfo: 'never' } });
    expect((await (await coachCtx.request.get(emergency)).json()).athletes).toEqual([]);

    await page.close();
    for (const c of [ctx, otherCtx, coachCtx, fanCtx, strangerCtx, childCtx]) await c.close();
  } finally {
    if (roundIds.length) await admin.from('group_posts').delete().in('id', roundIds);
    await deleteQaOrgs(admin, orgIds).catch(() => {});
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

test('Family console v2, extras: weekly recap, review hints, the recruiting share card, the record export @mobile', async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };

  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const helper = await createQaUser({ displayName: 'Gran Lee', firstName: 'Gran', lastName: 'Lee' });
    const stranger = await createQaUser({ displayName: 'Nat New', firstName: 'Nat', lastName: 'New' });
    userIds.push(parent.id, helper.id, stranger.id);
    await admin.from('profiles').update({ user_type: 'parent' }).eq('id', parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    await admin.from('profiles').update({ sport: 'golf', school: `Pine Hills High ${n}`, graduation_year: 2030, height_cm: 165 }).eq('id', maya);
    const open = async (user: typeof parent) => browser.newContext({ storageState: (await mintStorageState(user)) as never, viewport, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const api = ctx.request;
    let res = await api.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const strangerCtx = await open(stranger);
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

    // ── Weekly recap. An empty week: no card.
    const recapUrl = `/api/guardian/athletes/${maya}/recap`;
    expect((await (await api.get(recapUrl)).json()).recap).toBeNull();
    expect((await strangerCtx.request.get(recapUrl)).status()).toBe(403);
    // Two earlier rounds, one better round this week, and a post she published.
    const { error: roundError } = await admin.from('golf_rounds').insert([
      { profile_id: maya, date: day(40), course: `QA Links ${n}`, holes: 18, par: 72, round_type: 'outdoor', gross_score: 92, is_complete: true },
      { profile_id: maya, date: day(20), course: `QA Links ${n}`, holes: 18, par: 72, round_type: 'outdoor', gross_score: 90, is_complete: true },
      { profile_id: maya, date: day(1), course: `QA Links ${n}`, holes: 18, par: 72, round_type: 'outdoor', gross_score: 87, is_complete: true },
    ]);
    expect(roundError, roundError?.message).toBeNull();
    const { error: postError } = await admin.from('posts').insert({ profile_id: maya, caption: `Best round yet ${n}`, visibility: 'private', status: 'published', tags: [], hashtags: [], likes_count: 0, comments_count: 0 });
    expect(postError, postError?.message).toBeNull();
    expect((await (await api.get(recapUrl)).json()).recap).toMatchObject({ athleteId: maya, activities: 1, bests: 1, posts: 1, photoUrl: null });
    const page = await ctx.newPage();
    await page.goto('/app/guardian');
    const recap = page.locator(`[data-family-recap="${maya}"]`);
    await expect(recap).toContainText('Maya’s last 7 days');
    await expect(recap.locator('[data-family-recap-stat="New best"]')).toHaveText('1');
    await expect(recap.locator('[data-family-recap-stat="Activity"]')).toHaveText('1');
    await recap.scrollIntoViewIfNeeded();
    await noOverflow(page, 'home with recap');
    await shot(page, '01-weekly-recap');

    // ── Review hints: a held post with her full name, school and an address.
    const caption = `Maya Lee won at Pine Hills High ${n}! Party at 42 Maple Street`;
    res = await childCtx.request.post('/api/posts', { data: { caption, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBe(true);
    await page.goto(`/app/guardian/review?athlete=${maya}`);
    const review = page.locator('[data-family-review]');
    await expect(review.locator('[data-family-review-card="post"]')).toContainText(caption);
    await expect(review.locator('[data-family-hint]')).toHaveCount(3);
    await expect(review.locator('[data-family-hint="full_name"]')).toContainText('Spotted: full name');
    await expect(review.locator('[data-family-hint="school"]')).toBeVisible();
    await expect(review.locator('[data-family-hint="address"]')).toBeVisible();
    await expect(review.locator('[data-family-hint-mark]')).toHaveCount(0);
    await review.locator('[data-family-hint="address"]').getByRole('button', { name: 'Show' }).click();
    await expect(review.locator('[data-family-hint-mark]')).toHaveText('42 Maple Street');
    await noOverflow(page, 'review with hints');
    await shot(page, '03-review-hints');
    // A hint never blocks: Approve works as before.
    await review.getByRole('button', { name: 'Approve' }).click();
    await expect.poll(async () => (await admin.from('posts').select('status').eq('profile_id', maya).eq('caption', caption).single()).data?.status).toBe('published');

    // ── The recruiting share card.
    const shareUrl = `/api/guardian/athletes/${maya}/share-card`;
    expect((await strangerCtx.request.post(shareUrl, { data: { days: 30 } })).status()).toBe(403);
    expect((await api.post(shareUrl, { data: { days: 14 } })).status()).toBe(400);
    await page.goto(`/app/guardian/athlete/${maya}?tab=controls`);
    const fold = page.locator('[data-family-fold="Recruiting"]');
    await fold.getByRole('button').first().click();
    const share = page.locator('[data-family-share-card]');
    await expect(share).toHaveAttribute('data-family-share-card', 'off');
    await share.getByRole('button', { name: '7 days' }).click();
    await share.locator('[data-family-share-make]').click();
    await expect(share).toHaveAttribute('data-family-share-card', 'on');
    const link = (await share.locator('[data-family-share-link]').innerText()).trim();
    expect(link).toMatch(/\/athlete\/card\/[A-Za-z0-9_-]{43}$/);
    await share.scrollIntoViewIfNeeded();
    await noOverflow(page, 'share card controls');
    await shot(page, '8-share-card');
    // Only the fingerprint is stored.
    const token = link.split('/').pop() as string;
    const { data: stored } = await admin.from('athlete_share_cards').select('token_hash, expires_at, revoked_at').eq('profile_id', maya);
    expect(stored).toHaveLength(1);
    expect(stored![0].token_hash).not.toContain(token);
    expect(Math.round((Date.parse(stored![0].expires_at as string) - Date.now()) / 86_400_000)).toBe(7);
    // A visitor with no account opens the card: the card, and nothing to reach her with.
    const card = await anon.request.get(`/api/share-card/${token}`);
    expect(card.status()).toBe(200);
    expect(card.headers()['cache-control']).toContain('no-store');
    const body = (await card.json()).card as Record<string, unknown>;
    expect(body).toMatchObject({ name: 'Maya Lee', sport: 'golf', school: `Pine Hills High ${n}`, classOf: 2030, heightCm: 165 });
    expect((body.tiles as Array<{ label: string; value: string }>).find(t => t.label === 'Best Score')?.value).toBe('87');
    expect(JSON.stringify(body)).not.toContain(maya);
    expect(JSON.stringify(body)).not.toContain(`qamaya${n}`);
    const visitor = await anon.newPage();
    await visitor.goto(new URL(link).pathname);
    await expect(visitor.locator('[data-share-card="ready"]')).toContainText('Maya Lee');
    await expect(visitor.locator('[data-share-card-tiles]')).toContainText('87');
    await noOverflow(visitor, 'the card');
    await shot(visitor, '15-share-card-page');
    expect((await anon.request.get(`/api/share-card/${'a'.repeat(43)}`)).status()).toBe(404);
    expect((await anon.request.get('/api/share-card/short')).status()).toBe(404);
    // Lock now closes the card; unlocking opens it again.
    res = await api.post(`/api/guardian/athletes/${maya}/safety`, { data: { action: 'lock' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await anon.request.get(`/api/share-card/${token}`)).status()).toBe(404);
    expect((await api.post(shareUrl, { data: { days: 30 } })).status()).toBe(409);
    res = await api.post(`/api/guardian/athletes/${maya}/safety`, { data: { action: 'unlock' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await anon.request.get(`/api/share-card/${token}`)).status()).toBe(200);
    // A new link ends the old one; turning it off ends that one too.
    res = await api.post(shareUrl, { data: { days: 90 } });
    const second = ((await res.json()) as { path: string }).path.split('/').pop() as string;
    expect((await anon.request.get(`/api/share-card/${token}`)).status()).toBe(404);
    expect((await anon.request.get(`/api/share-card/${second}`)).status()).toBe(200);
    // An expired link is closed.
    await admin.from('athlete_share_cards').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('profile_id', maya).is('revoked_at', null);
    expect((await anon.request.get(`/api/share-card/${second}`)).status()).toBe(404);
    expect((await (await api.get(shareUrl)).json()).share).toBeNull();
    res = await api.post(shareUrl, { data: { days: 30 } });
    const third = ((await res.json()) as { path: string }).path.split('/').pop() as string;
    await page.reload();
    await page.locator('[data-family-fold="Recruiting"]').getByRole('button').first().click();
    await expect(page.locator('[data-family-share-until]')).toBeVisible();
    await expect(page.locator('[data-family-share-link]')).toHaveCount(0); // never shown again
    await page.locator('[data-family-share-off]').click();
    await expect(page.locator('[data-family-share-card]')).toHaveAttribute('data-family-share-card', 'off');
    expect((await anon.request.get(`/api/share-card/${third}`)).status()).toBe(404);
    await visitor.reload();
    await expect(visitor.locator('[data-share-card="ended"]')).toContainText('This link has ended');

    // ── The record export: guardians only, a spreadsheet file.
    const recordUrl = `/api/guardian/athletes/${maya}/record`;
    expect((await strangerCtx.request.post(recordUrl)).status()).toBe(403);
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: helper.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    await page.goto(`/app/guardian/athlete/${maya}?tab=account`);
    const exportButton = page.locator('[data-family-export]');
    await exportButton.scrollIntoViewIfNeeded();
    await shot(page, '10-export-record');
    const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
    expect(download.suggestedFilename()).toMatch(/^family-record-maya-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = readFileSync((await download.path()) as string, 'utf8');
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('When (UTC),Area,Who,What');
    expect(csv).toContain(',Consent,Jordan Lee,"Jordan Lee gave consent (typed signature), policy ');
    expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z,/); // one time format, so the order is true
    expect(csv).toContain(',Approvals,Jordan Lee,Jordan Lee approved a post');
    expect(csv).toContain(',Safety,Jordan Lee,Jordan Lee locked Maya\'s account');
    expect(csv).toContain(',Recruiting,Jordan Lee,Jordan Lee made a share card link for 7 days');
    expect(csv).toContain(',Recruiting,Jordan Lee,Jordan Lee turned off the share card link');
    // Newest first.
    const times = lines.slice(1).map(l => l.split(',')[0]);
    expect([...times].sort().reverse()).toEqual(times);

    // ── The handover ends all of it (SPEC 2.8): a lock lifts with the settings put back, and nothing stays behind.
    const safetyUrl = `/api/guardian/athletes/${maya}/safety`;
    res = await api.patch(safetyUrl, { data: { quiet: { start: '21:00', end: '07:00', tz: 'America/Toronto' } } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(shareUrl, { data: { days: 30 } });
    const last = ((await res.json()) as { path: string }).path.split('/').pop() as string;
    const before = (await admin.from('profiles').select('visibility, messaging_permission').eq('id', maya).single()).data!;
    res = await api.post(safetyUrl, { data: { action: 'lock' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('profiles').select('visibility').eq('id', maya).single()).data?.visibility).toBe('private');
    const { endFamilyAtHandover } = await import('../src/lib/family/handover-server');
    await endFamilyAtHandover(admin, maya);
    await endFamilyAtHandover(admin, maya); // twice is the same as once
    expect((await admin.from('athlete_locks').select('profile_id').eq('profile_id', maya)).data).toEqual([]);
    expect((await admin.from('profiles').select('visibility, messaging_permission').eq('id', maya).single()).data).toEqual(before);
    expect((await admin.from('athlete_family_settings').select('profile_id').eq('profile_id', maya)).data).toEqual([]);
    expect((await admin.from('athlete_controls').select('profile_id').eq('profile_id', maya)).data).toEqual([]);
    expect((await admin.from('athlete_share_cards').select('id').eq('profile_id', maya).is('revoked_at', null)).data).toEqual([]);
    expect((await anon.request.get(`/api/share-card/${last}`)).status()).toBe(404);

    await visitor.close();
    await page.close();
    for (const c of [ctx, strangerCtx, childCtx, anon]) await c.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});

// Not @mobile: the desktop project runs this one (design image 05).
test('Family console v2, desktop: three columns, the side list, the athlete summary, the athlete page', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(180_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const userIds: string[] = [];
  const viewport = { width: 1280, height: 800 };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    userIds.push(parent.id);
    await admin.from('profiles').update({ user_type: 'parent' }).eq('id', parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const ctx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, viewport, baseURL: E2E_BASE_URL });
    const res = await ctx.request.post(`/api/guardian/athletes/${maya}/consent`, {
      multipart: { method: 'typed_signature', evidence: { name: 'signature.png', mimeType: 'image/png', buffer: readFileSync('e2e/fixtures/photo.png') } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const page = await ctx.newPage();
    await page.goto('/app/guardian');
    const home = page.locator('[data-family-home]');
    // The side list and the summary panel show; the phone's athlete row and plates do not.
    await expect(home.locator('aside[aria-label="Athletes"]')).toBeVisible();
    await expect(home.locator(`[data-family-panel="${maya}"]`)).toBeVisible();
    await expect(home.locator(`[data-family-plate="${maya}"]`)).toBeHidden();
    await expect(home.locator('div[aria-label="Athletes"]')).toBeHidden();
    await noOverflow(page, 'desktop home');
    await shot(page, '05-desktop-home');
    for (const tab of ['controls', 'people', 'schedule', 'account']) {
      await page.goto(`/app/guardian/athlete/${maya}?tab=${tab}`);
      await expect(page.locator('[data-family-athlete-hero]').getByRole('heading', { name: 'Maya Lee' })).toBeVisible();
      await noOverflow(page, `desktop athlete ${tab}`);
    }
    await page.goto(`/app/guardian/athlete/${maya}?tab=controls`);
    await expect(page.locator('[data-family-controls="ready"]')).toBeVisible();
    await shot(page, '05-desktop-athlete-controls');
    await ctx.close();
  } finally {
    for (const id of userIds) await deleteQaUser(id).catch(() => {});
  }
});
