import { createClient } from '@supabase/supabase-js';
import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, requireEnv } from './helpers/qa-user';
import { shadowPassword } from '../src/lib/auth/shadow-password';

// Migration 331: the database holds what a route decides. These are DIRECT
// table calls with a signed-in session and no app route in between: the
// calls the policies allow and no screen ever makes.
test('a browser session cannot rewrite guarded columns: a managed athlete\'s post status and safety settings, anyone\'s supervision or moderation state', async () => {
  test.setTimeout(120_000);
  const admin = adminClient();
  const { url, anonKey } = requireEnv();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const session = async (email: string, password: string) => {
    const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { error } = await client.auth.signInWithPassword({ email, password });
    expect(error, error?.message).toBeNull();
    return client;
  };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qaguard${n}`, ageYears: 12 });
    const password = shadowPassword();
    await admin.auth.admin.updateUserById(maya, { password });
    const { data: held } = await admin.from('posts').insert({ profile_id: maya, caption: `held ${n}`, status: 'pending_approval', visibility: 'private' }).select('id').single();
    const { data: down } = await admin.from('posts').insert({ profile_id: parent.id, caption: `down ${n}`, status: 'hidden', visibility: 'private' }).select('id').single();

    // ── The managed athlete, their own session.
    const child = await session(`${maya}@minors.invalid`, password);
    await child.from('posts').update({ status: 'published' }).eq('id', held!.id);
    const made = await child.from('posts').insert({ profile_id: maya, caption: `raw ${n}`, status: 'published', visibility: 'private' }).select('id, status').single();
    expect(made.data?.status).toBe('pending_approval');
    await child.from('profiles').update({ visibility: 'public', messaging_permission: 'everyone', comment_moderation: 'instant', supervision_state: 'self', user_type: 'fan', dob: '1990-01-01', dob_locked: false }).eq('id', maya);
    // What they may still change goes through in the same write.
    await child.from('profiles').update({ bio: `still mine ${n}`, visibility: 'public' }).eq('id', maya);
    const { data: after } = await admin.from('profiles').select('visibility, messaging_permission, comment_moderation, supervision_state, user_type, dob, dob_locked, bio').eq('id', maya).single();
    expect(after).toMatchObject({ visibility: 'private', messaging_permission: 'nobody', comment_moderation: 'held', supervision_state: 'supervised', user_type: 'athlete', dob_locked: true, bio: `still mine ${n}` });
    expect(after?.dob).not.toBe('1990-01-01');
    const { data: posts } = await admin.from('posts').select('status').eq('profile_id', maya);
    expect((posts ?? []).map(p => p.status).sort()).toEqual(['pending_approval', 'pending_approval']);
    // The resend is still theirs: a sent-back post goes back to waiting.
    await admin.from('posts').update({ status: 'changes_requested' }).eq('id', held!.id);
    await child.from('posts').update({ status: 'pending_approval' }).eq('id', held!.id);
    expect((await admin.from('posts').select('status').eq('id', held!.id).single()).data?.status).toBe('pending_approval');

    // ── The guardian's own session cannot publish the athlete's post either
    // (the approval is the route's, with its consent check).
    const adult = await session(parent.email, parent.password);
    await adult.from('posts').update({ status: 'published' }).eq('id', held!.id);
    expect((await admin.from('posts').select('status').eq('id', held!.id).single()).data?.status).toBe('pending_approval');

    // ── Any account: a post taken down stays down; supervision and
    // moderation are not self-service. An adult's own visibility still is.
    await adult.from('posts').update({ status: 'published' }).eq('id', down!.id);
    expect((await admin.from('posts').select('status').eq('id', down!.id).single()).data?.status).toBe('hidden');
    await admin.from('profiles').update({ moderation_state: 'limited' }).eq('id', parent.id);
    await adult.from('profiles').update({ moderation_state: 'active', supervision_state: 'supervised', visibility: 'private' }).eq('id', parent.id);
    const { data: grown } = await admin.from('profiles').select('moderation_state, supervision_state, visibility').eq('id', parent.id).single();
    expect(grown?.moderation_state).toBe('limited');
    expect(grown?.supervision_state).not.toBe('supervised');
    expect(grown?.visibility).toBe('private');
    await admin.from('profiles').update({ moderation_state: 'active' }).eq('id', parent.id);
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
