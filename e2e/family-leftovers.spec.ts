import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// The Family console's leftovers (docs/specs/family-console.md, "Leftovers",
// Dec 8 2026): an invite dies with its sender's seat; a parked account's
// share card answers nothing; an open Ask is withdrawn when a guardian
// changes that row; the athlete's own live game says what applies.

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

test('leftovers: a removed guardian\'s invite, a parked account\'s share card, a withdrawn Ask, the live line', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const other = await createQaUser({ displayName: 'Robin Lee', firstName: 'Robin', lastName: 'Lee' });
    const gran = await createQaUser({ displayName: 'Gran Lee', firstName: 'Gran', lastName: 'Lee' });
    ids.push(parent.id, other.id, gran.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    const open = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const otherCtx = await open(other);
    const granCtx = await open(gran);
    const anon = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    const api = ctx.request;

    // ── An invite dies with its sender's seat.
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: other.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    let res = await otherCtx.request.post(`/api/guardian/athletes/${maya}/guardians`, { data: { email: gran.email, role: 'viewer', abilities: ['schedule'] } });
    expect(res.ok(), await res.text()).toBe(true);
    const staleToken = ((await res.json()).inviteUrl as string).split('/invite/')[1];
    // Robin is removed as a guardian; their open link must no longer seat anyone.
    res = await api.delete(`/api/guardian/athletes/${maya}/guardians`, { data: { guardianUserId: other.id } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('profile_access').select('role').eq('profile_id', maya).eq('user_id', other.id).maybeSingle()).data).toBeNull();
    // The link itself is still open in the table: it is the claim that refuses it.
    const { data: openInvites } = await admin.from('guardian_invites').select('id, created_by').eq('profile_id', maya).eq('created_by', other.id).is('consumed_at', null);
    expect(openInvites ?? []).toHaveLength(1);
    res = await granCtx.request.post(`/api/invites/${staleToken}/claim`);
    expect(res.status(), await res.text()).toBe(410);
    expect((await admin.from('profile_access').select('role').eq('profile_id', maya).eq('user_id', gran.id).maybeSingle()).data).toBeNull();
    // A link from a guardian who still is one works as before.
    res = await api.post(`/api/guardian/athletes/${maya}/guardians`, { data: { email: gran.email, role: 'viewer', abilities: ['schedule'] } });
    expect(res.ok(), await res.text()).toBe(true);
    const goodToken = ((await res.json()).inviteUrl as string).split('/invite/')[1];
    res = await granCtx.request.post(`/api/invites/${goodToken}/claim`);
    expect(res.ok(), await res.text()).toBe(true);

    // ── A parked account's share card answers nothing; restored, it answers again.
    res = await api.post(`/api/guardian/athletes/${maya}/share-card`, { data: { days: 7 } });
    expect(res.ok(), await res.text()).toBe(true);
    const made = await res.json();
    const cardToken = String(made.path ?? '').split('/').pop() as string;
    expect(cardToken.length).toBeGreaterThan(20);
    expect((await anon.request.get(`/api/share-card/${cardToken}`)).status()).toBe(200);
    await admin.from('profiles').update({ deletion_requested_at: new Date().toISOString() }).eq('id', maya);
    expect((await anon.request.get(`/api/share-card/${cardToken}`)).status()).toBe(404);
    await admin.from('profiles').update({ deletion_requested_at: null }).eq('id', maya);
    expect((await anon.request.get(`/api/share-card/${cardToken}`)).status()).toBe(200);

    // ── An open Ask is withdrawn when a guardian changes that row directly.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'together', comments: 'together' } } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    for (const row of ['posts', 'comments']) {
      res = await childCtx.request.post('/api/profile/controls/asks', { data: { row } });
      expect(res.ok(), await res.text()).toBe(true);
    }
    const asked = async () => ((await (await childCtx.request.get('/api/profile/controls')).json()).asked as string[]).sort();
    expect(await asked()).toEqual(['comments', 'posts']);
    // The guardian changes Posts on the Controls screen: that Ask is answered by the change; the other stays.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'heads_up' } } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await asked()).toEqual(['comments']);
    const { data: askRows } = await admin.from('control_asks').select('control_row, status').eq('profile_id', maya);
    expect((askRows ?? []).find(a => a.control_row === 'posts')?.status).toBe('withdrawn');
    expect((askRows ?? []).find(a => a.control_row === 'comments')?.status).toBe('pending');

    // ── The athlete's own state carries the live limit their screen states.
    await admin.from('athlete_family_settings').upsert({ profile_id: maya, live_watch: 'fans', live_location: 'after' }, { onConflict: 'profile_id' });
    const state = await (await childCtx.request.get('/api/profile/managed-state')).json();
    expect(state.live).toEqual({ watch: 'fans', location: 'after' });

    for (const c of [ctx, otherCtx, granCtx, anon, childCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
