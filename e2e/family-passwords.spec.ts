import { test, expect } from './helpers/test';
import { createQaChild, createQaUser, deleteQaUser, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// A managed athlete's login (Dec 8 2026): the username is matched exactly,
// and the athlete can change their own password from Settings with the
// short password a guardian gave them (it is stored with a suffix since
// Dec 5, so the plain spelling alone never matched).
test('a managed athlete signs in by exact username and changes their own password', async ({ browser }) => {
  test.setTimeout(120_000);
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    // Two handles that differ only where ILIKE reads `_` as "any character".
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qa_pw${n}`, ageYears: 13 });
    const theo = await createQaChild(parent.id, { firstName: 'Theo', lastName: 'Lee', handle: `qaxpw${n}`, ageYears: 11 });
    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    let res = await parentCtx.request.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'password', secret: 'soccer12' } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await parentCtx.request.post(`/api/guardian/athletes/${theo}/credentials`, { data: { mode: 'password', secret: 'hockey77' } });
    expect(res.ok(), await res.text()).toBe(true);

    const fresh = () => browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    const mayaCtx = await fresh();
    res = await mayaCtx.request.post('/api/auth/username-login', { data: { username: `qa_pw${n}`, secret: 'soccer12' } });
    expect(res.ok(), await res.text()).toBe(true);
    const me = await (await mayaCtx.request.get('/api/profile')).json().catch(() => null);
    if (me?.profile?.id) expect(me.profile.id).toBe(maya);

    // Her own change: the wrong current password is refused, the right one works.
    res = await mayaCtx.request.post('/api/auth/change-password', { data: { currentPassword: 'wrong-one', newPassword: 'tennis34' } });
    expect(res.status()).toBe(403);
    res = await mayaCtx.request.post('/api/auth/change-password', { data: { currentPassword: 'soccer12', newPassword: 'tennis34' } });
    expect(res.ok(), await res.text()).toBe(true);
    const again = await fresh();
    res = await again.request.post('/api/auth/username-login', { data: { username: `qa_pw${n}`, secret: 'tennis34' } });
    expect(res.ok(), await res.text()).toBe(true);
    const old = await fresh();
    res = await old.request.post('/api/auth/username-login', { data: { username: `qa_pw${n}`, secret: 'soccer12' } });
    expect(res.status()).toBe(401);

    // An adult's change meets the full rule, with a sentence that says what is missing.
    res = await parentCtx.request.post('/api/auth/change-password', { data: { currentPassword: parent.password, newPassword: 'alllowercase1' } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Add a capital letter.');
    for (const c of [parentCtx, mayaCtx, again, old]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
