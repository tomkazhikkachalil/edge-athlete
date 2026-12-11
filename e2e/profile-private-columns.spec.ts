import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions } from './helpers/workouts';
import { createClient } from '@supabase/supabase-js';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, readErrorBody, requireEnv } from './helpers/qa-user';
import { BROWSER_PROFILE_SELECT, PRIVATE_PROFILE_COLUMNS } from '../src/lib/profiles/columns';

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

// Migration 341: DIRECT Data API calls with the public key, no app route in between.
test('the database refuses a private profile column to the public key and to a signed-in session, the owner included; a locked birth date cannot be rewritten', async () => {
  test.setTimeout(120_000);
  const admin = adminClient();
  const { url, anonKey } = requireEnv();
  const owner = await createQaUser({ displayName: 'Private Pia', firstName: 'Private', lastName: 'Pia' });
  const visitor = await createQaUser({ displayName: 'Visitor Vic', firstName: 'Visitor', lastName: 'Vic' });
  const client = () => createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = async (u: { email: string; password: string }) => {
    const c = client();
    const { error } = await c.auth.signInWithPassword({ email: u.email, password: u.password });
    expect(error, error?.message).toBeNull();
    return c;
  };
  try {
    const seeded = await admin.from('profiles').update({ visibility: 'public', dob: '2001-03-09', birthday: '2001-03-09', phone: '613-555-0142', postal_code: 'K1A 0B1', gender: 'female', nickname: 'Pip' }).eq('id', owner.id);
    expect(seeded.error, seeded.error?.message).toBeNull();

    const callers = { 'signed out': client(), visitor: await signedIn(visitor), owner: await signedIn(owner) };
    for (const [who, c] of Object.entries(callers)) {
      // Every private column, one by one, and the whole row: refused (42501), never an empty answer.
      for (const column of [...PRIVATE_PROFILE_COLUMNS, '*']) {
        const read = await c.from('profiles').select(column).eq('id', owner.id);
        expect(read.error?.code, `${who} · ${column}`).toBe('42501');
        expect(read.data, `${who} · ${column}`).toBeNull();
      }
      // Not through a filter or an order either (a filter would answer "is the date X?").
      expect((await c.from('profiles').select('id').eq('dob', '2001-03-09')).error?.code, `${who} · filter`).toBe('42501');
      expect((await c.from('profiles').select('id').eq('email', owner.email)).error?.code, `${who} · filter`).toBe('42501');
      expect((await c.from('profiles').select('id').order('birthday').limit(1)).error?.code, `${who} · order`).toBe('42501');
      // The public row still reads, with every column the app names.
      const row = await c.from('profiles').select(BROWSER_PROFILE_SELECT).eq('id', owner.id).single();
      expect(row.error, `${who}: ${row.error?.message}`).toBeNull();
      const got = row.data as unknown as Record<string, unknown>;
      expect(got.id).toBe(owner.id);
      for (const column of PRIVATE_PROFILE_COLUMNS) expect(Object.keys(got), `${who} · ${column}`).not.toContain(column);
    }

    // The owner still writes their own row (a private column included) without reading it back.
    const wrote = await callers.owner.from('profiles').update({ bio: 'mine', phone: '613-555-0199' }).eq('id', owner.id);
    expect(wrote.error, wrote.error?.message).toBeNull();
    // …and a write that asks for the row back names its columns or is refused.
    expect((await callers.owner.from('profiles').update({ bio: 'mine again' }).eq('id', owner.id).select()).error?.code).toBe('42501');
    expect((await admin.from('profiles').select('bio, phone').eq('id', owner.id).single()).data).toEqual({ bio: 'mine', phone: '613-555-0199' });

    // A locked date on an account that is not supervised: the browser write keeps it.
    await admin.from('profiles').update({ dob_locked: true }).eq('id', owner.id);
    await callers.owner.from('profiles').update({ dob: '1990-01-01', birthday: '1990-01-01', bio: 'date try' }).eq('id', owner.id);
    expect((await admin.from('profiles').select('dob, birthday, bio').eq('id', owner.id).single()).data).toEqual({ dob: '2001-03-09', birthday: '2001-03-09', bio: 'date try' });
  } finally {
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
});
