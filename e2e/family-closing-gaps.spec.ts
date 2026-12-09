import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';
import { publicListingFor } from '../src/lib/family/public-listing-server';

// The closing phase's rules that had no end-to-end test (docs/specs/
// family-console.md, "The closing phase"): a golf card someone ELSE started
// with a managed player on it; a live video follows who may watch live; the
// place kept back on a post in the feed; and "show again on public team
// pages" waiting for the other guardian.

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

const today = () => new Date().toISOString().split('T')[0];

test('live limits beyond the athlete\'s own game: a card someone else started, a live video, the place on a feed post', async ({ browser }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const rounds: string[] = [];
  const open = async (u: { id: string }) => browser.newContext({ storageState: (await mintStorageState(u as never)) as never, baseURL: E2E_BASE_URL });
  const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
  const mate = await createQaUser({ displayName: 'Tia Teammate', firstName: 'Tia', lastName: 'Teammate' });
  const fan = await createQaUser({ displayName: 'Fran Fan', firstName: 'Fran', lastName: 'Fan' });
  const stranger = await createQaUser({ displayName: 'Sam Stranger', firstName: 'Sam', lastName: 'Stranger' });
  ids.push(parent.id, mate.id, fan.id, stranger.id);
  const parentCtx = await open(parent);
  const mateCtx = await open(mate);
  const fanCtx = await open(fan);
  const strangerCtx = await open(stranger);
  try {
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qagaps${n}`, ageYears: 14 });
    await admin.from('follows').insert({ follower_id: fan.id, following_id: maya, status: 'accepted' });
    const setLimits = async (row: { live_watch?: string | null; live_location?: string | null }) => {
      const { error } = await admin.from('athlete_family_settings').upsert({ profile_id: maya, ...row }, { onConflict: 'profile_id' });
      expect(error, error?.message).toBeNull();
    };

    // ── A golf card an adult started, with Maya on it. The round is the
    // adult's and stays public; Maya's row follows her guardians' setting.
    let res = await mateCtx.request.post('/api/group-posts', {
      data: { type: 'golf_round', title: `Golf at Pine Hills ${n}`, date: today(), participant_ids: [], golf_data: { course_name: `Pine Hills ${n}`, round_type: 'outdoor', holes_played: 9 } },
    });
    expect(res.ok(), await res.text()).toBe(true);
    const shared = ((await res.json()) as { group_post: { id: string } }).group_post.id;
    rounds.push(shared);
    // Seated as the route seats a player (the invitation's own rules have their tests).
    const { error: seatError } = await admin.from('group_post_participants').insert({ group_post_id: shared, profile_id: maya, status: 'confirmed' });
    expect(seatError, seatError?.message).toBeNull();
    const players = async (c: typeof mateCtx) => {
      const r = await c.request.get(`/api/group-posts/${shared}/scorecard`);
      expect(r.status(), await r.text()).toBe(200);
      return (((await r.json()).scorecard.participants ?? []) as Array<{ participant: { profile_id: string } }>).map(p => p.participant.profile_id);
    };
    // Nothing set: everyone sees both players.
    expect(await players(strangerCtx)).toEqual(expect.arrayContaining([mate.id, maya]));
    await setLimits({ live_watch: 'fans' });
    const strangerSees = await players(strangerCtx);
    expect(strangerSees).toContain(mate.id);
    expect(strangerSees).not.toContain(maya);
    for (const c of [fanCtx, parentCtx, mateCtx]) expect(await players(c)).toContain(maya);
    await setLimits({ live_watch: 'managers' });
    expect(await players(fanCtx)).not.toContain(maya);
    expect(await players(parentCtx)).toContain(maya);
    expect(await players(mateCtx)).toContain(maya); // someone playing with her always sees her
    // The round is over: she is on the card like everyone.
    res = await mateCtx.request.patch(`/api/group-posts/${shared}`, { data: { status: 'completed' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await players(strangerCtx)).toContain(maya);

    // ── A live video of hers follows the same setting.
    await setLimits({ live_watch: null });
    const { data: video, error: videoError } = await admin.from('videos').insert({
      profile_id: maya, created_by_user_id: parent.id, provider_video_id: `qaLive${n}`, title: `Maya live ${n}`,
      live_status: 'live', live_started_at: new Date().toISOString(), live_checked_at: new Date().toISOString(),
    }).select('id').single();
    expect(videoError, videoError?.message).toBeNull();
    const liveNow = async (c: typeof mateCtx) => (((await (await c.request.get('/api/videos/live-now')).json()).videos ?? []) as Array<{ id: string }>).map(v => v.id);
    expect(await liveNow(fanCtx)).toContain(video!.id); // a fan of a private profile, nothing set
    await setLimits({ live_watch: 'managers' });
    expect(await liveNow(fanCtx)).not.toContain(video!.id);
    expect(await liveNow(parentCtx)).toContain(video!.id);
    await setLimits({ live_watch: 'nobody' });
    expect(await liveNow(fanCtx)).not.toContain(video!.id);
    // As built: a manager still sees her live video at "Nobody" (the shared-game
    // rule). Her own golf round at "Nobody" is closed to managers too. Open
    // question for Tom, named in the devlog; this line pins today's behaviour.
    expect(await liveNow(parentCtx)).toContain(video!.id);
    await admin.from('videos').delete().eq('id', video!.id);

    // ── The place on a post in the feed. "Never show the place": her own
    // finished round keeps it from a reader who did not play.
    await setLimits({ live_watch: null, live_location: 'hidden' });
    const { data: own, error: ownError } = await admin.from('group_posts')
      .insert({ creator_id: maya, type: 'golf_round', title: `Golf at Cedar Glen ${n}`, date: today(), visibility: 'public', status: 'pending' })
      .select('id, family_live_location').single();
    expect(ownError, ownError?.message).toBeNull();
    rounds.push(own!.id as string);
    expect(own?.family_live_location).toBe('hidden');
    await admin.from('golf_scorecard_data').insert({ group_post_id: own!.id, course_name: `Cedar Glen ${n}`, round_type: 'outdoor', holes_played: 9 });
    await admin.from('group_posts').update({ status: 'completed' }).eq('id', own!.id);
    const { data: post, error: postError } = await admin.from('posts')
      .insert({ profile_id: maya, caption: `round ${n}`, status: 'published', visibility: 'public', sport_key: 'golf', group_post_id: own!.id }).select('id').single();
    expect(postError, postError?.message).toBeNull();
    const cardOnPost = async (c: typeof mateCtx) => {
      const r = await c.request.get(`/api/posts?postId=${post!.id}`);
      expect(r.status(), await r.text()).toBe(200);
      const body = await r.json();
      const one = (body.post ?? body.posts?.[0]) as { group_scorecard: { group_post: { title: string }; golf_data: { course_name: string | null } | null } | null };
      return one.group_scorecard;
    };
    const seen = await cardOnPost(fanCtx);
    expect(seen, 'the post carries its card').not.toBeNull();
    expect(seen?.group_post.title).toBe('Game');
    expect(seen?.golf_data?.course_name ?? null).toBeNull();
    expect(JSON.stringify(seen)).not.toContain('Cedar Glen');
  } finally {
    for (const id of rounds) await admin.from('group_posts').delete().eq('id', id);
    for (const c of [parentCtx, mateCtx, fanCtx, strangerCtx]) await c.close().catch(() => {});
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});

test('"show again on public team pages" waits for the other guardian when both must agree', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(180_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const other = await createQaUser({ displayName: 'Robin Lee', firstName: 'Robin', lastName: 'Lee' });
    ids.push(parent.id, other.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qawait${n}`, ageYears: 13 });
    const { error: grantError } = await admin.rpc('grant_guardian_access', { p_profile: maya, p_new_guardian: other.id, p_actor: parent.id });
    expect(grantError).toBeNull();
    const ctx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    const otherCtx = await browser.newContext({ storageState: (await mintStorageState(other)) as never, baseURL: E2E_BASE_URL });
    const safety = `/api/guardian/athletes/${maya}/safety`;
    const answer = async () => (await publicListingFor(admin, [maya])).get(maya);
    const { error: switchError } = await admin.from('athlete_family_settings').upsert({ profile_id: maya, loosen_needs_both: true }, { onConflict: 'profile_id' });
    expect(switchError, switchError?.message).toBeNull();

    // Hiding is tightening: at once, no wait.
    let res = await ctx.request.patch(safety, { data: { publicListing: 'hidden' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect((await res.json()).waiting).toBeUndefined();
    expect(await answer()).toBe('hidden');

    // Showing again waits: nothing changes until the OTHER guardian agrees.
    res = await ctx.request.patch(safety, { data: { publicListing: 'masked' } });
    expect(res.ok(), await res.text()).toBe(true);
    const waiting = await res.json() as { waiting?: boolean; agreementId?: string };
    expect(waiting.waiting).toBe(true);
    expect(await answer()).toBe('hidden');
    expect((await ctx.request.post(`/api/guardian/control-agreements/${waiting.agreementId}`, { data: { decision: 'agree' } })).status()).toBe(403);
    expect(await answer()).toBe('hidden');
    res = await otherCtx.request.post(`/api/guardian/control-agreements/${waiting.agreementId}`, { data: { decision: 'agree' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await answer()).toBe('shown-masked');

    // "Not yet" leaves her hidden.
    await ctx.request.patch(safety, { data: { publicListing: 'hidden' } });
    res = await otherCtx.request.patch(safety, { data: { publicListing: 'masked' } });
    const second = await res.json() as { waiting?: boolean; agreementId?: string };
    expect(second.waiting).toBe(true);
    res = await ctx.request.post(`/api/guardian/control-agreements/${second.agreementId}`, { data: { decision: 'not_yet' } });
    expect(res.ok(), await res.text()).toBe(true);
    expect(await answer()).toBe('hidden');
    await ctx.close();
    await otherCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
