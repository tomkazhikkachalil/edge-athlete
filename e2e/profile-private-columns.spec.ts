import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody } from './helpers/qa-user';

// The private part of a profile (Dec 11 2026): e-mail, phone, birth date, gender, postal code,
// nickname, recruiting notes. The shared profile a browser loads no longer carries them; the
// account's own screens ask GET /api/profile/private. Its own accounts.

async function privateFields(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const owner = await createQaUser({ displayName: 'Private Pia', firstName: 'Private', lastName: 'Pia' });
  const visitor = await createQaUser({ displayName: 'Visitor Vic', firstName: 'Visitor', lastName: 'Vic' });
  const ownerState = await mintStorageState(owner);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const apiV = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  // An empty state, named: a bare context would start from the project's signed-in one.
  const anon = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: { cookies: [], origins: [] }, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  try {
    const seeded = await admin.from('profiles').update({ visibility: 'public', dob: '2001-03-09', birthday: '2001-03-09', phone: '613-555-0142', postal_code: 'K1A 0B1', gender: 'female' }).eq('id', owner.id);
    expect(seeded.error, seeded.error?.message).toBeNull();

    // ── The route: the caller's own, and only theirs. ──
    const mine = await api.get('/api/profile/private');
    expect(mine.ok(), await readErrorBody(mine)).toBe(true);
    expect(mine.headers()['cache-control']).toBe('private, no-store');
    expect((await mine.json()).private).toMatchObject({ dob: '2001-03-09', birthday: '2001-03-09', phone: '613-555-0142', postal_code: 'K1A 0B1', gender: 'female', email: owner.email });
    // Signed out: refused. Another account: its OWN row, whatever it asks for.
    expect((await anon.get('/api/profile/private')).status()).toBe(401);
    const theirs = await apiV.get(`/api/profile/private?profileId=${owner.id}&id=${owner.id}`);
    expect(theirs.ok()).toBe(true);
    const theirsText = await theirs.text();
    expect(theirsText).toContain(visitor.email);
    expect(theirsText).not.toContain('613-555-0142');
    expect(theirsText).not.toContain('2001-03-09');

    // ── Account settings: the e-mail and the birth date still show, read from the route. ──
    const page = await ctx.newPage();
    const asked = page.waitForResponse(r => r.url().includes('/api/profile/private') && r.status() === 200, { timeout: 40_000 });
    await page.goto('/settings');
    await asked;
    await expect(page.locator('[data-account-email]')).toHaveText(owner.email, { timeout: 20_000 });
    await expect(page.getByText('March 9, 2001')).toBeVisible({ timeout: 20_000 });

    // ── Edit Profile opens FILLED with the private details, and a save of another field keeps them. ──
    await page.getByRole('button', { name: 'Edit Profile Details' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Profile', exact: true });
    await expect(dialog.locator('#phone')).toHaveValue('613-555-0142', { timeout: 20_000 });
    await expect(dialog.locator('#postal_code')).toHaveValue('K1A 0B1');
    await dialog.locator('#bio').fill('Private fields stay put.');
    const saved = page.waitForResponse(r => r.url().includes('/api/profile') && r.request().method() === 'PUT', { timeout: 30_000 });
    await dialog.getByRole('button', { name: /^Save/ }).first().click();
    expect((await saved).ok()).toBe(true);
    const after = await admin.from('profiles').select('bio, dob, birthday, phone, postal_code, gender').eq('id', owner.id).single();
    expect(after.data).toEqual({ bio: 'Private fields stay put.', dob: '2001-03-09', birthday: '2001-03-09', phone: '613-555-0142', postal_code: 'K1A 0B1', gender: 'female' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await ctx.close();
    await api.dispose();
    await apiV.dispose();
    await anon.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Private profile fields: the route answers for the caller alone; Account settings and Edit Profile still show and keep them';

test(NAME, async ({ browser }) => {
  test.setTimeout(180_000);
  await privateFields(browser, false);
});

test(`${NAME} @mobile`, async ({ browser }) => {
  test.setTimeout(180_000);
  await privateFields(browser, true);
});
