import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// The child's side (Tom, Dec 8 2026: tell them, plainly). A managed athlete
// in a real browser: a lock and quiet hours are said on the feed, the
// profile and Messages. Not behind the redesign's switch: the rows are
// written straight to the tables, so this runs in every build.
test('a managed athlete is told when the account is locked or in quiet hours: feed, profile, Messages @mobile', async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qakid${n}`, ageYears: 13 });
    await admin.from('profiles').update({ onboarded_at: new Date().toISOString() }).eq('id', maya);
    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    let res = await parentCtx.request.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qakid${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const state = async () => (await childCtx.request.get('/api/profile/managed-state')).json();

    // Nothing to say: no banner anywhere, and an adult is simply "not managed".
    expect(await state()).toEqual({ managed: true, locked: null, quiet: null, live: null });
    expect(await (await parentCtx.request.get('/api/profile/managed-state')).json()).toEqual({ managed: false });
    const page = await childCtx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto('/feed');
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await expect(page.locator('[data-managed-banner]')).toHaveCount(0);

    // ── Locked: the same sentence on all three screens, naming who.
    await admin.from('athlete_locks').insert({ profile_id: maya, locked_by: parent.id, snapshot: { visibility: 'private', messaging_permission: 'nobody' } });
    expect((await state()).locked).toEqual({ byFirstName: 'Jordan' });
    for (const path of ['/feed', '/athlete', '/messages']) {
      await page.goto(path);
      const banner = page.locator('[data-managed-banner="locked"]');
      await expect(banner, path).toBeVisible();
      await expect(banner).toContainText('Locked by Jordan');
      await expect(banner).toContainText('You can still look around');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} overflows`).toBeLessThanOrEqual(1);
    }

    // ── Quiet hours (a window around now), once the lock is gone.
    await admin.from('athlete_locks').delete().eq('profile_id', maya);
    const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    await admin.from('athlete_family_settings').upsert(
      { profile_id: maya, quiet_start: hhmm(Date.now() - 3_600_000), quiet_end: hhmm(Date.now() + 3_600_000), quiet_tz: 'UTC' },
      { onConflict: 'profile_id' }
    );
    await page.goto('/messages');
    const quiet = page.locator('[data-managed-banner="quiet"]');
    await expect(quiet).toContainText('Quiet hours until');
    await expect(quiet).toContainText('A guardian');

    // ── Over: nothing is said.
    await admin.from('athlete_family_settings').delete().eq('profile_id', maya);
    await page.goto('/feed');
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await expect(page.locator('[data-managed-banner]')).toHaveCount(0);
    await page.close();
    await childCtx.close();
    await parentCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});

// Signing in and Settings, as the child. The form is the real one at `/`.
test('a managed athlete signs in with a username and PIN, skips the adult wizard, and Settings shows no made-up email or Delete door @mobile', async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qakid${n}`, ageYears: 13 });
    // Not stamped onboarded: the adult wizard must still never show.
    await admin.from('profiles').update({ onboarded_at: null }).eq('id', maya);
    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    const res = await parentCtx.request.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    await parentCtx.close();

    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    // The launch gate lets the login form through at /?signin=1 only; harmless when the gate is off.
    await page.goto('/?signin=1');
    const form = page.locator('form').filter({ has: page.locator('input[name="password"]') }).first();
    await expect(form.getByText('Password or PIN', { exact: true })).toBeVisible();
    await expect(form.locator('[data-login-username-help]')).toContainText('Your guardian set your password or PIN');

    // A wrong PIN: one neutral sentence, never "no such username".
    await form.locator('input[name="email"]').fill(`qakid${n}`);
    await form.locator('input[name="password"]').fill('000000');
    await form.locator('button[type="submit"]').click();
    await expect(page.getByText('That username and password or PIN did not match.')).toBeVisible();
    // An unknown username reads exactly the same.
    await form.locator('input[name="email"]').fill(`nobody${n}`);
    await form.locator('input[name="password"]').fill('482915');
    await form.locator('button[type="submit"]').click();
    await expect(page.getByText('That username and password or PIN did not match.')).toBeVisible();

    // The right PIN: the profile, never the wizard.
    await form.locator('input[name="email"]').fill(`qakid${n}`);
    await form.locator('input[name="password"]').fill('482915');
    await form.locator('button[type="submit"]').click();
    await page.waitForURL(/\/athlete(\?|$)/, { timeout: 30_000 });
    await page.goto('/onboarding');
    await page.waitForURL(/\/athlete(\?|$)/, { timeout: 30_000 });
    await page.goto('/feed');
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await expect(page.locator('text=Start a club >> visible=true')).toHaveCount(0);

    // Settings: no made-up address, no Delete door, and the route refuses.
    await page.goto('/settings');
    await expect(page.locator('[data-account-email]')).toContainText('You sign in with your username');
    await expect(page.locator('body')).not.toContainText('minors.invalid');
    await expect(page.locator('[data-account-managed-note]')).toBeVisible();
    await expect(page.getByText('Danger Zone')).toBeHidden();
    const del = await ctx.request.delete('/api/account/delete', { data: { confirmText: 'DELETE', password: '482915' } });
    expect(del.status()).toBe(403);
    await page.close();
    await ctx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
