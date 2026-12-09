import { createHash } from 'crypto';
import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL, E2E_TARGET } from './helpers/qa-user';

// The Family console's closing phase, chats (migration 333; Tom, Dec 8 2026):
//   1. quiet hours hold a GROUP message per managed member (any build);
//   2. at "Heads up" the guardians are told once when a new adult first
//      messages the athlete (needs the redesign's build: Controls);
//   3. at the handover the athlete keeps the chats they chose, the rest
//      become read-only (needs the redesign's build and the cron secret).

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}
const stamp = () => Date.now().toString(36).slice(-5);
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

test('quiet hours in a group: the message waits for the member whose hours it is, and nobody else', async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = stamp();
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 13 });
    const theo = await createQaChild(parent.id, { firstName: 'Theo', lastName: 'Lee', handle: `qatheo${n}`, ageYears: 12 });
    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    const signIn = async (id: string, handle: string, pin: string) => {
      const set = await parentCtx.request.post(`/api/guardian/athletes/${id}/credentials`, { data: { mode: 'pin', secret: pin } });
      expect(set.ok(), await set.text()).toBe(true);
      const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
      const login = await ctx.request.post('/api/auth/username-login', { data: { username: handle, secret: pin } });
      expect(login.ok(), await login.text()).toBe(true);
      return ctx;
    };
    const mayaCtx = await signIn(maya, `qamaya${n}`, '482915');
    const theoCtx = await signIn(theo, `qatheo${n}`, '593026');

    // A family group, made by the tables' one writer (the server): Jordan, Maya, Theo.
    const { data: conv, error: convError } = await admin.from('conversations').insert({ type: 'group', name: `Family ${n}`, created_by: parent.id }).select('id').single();
    expect(convError, convError?.message).toBeNull();
    const group = conv!.id as string;
    const { error: seatError } = await admin.from('conversation_participants').insert([parent.id, maya, theo].map(profile_id => ({ conversation_id: group, profile_id })));
    expect(seatError, seatError?.message).toBeNull();

    // The messaging setting is its own dial (it decides who may write at all).
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).in('id', [maya, theo]);
    // It is quiet for Theo now; Maya has no quiet hours.
    await admin.from('athlete_family_settings').upsert(
      { profile_id: theo, quiet_start: hhmm(Date.now() - 3_600_000), quiet_end: hhmm(Date.now() + 3_600_000), quiet_tz: 'UTC' },
      { onConflict: 'profile_id' }
    );
    const contents = async (ctx: typeof mayaCtx) => {
      const res = await ctx.request.get(`/api/messages/${group}`);
      expect(res.ok(), await res.text()).toBe(true);
      return (((await res.json()).messages ?? []) as Array<{ content: string | null }>).map(m => m.content);
    };
    const unread = async (ctx: typeof mayaCtx) => ((await (await ctx.request.get('/api/messages/unread-count')).json()).count as number);

    // Maya writes: Jordan sees it at once, Theo not yet, and nothing counts for him.
    const fromMaya = `Night all ${n}`;
    let res = await mayaCtx.request.post(`/api/messages/${group}/messages`, { data: { type: 'text', content: fromMaya } });
    expect(res.ok(), await res.text()).toBe(true);
    const messageId = (await res.json()).message.id as string;
    expect(await contents(parentCtx)).toContain(fromMaya);
    expect(await contents(theoCtx)).not.toContain(fromMaya);
    expect(await unread(theoCtx)).toBe(0);
    const { data: holds } = await admin.from('message_holds').select('profile_id').eq('message_id', messageId);
    expect((holds ?? []).map(h => h.profile_id)).toEqual([theo]);
    // Theo's own session cannot read the hold table, or the message by a direct call.
    // (The read policy is what realtime rides.)

    // A guardian's message is never held.
    const fromJordan = `Lights out ${n}`;
    res = await parentCtx.request.post(`/api/messages/${group}/messages`, { data: { type: 'text', content: fromJordan } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await contents(theoCtx)).toContain(fromJordan);
    expect(await contents(theoCtx)).not.toContain(fromMaya);

    // Quiet hours end (the hold's time passes): the message is simply there, and counts.
    await admin.from('message_holds').update({ deliver_after: new Date(Date.now() - 1000).toISOString() }).eq('message_id', messageId);
    expect(await contents(theoCtx)).toContain(fromMaya);
    expect(await unread(theoCtx)).toBeGreaterThanOrEqual(1);

    for (const c of [parentCtx, mayaCtx, theoCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});

test('"Heads up" for adults: the guardian is told once when a new adult first messages the athlete; nothing is held', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = stamp();
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const coach = await createQaUser({ displayName: 'Casey Coach', firstName: 'Casey', lastName: 'Coach' });
    ids.push(parent.id, coach.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 15 });
    const open = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const parentCtx = await open(parent);
    const coachCtx = await open(coach);
    let res = await parentCtx.request.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { chats_adults: 'heads_up' } } });
    expect(res.ok(), await res.text()).toBe(true);
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    const bells = async () => ((await admin.from('notifications').select('title, action_url').eq('user_id', parent.id).eq('type', 'chat_heads_up')).data ?? []);

    res = await coachCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const made = await res.json();
    expect(made.cochat ?? false).toBe(false);
    const chat = made.conversationId as string;
    res = await coachCtx.request.post(`/api/messages/${chat}/messages`, { data: { type: 'text', content: `Hello Maya ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    // Nothing held: Maya's seat is open. One heads up, naming who and where to look.
    const { data: seat } = await admin.from('conversation_participants').select('held_at').eq('conversation_id', chat).eq('profile_id', maya).single();
    expect(seat?.held_at).toBeNull();
    await expect.poll(async () => (await bells()).length, { timeout: 10_000 }).toBe(1);
    expect((await bells())[0].title).toBe('Casey Coach messaged Maya for the first time');
    expect((await bells())[0].action_url).toBe(`/app/guardian/athlete/${maya}?tab=people`);
    // A second message, and a second conversation attempt: still one.
    res = await coachCtx.request.post(`/api/messages/${chat}/messages`, { data: { type: 'text', content: 'See you Saturday' } });
    expect(res.ok(), await res.text()).toBe(true);
    await coachCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect((await bells()).length).toBe(1);
    for (const c of [parentCtx, coachCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});

test('the handover: the athlete keeps the chats they chose, the rest become read-only, the guardian leaves both', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.skip(E2E_TARGET === 'prod', 'runs the daily job: staging only');
  test.setTimeout(420_000);
  const admin = adminClient();
  const n = stamp();
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const coach = await createQaUser({ displayName: 'Casey Coach', firstName: 'Casey', lastName: 'Coach' });
    const scout = await createQaUser({ displayName: 'Sam Scout', firstName: 'Sam', lastName: 'Scout' });
    ids.push(parent.id, coach.id, scout.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 17 });
    ids.push(maya); // after the handover she is her own account
    const open = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const parentCtx = await open(parent);
    const coachCtx = await open(coach);
    const scoutCtx = await open(scout);
    const api = parentCtx.request;
    let res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qamaya${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);

    // Two co-chats, a guardian seated in each.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { chats_adults: 'together' } } });
    expect(res.ok(), await res.text()).toBe(true);
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    const coChat = async (ctx: typeof coachCtx) => {
      const made = await ctx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
      expect(made.ok(), await made.text()).toBe(true);
      const id = (await made.json()).conversationId as string;
      const joined = await api.post(`/api/guardian/athletes/${maya}/cochats/${id}`, { data: { decision: 'join' } });
      expect(joined.ok(), await joined.text()).toBe(true);
      return id;
    };
    const keepId = await coChat(coachCtx);
    const closeId = await coChat(scoutCtx);

    // The ceremony, to the confirm step.
    res = await api.post('/api/transfers', { data: { profileId: maya } });
    expect(res.status(), await res.text()).toBe(201);
    const transferId = (await (await api.get(`/api/transfers?profileId=${maya}`)).json()).transfer.id as string;
    const email = `qa-handover-${n}@example.net`;
    res = await childCtx.request.post(`/api/transfers/${transferId}`, { data: { action: 'submit_contact', email } });
    expect(res.ok(), await res.text()).toBe(true);
    const code = '428613';
    const { error: codeError } = await admin.from('guardian_invites').insert({
      token_hash: createHash('sha256').update(`${transferId}:${code}`).digest('hex'),
      invite_type: 'transfer_contact_verify', invited_email: email, profile_id: maya,
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
    expect(codeError, codeError?.message).toBeNull();
    res = await childCtx.request.post(`/api/transfers/${transferId}`, { data: { action: 'verify_contact', code } });
    expect(res.ok(), await res.text()).toBe(true);

    // The list is the athlete's alone, and it is exactly the two chats.
    expect((await api.get(`/api/transfers/${transferId}/chats`)).status()).toBe(404);
    expect((await coachCtx.request.get(`/api/transfers/${transferId}/chats`)).status()).toBe(404);
    const listed = await (await childCtx.request.get(`/api/transfers/${transferId}/chats`)).json();
    expect((listed.chats as Array<{ id: string; title: string }>).map(c => c.id).sort()).toEqual([keepId, closeId].sort());
    expect((listed.chats as Array<{ id: string; title: string }>).find(c => c.id === keepId)?.title).toContain('Casey');

    // Both confirm; she keeps one. An id that is not hers to keep is dropped.
    res = await api.post(`/api/transfers/${transferId}`, { data: { action: 'confirm' } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await childCtx.request.post(`/api/transfers/${transferId}`, { data: { action: 'confirm', guardianPostRole: 'viewer', keepChats: [keepId, '00000000-0000-4000-8000-000000000000', 'nonsense'] } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()).state).toBe('cooling_off');
    expect((await admin.from('profile_transfers').select('keep_chats').eq('id', transferId).single()).data?.keep_chats).toEqual([keepId]);

    // The wait ends; the daily job hands the account over.
    await admin.from('profile_transfers').update({ cooling_off_ends_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', transferId);
    const secret = process.env.CRON_SECRET;
    const cron = secret ? await api.get('/api/cron/daily', { headers: { authorization: `Bearer ${secret}` }, timeout: 240_000 }) : null;
    test.skip(!cron || cron.status() === 401, 'CRON_SECRET does not match this target: the handover half is skipped');
    await expect.poll(async () => (await admin.from('profiles').select('supervision_state').eq('id', maya).single()).data?.supervision_state, { timeout: 60_000 }).toBe('self');

    const conv = async (id: string) => (await admin.from('conversations').select('cochat_for, closed_at, paused_at').eq('id', id).single()).data;
    const guardianSeat = async (id: string) => (await admin.from('conversation_participants').select('left_at').eq('conversation_id', id).eq('profile_id', parent.id).maybeSingle()).data;
    // Kept: an ordinary open chat without the guardian.
    expect(await conv(keepId)).toMatchObject({ cochat_for: null, closed_at: null, paused_at: null });
    expect((await guardianSeat(keepId))?.left_at).toBeTruthy();
    res = await coachCtx.request.post(`/api/messages/${keepId}/messages`, { data: { type: 'text', content: `Still here ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    // Not kept: read-only history.
    expect((await conv(closeId))?.closed_at).toBeTruthy();
    expect((await guardianSeat(closeId))?.left_at).toBeTruthy();
    res = await scoutCtx.request.post(`/api/messages/${closeId}/messages`, { data: { type: 'text', content: 'hello?' } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('cochat_closed');
    expect((await scoutCtx.request.get(`/api/messages/${closeId}`)).ok()).toBe(true);
    // Nothing of the family console is left on her.
    expect((await admin.from('athlete_controls').select('profile_id').eq('profile_id', maya)).data).toEqual([]);
    expect((await api.get(`/api/guardian/athletes/${maya}/safety`)).status()).toBe(404);

    for (const c of [parentCtx, coachCtx, scoutCtx, childCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
