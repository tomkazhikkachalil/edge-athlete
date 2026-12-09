import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// Three more rules of the family console that had no end-to-end test
// (docs/specs/family-console.md): "who's taking them" leaves all-day events
// out; a group of kids only needs no guardian and is not a guardian's to
// read; a managed athlete's golf round still skips the approval queue.

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

test('rides skip all-day events; a kids-only group needs no guardian; a golf round skips approval', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const eventIds: string[] = [];
  const roundIds: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const otherParent = await createQaUser({ displayName: 'Pat Other', firstName: 'Pat', lastName: 'Other' });
    ids.push(parent.id, otherParent.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qalast${n}`, ageYears: 13 });
    const ava = await createQaChild(otherParent.id, { firstName: 'Ava', lastName: 'Other', handle: `qaava${n}`, ageYears: 13 });
    const ben = await createQaChild(otherParent.id, { firstName: 'Ben', lastName: 'Other', handle: `qaben${n}`, ageYears: 14 });
    const open = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const ctx = await open(parent);
    const otherCtx = await open(otherParent);
    const api = ctx.request;
    const signInKid = async (guardian: typeof ctx, id: string, handle: string) => {
      let r = await guardian.request.post(`/api/guardian/athletes/${id}/credentials`, { data: { mode: 'pin', secret: '482915' } });
      expect(r.ok(), await r.text()).toBe(true);
      const c = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
      r = await c.request.post('/api/auth/username-login', { data: { username: handle, secret: '482915' } });
      expect(r.ok(), await r.text()).toBe(true);
      return c;
    };

    // ── Who's taking them: a timed event in three hours asks; an all-day one does not.
    const at = new Date(Date.now() + 3 * 3_600_000);
    const seedEvent = async (title: string, allDay: boolean) => {
      const { data, error } = await admin.from('events')
        .insert({ organizer_id: parent.id, title, starts_at: at.toISOString(), ends_at: new Date(at.getTime() + 3_600_000).toISOString(), timezone: 'America/Toronto', category: 'practice', all_day: allDay })
        .select('id').single();
      expect(error, error?.message).toBeNull();
      eventIds.push(data!.id as string);
      const guest = await admin.from('event_guests').insert({ event_id: data!.id, profile_id: maya, status: 'accepted' });
      expect(guest.error, guest.error?.message).toBeNull();
      return data!.id as string;
    };
    const timed = await seedEvent(`Practice ${n}`, false);
    const allDay = await seedEvent(`Tournament day ${n}`, true);
    const rideEvents = async () => (((await (await api.get('/api/guardian/queue')).json()).items ?? []) as Array<{ kind: string; event?: { id: string } }>)
      .filter(i => i.kind === 'ride_needed').map(i => i.event?.id);
    const asked = await rideEvents();
    expect(asked).toContain(timed);
    expect(asked).not.toContain(allDay);

    // ── A group of kids only: nobody is held, no guardian is asked to join,
    // and it is not a guardian's to read.
    for (const kid of [maya, ava, ben]) await admin.from('profiles').update({ messaging_permission: 'everyone' }).eq('id', kid);
    const pairs = [[ava, maya], [maya, ava], [ava, ben], [ben, ava], [maya, ben], [ben, maya]];
    await admin.from('follows').insert(pairs.map(([follower_id, following_id]) => ({ follower_id, following_id, status: 'accepted' })));
    const avaCtx = await signInKid(otherCtx, ava, `qaava${n}`);
    let res = await avaCtx.request.post('/api/messages', { data: { type: 'group', name: `Line mates ${n}`, participantIds: [maya, ben] } });
    expect(res.ok(), await res.text()).toBe(true);
    const group = (await res.json()).conversationId as string;
    res = await avaCtx.request.post(`/api/messages/${group}/messages`, { data: { type: 'text', content: `see you at practice ${n}` } });
    expect(res.ok(), await res.text()).toBe(true);
    const { data: seats } = await admin.from('conversation_participants').select('profile_id, held_at, seat_for').eq('conversation_id', group);
    expect((seats ?? []).map(s => s.profile_id).sort()).toEqual([ava, ben, maya].sort());
    expect((seats ?? []).every(s => s.held_at === null && s.seat_for === null)).toBe(true);
    const { data: conv } = await admin.from('conversations').select('cochat_for').eq('id', group).single();
    expect(conv?.cochat_for).toBeNull();
    for (const guardian of [parent, otherParent]) {
      const { data: asks } = await admin.from('notifications').select('id').eq('user_id', guardian.id).eq('type', 'cochat_request');
      expect(asks ?? []).toHaveLength(0);
    }
    for (const g of [ctx, otherCtx]) {
      const peek = await g.request.get(`/api/messages/${group}`);
      expect(peek.ok()).toBe(false);
      expect(await peek.text()).not.toContain(`see you at practice ${n}`);
      expect(JSON.stringify(await (await g.request.get('/api/messages')).json())).not.toContain(group);
    }
    // Maya reads it herself.
    const mayaCtx = await signInKid(ctx, maya, `qalast${n}`);
    res = await mayaCtx.request.get(`/api/messages/${group}`);
    expect(res.ok(), await res.text()).toBe(true);
    expect(JSON.stringify(await res.json())).toContain(`see you at practice ${n}`);

    // ── A golf round still skips the approval queue (decided Aug 20 2026,
    // kept): with Posts at Together, her round's post publishes when SHE posts it.
    res = await api.patch(`/api/guardian/athletes/${maya}/controls`, { data: { rows: { posts: 'together' } } });
    expect(res.ok(), await res.text()).toBe(true);
    res = await mayaCtx.request.post('/api/group-posts', {
      data: { type: 'golf_round', title: `Golf at Pine Hills ${n}`, date: new Date().toISOString().split('T')[0], participant_ids: [], golf_data: { course_name: `Pine Hills ${n}`, round_type: 'outdoor', holes_played: 9 } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const round = ((await res.json()) as { group_post: { id: string } }).group_post.id;
    roundIds.push(round);
    res = await mayaCtx.request.patch(`/api/group-posts/${round}`, { data: { status: 'completed' } });
    expect(res.ok(), await res.text()).toBe(true);
    const { data: draft } = await admin.from('posts').select('id, status').eq('group_post_id', round).eq('profile_id', maya).maybeSingle();
    expect(draft, 'the round has its draft post').not.toBeNull();
    expect(draft?.status).toBe('draft');
    res = await mayaCtx.request.patch('/api/posts', { data: { postId: draft!.id, action: 'post' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await admin.from('posts').select('status').eq('id', draft!.id).single()).data?.status).toBe('published');
    // While an ordinary post of hers, at the same level, waits.
    res = await mayaCtx.request.post('/api/posts', { data: { caption: `words ${n}`, postType: 'general', visibility: 'private' } });
    expect(res.ok(), await res.text()).toBe(true);
    const { data: plain } = await admin.from('posts').select('status').eq('profile_id', maya).eq('caption', `words ${n}`).single();
    expect(plain?.status).toBe('pending_approval');

    for (const c of [ctx, otherCtx, avaCtx, mayaCtx]) await c.close();
  } finally {
    for (const id of roundIds) await admin.from('group_posts').delete().eq('id', id);
    for (const id of eventIds) await admin.from('events').delete().eq('id', id);
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
