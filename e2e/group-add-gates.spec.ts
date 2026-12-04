import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// Adding people to a group follows the rules creating one does (Dec 2026,
// src/lib/messages/group-gates.ts). Before this the add door checked
// nothing: a group admin could add a supervised child nobody had approved.
// API-level: the rule is the server's.

test('group doors: a supervised child joins only through someone they know; blocks against a child in the group hold', async ({ browser }) => {
  test.skip(!guardianFlagOn(), 'guardian profiles are off on this target');
  test.setTimeout(120_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const stranger = await createQaUser({ displayName: 'Group Stranger' });
    const friend = await createQaUser({ displayName: 'Group Friend' });
    const parent = await createQaUser({ displayName: 'Group Parent' });
    ids.push(stranger.id, friend.id, parent.id);
    const child = await createQaChild(parent.id, { firstName: 'Gia', lastName: 'Group', handle: `qagia${n}`, ageYears: 12 });
    // The tiers are not what this proves: let them pass.
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', child);

    const as = async (u: typeof stranger) => {
      const ctx = await browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
      return ctx;
    };
    const strangerCtx = await as(stranger);
    const parentCtx = await as(parent);

    // A stranger cannot create a group around the child…
    let res = await strangerCtx.request.post('/api/messages', { data: { type: 'group', name: `QA ${n}`, participantIds: [child] } });
    expect(res.status(), await res.text()).toBe(403);
    expect((await res.json()).error).toContain("hasn't approved you yet");

    // …nor add the child to a group they run.
    res = await strangerCtx.request.post('/api/messages', { data: { type: 'group', name: `QA ${n}`, participantIds: [friend.id] } });
    expect(res.status(), await res.text()).toBe(201);
    const strangersGroup = (await res.json()).conversationId as string;
    res = await strangerCtx.request.post(`/api/messages/${strangersGroup}/participants`, { data: { profileIds: [child] } });
    expect(res.status(), await res.text()).toBe(403);
    const { data: seat } = await admin.from('conversation_participants').select('id').eq('conversation_id', strangersGroup).eq('profile_id', child);
    expect(seat ?? []).toHaveLength(0);

    // A bad id is refused, not written.
    res = await strangerCtx.request.post(`/api/messages/${strangersGroup}/participants`, { data: { profileIds: ['not-an-id'] } });
    expect(res.status()).toBe(400);

    // The guardian can make a family group, and add an ordinary account…
    res = await parentCtx.request.post('/api/messages', { data: { type: 'group', name: `QA family ${n}`, participantIds: [child] } });
    expect(res.status(), await res.text()).toBe(201);
    const familyGroup = (await res.json()).conversationId as string;
    res = await parentCtx.request.post(`/api/messages/${familyGroup}/participants`, { data: { profileIds: [stranger.id] } });
    expect(res.status(), await res.text()).toBe(200);
    expect((await res.json()).added).toBe(1);

    // …but not someone blocked with the child already in it.
    const { error: blockError } = await admin.from('user_blocks').insert({ blocker_id: child, blocked_id: friend.id });
    expect(blockError, blockError?.message).toBeNull();
    res = await parentCtx.request.post(`/api/messages/${familyGroup}/participants`, { data: { profileIds: [friend.id] } });
    expect(res.status(), await res.text()).toBe(403);

    await strangerCtx.close();
    await parentCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
