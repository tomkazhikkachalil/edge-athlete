import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// Rules of the family console that were written in the spec and held by the
// server, with no end-to-end test (docs/specs/family-console.md): consent
// before a guardian's approval publishes; a second lock keeps the first
// lock's snapshot; a locked athlete cannot add a video; the share card is
// kept out of search engines; the record export is written in Recent.

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

test('small rules: consent before publish, a second lock, no video while locked, the share card is noindex, the export is recorded', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const other = await createQaUser({ displayName: 'Robin Lee', firstName: 'Robin', lastName: 'Lee' });
    ids.push(parent.id, other.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qarule${n}`, ageYears: 13 });
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: other.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    const open = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const otherCtx = await open(other);
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    const api = ctx.request;
    const safety = `/api/guardian/athletes/${maya}/safety`;

    // ── Consent before publish: a guardian's Approve does not publish a
    // post while the consent review is not approved. Reject is never gated.
    const pending = async (caption: string) => (await admin.from('posts').insert({ profile_id: maya, caption, status: 'pending_approval', visibility: 'private' }).select('id').single()).data!.id as string;
    const statusOf = async (id: string) => (await admin.from('posts').select('status').eq('id', id).single()).data?.status;
    const { data: consentRows } = await admin.from('consent_records').select('action').eq('profile_id', maya);
    expect(consentRows ?? [], 'a new managed athlete has no consent on record').toHaveLength(0);
    const held = await pending(`waiting ${n}`);
    let gate = await api.patch('/api/posts', { data: { postId: held, action: 'approve' } });
    expect(gate.status(), await gate.text()).toBe(403);
    expect((await gate.json()).code).toBe('consent_required');
    expect(await statusOf(held)).toBe('pending_approval');
    gate = await api.patch('/api/posts', { data: { postId: held, action: 'reject' } });
    expect(gate.ok(), await gate.text()).toBe(true);
    expect(await statusOf(held)).toBe('rejected');

    // ── A second lock keeps the FIRST lock's snapshot: unlocking puts back
    // what the account had before the first lock, not the locked values.
    await admin.from('profiles').update({ messaging_permission: 'followers' }).eq('id', maya);
    const settings = async () => (await admin.from('profiles').select('visibility, messaging_permission').eq('id', maya).single()).data;
    const before = await settings();
    let res = await api.post(safety, { data: { action: 'lock' } });
    expect(res.ok(), await res.text()).toBe(true);
    const locked = await settings();
    expect(locked?.messaging_permission).toBe('nobody');
    res = await otherCtx.request.post(safety, { data: { action: 'lock' } });
    expect(res.status(), await res.text()).toBeLessThan(500);
    const { data: lockRows } = await admin.from('athlete_locks').select('locked_by, snapshot').eq('profile_id', maya);
    expect(lockRows ?? []).toHaveLength(1);
    expect(lockRows![0].locked_by).toBe(parent.id);
    expect(lockRows![0].snapshot).toMatchObject({ messaging_permission: before?.messaging_permission });

    // ── Locked: the athlete cannot add a video.
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qarule${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await childCtx.request.post('/api/videos', { data: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: `Locked ${n}` } });
    expect(res.status(), await res.text()).toBe(403);
    expect((await res.json()).code).toBe('account_locked');
    expect(((await admin.from('videos').select('id').eq('profile_id', maya)).data ?? [])).toHaveLength(0);

    res = await api.post(safety, { data: { action: 'unlock' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await settings()).toEqual(before);

    // ── The recruiting share card is kept out of search engines.
    res = await api.post(`/api/guardian/athletes/${maya}/share-card`, { data: { days: 7 } });
    expect(res.ok(), await res.text()).toBe(true);
    const path = String((await res.json()).path ?? '');
    const token = path.split('/').pop() as string;
    const card = await anon.request.get(`/api/share-card/${token}`);
    expect(card.status()).toBe(200);
    expect(card.headers()['x-robots-tag']).toContain('noindex');
    expect(card.headers()['cache-control']).toContain('no-store');
    const page = await anon.newPage();
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute('content', /noindex/);
    await page.close();

    // ── The record export is a recorded act, and only a guardian's.
    expect((await otherCtx.request.post(`/api/guardian/athletes/${maya}/record`)).ok()).toBe(true);
    const stranger = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    expect((await stranger.request.post(`/api/guardian/athletes/${maya}/record`)).ok()).toBe(false);
    const { data: recent } = await admin.from('family_activity').select('actor_id, kind').eq('profile_id', maya).eq('kind', 'record_exported');
    expect(recent ?? []).toHaveLength(1);
    expect(recent![0].actor_id).toBe(other.id);

    for (const c of [ctx, otherCtx, anon, childCtx, stranger]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
