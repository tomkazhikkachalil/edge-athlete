import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';
import { shadowPassword } from '../src/lib/auth/shadow-password';

// Safety follows the data, not the switch (Dec 8 2026). This test does NOT
// look at NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2: a lock and quiet hours that
// exist in the database hold in every build, including one where the
// redesign's screens are switched off (CI, and production after a rollback).
test('a lock and quiet hours that exist hold whatever the build: hidden profile, held message, no comment, no follow', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const friend = await createQaUser({ displayName: 'Pat Old', firstName: 'Pat', lastName: 'Old' });
    ids.push(parent.id, friend.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qahold${n}`, ageYears: 14 });
    const password = shadowPassword();
    await admin.auth.admin.updateUserById(maya, { password });
    const open = async (user: { id: string; email: string; password: string }) =>
      browser.newContext({ storageState: (await mintStorageState(user as never)) as never, baseURL: E2E_BASE_URL });
    const childCtx = await open({ id: maya, email: `${maya}@minors.invalid`, password });
    const friendCtx = await open(friend);
    const child = childCtx.request;

    // Pat is a fan and an approved contact; the door is open.
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    await admin.from('follows').insert({ follower_id: friend.id, following_id: maya, status: 'accepted' });
    await admin.from('approved_contacts').upsert(
      { child_profile_id: maya, contact_profile_id: friend.id, status: 'approved', source: 'guardian_decision' },
      { onConflict: 'child_profile_id,contact_profile_id' }
    );
    let res = await friendCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
    expect(res.ok(), await res.text()).toBe(true);
    const chat = (await res.json()).conversationId as string;
    const canView = async () => (await (await friendCtx.request.get(`/api/privacy/check?profileId=${maya}`)).json()).canView as boolean;
    expect(await canView()).toBe(true);

    // ── Quiet hours, written straight to the table: a window around now.
    const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const { error: quietError } = await admin.from('athlete_family_settings').upsert(
      { profile_id: maya, quiet_start: hhmm(Date.now() - 3_600_000), quiet_end: hhmm(Date.now() + 3_600_000), quiet_tz: 'UTC' },
      { onConflict: 'profile_id' }
    );
    expect(quietError, quietError?.message).toBeNull();
    res = await friendCtx.request.post(`/api/messages/${chat}/messages`, { data: { type: 'text', content: `Late hello ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    const held = (await admin.from('messages').select('quiet_for, deliver_after').eq('conversation_id', chat).eq('content', `Late hello ${n}`).single()).data!;
    expect(held.quiet_for).toBe(maya);
    expect(Date.parse(held.deliver_after as string)).toBeGreaterThan(Date.now());
    await admin.from('athlete_family_settings').delete().eq('profile_id', maya);

    // ── A lock, written straight to the table.
    const { data: post } = await admin.from('posts').insert({ profile_id: parent.id, caption: `Open post ${n}`, status: 'published', visibility: 'public' }).select('id').single();
    const { error: lockError } = await admin.from('athlete_locks').insert({ profile_id: maya, locked_by: parent.id, snapshot: { visibility: 'private', messaging_permission: 'everyone' } });
    expect(lockError, lockError?.message).toBeNull();
    await admin.from('profiles').update({ visibility: 'private', messaging_permission: 'nobody' }).eq('id', maya);
    expect(await canView()).toBe(false);
    res = await child.post('/api/comments', { data: { postId: post!.id, content: 'hello' } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('account_locked');
    res = await child.post('/api/follow', { data: { followingId: friend.id } });
    expect(res.status()).toBe(403);
    res = await child.post('/api/group-posts', { data: {} });
    expect(res.status()).toBe(403);
    // The old settings screen cannot open what the lock closed.
    const parentCtx = await open(parent);
    res = await parentCtx.request.patch(`/api/guardian/athletes/${maya}`, { data: { messaging_permission: 'everyone' } });
    expect(res.status()).toBe(409);
    expect((await res.json()).code).toBe('account_locked');
    expect((await admin.from('profiles').select('messaging_permission').eq('id', maya).single()).data?.messaging_permission).toBe('nobody');
    // A new post waits for a guardian.
    res = await child.post('/api/posts', { data: { caption: `Locked post ${n}`, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('posts').select('status').eq('profile_id', maya).eq('caption', `Locked post ${n}`).single()).data?.status).toBe('pending_approval');

    // Lifted: the door opens again.
    await admin.from('athlete_locks').delete().eq('profile_id', maya);
    res = await parentCtx.request.patch(`/api/guardian/athletes/${maya}`, { data: { messaging_permission: 'everyone' } });
    expect(res.ok(), await res.text()).toBe(true);
    for (const c of [childCtx, friendCtx, parentCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
