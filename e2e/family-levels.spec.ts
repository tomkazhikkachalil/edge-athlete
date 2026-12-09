import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// Controls, row by row, level by level (docs/specs/family-console.md,
// "Controls"): what the SERVER does for Comments and for Chats with kids at
// Together, Heads up and Their own. Posts and Chats with adults have their
// tests in family-console-v2 and family-chats-closing.

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

test('Comments and Chats with kids at each level: held, told, or left alone', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qalvl${n}`, ageYears: 14 });
    // Three other kids. A "kid" is a MANAGED athlete under 16 (a birth date
    // anyone can type proves nothing): each has a guardian of their own.
    const otherParent = await createQaUser({ displayName: 'Pat Other', firstName: 'Pat', lastName: 'Other' });
    ids.push(otherParent.id);
    const kids: Array<{ id: string; handle: string }> = [];
    for (const name of ['Ava', 'Ben', 'Cy']) {
      const handle = `qa${name.toLowerCase()}${n}`;
      const id = await createQaChild(otherParent.id, { firstName: name, lastName: 'Other', handle, ageYears: 13 });
      kids.push({ id, handle });
      // Their own side is open, so only MAYA's level decides what happens.
      await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', id);
      await admin.from('athlete_controls').upsert({ profile_id: id, chats_kids: 'their_own' }, { onConflict: 'profile_id' });
    }
    const open = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const otherCtx = await open(otherParent);
    const api = ctx.request;
    const setLevel = async (rows: Record<string, string>) => {
      const r = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows } });
      expect(r.ok(), await r.text()).toBe(true);
      expect((await r.json()).waiting).toBeUndefined();
    };
    let res = await api.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: `qalvl${n}`, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const bells = async (type: string) => ((await admin.from('notifications').select('id').eq('user_id', parent.id).eq('type', type)).data ?? []).length;

    // ── Comments.
    const { data: post, error: postError } = await admin.from('posts').insert({ profile_id: maya, caption: `a post ${n}`, status: 'published', visibility: 'private' }).select('id').single();
    expect(postError, postError?.message).toBeNull();
    const comment = async (text: string) => {
      const r = await childCtx.request.post('/api/comments', { data: { postId: post!.id, content: text } });
      expect(r.ok(), await r.text()).toBe(true);
      const body = await r.json();
      const status = (await admin.from('post_comments').select('status').eq('id', body.comment.id).single()).data?.status as string | null;
      return { held: body.held === true, status };
    };
    await setLevel({ comments: 'together' });
    const together = await comment(`together ${n}`);
    expect(together.held).toBe(true);
    expect(together.status).toBe('pending_approval');
    expect(await bells('comment_pending_approval')).toBe(1);
    expect(await bells('comment_heads_up')).toBe(0);

    await setLevel({ comments: 'heads_up' });
    const headsUp = await comment(`heads up ${n}`);
    expect(headsUp.held).toBe(false);
    expect(headsUp.status).not.toBe('pending_approval');
    await expect.poll(() => bells('comment_heads_up'), { timeout: 10_000 }).toBe(1);
    expect(await bells('comment_pending_approval')).toBe(1);

    await setLevel({ comments: 'their_own' });
    const own = await comment(`their own ${n}`);
    expect(own.held).toBe(false);
    expect(own.status).not.toBe('pending_approval');
    expect(await bells('comment_heads_up')).toBe(1);
    expect(await bells('comment_pending_approval')).toBe(1);

    // ── Chats with kids: a NEW kid writes to Maya at each level.
    await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', maya);
    const firstMessage = async (kid: (typeof kids)[number]) => {
      let r = await otherCtx.request.post(`/api/guardian/athletes/${kid.id}/credentials`, { data: { mode: 'pin', secret: '482915' } });
      expect(r.ok(), await r.text()).toBe(true);
      const kidCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
      r = await kidCtx.request.post('/api/auth/username-login', { data: { username: kid.handle, secret: '482915' } });
      expect(r.ok(), await r.text()).toBe(true);
      r = await kidCtx.request.post('/api/messages', { data: { type: 'direct', participantId: maya } });
      expect(r.ok(), await r.text()).toBe(true);
      const chat = (await r.json()).conversationId as string;
      r = await kidCtx.request.post(`/api/messages/${chat}/messages`, { data: { type: 'text', content: `hi Maya ${n}` } });
      expect(r.ok(), await r.text()).toBe(true);
      await kidCtx.close();
      const { data: seat } = await admin.from('conversation_participants').select('held_at').eq('conversation_id', chat).eq('profile_id', maya).single();
      return { held: seat?.held_at != null };
    };
    const listed = async () => (((await (await api.get(`/api/guardian/athletes/${maya}/contacts`)).json()).contacts ?? []) as Array<{ profileId: string; state: string }>);

    await setLevel({ chats_kids: 'together' });
    expect((await firstMessage(kids[0])).held).toBe(true);
    await expect.poll(() => bells('safety_alert'), { timeout: 10_000 }).toBe(1);
    expect((await listed()).find(c => c.profileId === kids[0].id)?.state).toBe('held');

    await setLevel({ chats_kids: 'heads_up' });
    expect((await firstMessage(kids[1])).held).toBe(false);
    expect(await bells('safety_alert')).toBe(1);
    // "You see who and how often": the kid is on the guardian's list.
    expect((await listed()).map(c => c.profileId)).toContain(kids[1].id);

    await setLevel({ chats_kids: 'their_own' });
    expect((await firstMessage(kids[2])).held).toBe(false);
    const atOwn = await listed();
    // "Private": kids she talks to are not listed; the one still held is.
    expect(atOwn.map(c => c.profileId)).not.toContain(kids[2].id);
    expect(atOwn.map(c => c.profileId)).not.toContain(kids[1].id);
    expect(atOwn.find(c => c.profileId === kids[0].id)?.state).toBe('held');
    // A kid is never the "new adult" heads up.
    expect(await bells('chat_heads_up')).toBe(0);

    // And never a co-chat request: that is the adults' row.
    expect(await bells('cochat_request')).toBe(0);

    for (const c of [ctx, otherCtx, childCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
