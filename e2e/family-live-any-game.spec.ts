import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';
import { cleanupEvent, createEvent, goLive, readView, transition } from './helpers/sport-events';

// Live limits are per game, for every sport (Tom, Dec 8 2026; the closing
// phase in docs/specs/family-console.md). A basketball game someone else
// runs, with a managed athlete in the field: while it is live, the athlete
// is left out for a viewer their guardians' setting does not allow. The
// game itself stays as it is. No golf anywhere in this test, on purpose.

test('a live game of any sport: a managed player is only shown to the people their guardians allow', async ({ browser }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  let eventId: string | null = null;
  const open = async (u: { id: string }) => browser.newContext({ storageState: (await mintStorageState(u as never)) as never, baseURL: E2E_BASE_URL });
  const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
  const coach = await createQaUser({ displayName: 'Casey Coach', firstName: 'Casey', lastName: 'Coach' });
  const fan = await createQaUser({ displayName: 'Fran Fan', firstName: 'Fran', lastName: 'Fan' });
  const stranger = await createQaUser({ displayName: 'Sam Stranger', firstName: 'Sam', lastName: 'Stranger' });
  const mate = await createQaUser({ displayName: 'Tia Teammate', firstName: 'Tia', lastName: 'Teammate' });
  ids.push(parent.id, coach.id, fan.id, stranger.id, mate.id);
  const parentCtx = await open(parent);
  const coachCtx = await open(coach);
  const fanCtx = await open(fan);
  const strangerCtx = await open(stranger);
  const mateCtx = await open(mate);
  const anonCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
  try {
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qamaya${n}`, ageYears: 14 });
    await admin.from('follows').insert({ follower_id: fan.id, following_id: maya, status: 'accepted' });

    const today = new Date().toISOString().slice(0, 10);
    const created = await createEvent(coachCtx.request, {
      name: `QA Hoops ${n}`, sport_key: 'basketball', shape: 'game', visibility: 'public', join_mode: 'open', publish: true, host_plays: false,
      round: { scheduled_on: today, course_name: 'QA Gym' },
    } as never);
    eventId = created.event.id;
    // The field: Maya and a teammate, accepted (seeded: the invitation's own rules have their tests).
    const { error: seatError } = await admin.from('sport_event_participants').insert(
      [maya, mate.id].map(profile_id => ({ sport_event_id: eventId, profile_id, role: 'participant', status: 'accepted', playing: true, invited_by: coach.id, accepted_at: new Date().toISOString() }))
    );
    expect(seatError, seatError?.message).toBeNull();
    await goLive(coachCtx.request, eventId, today);

    const sees = async (ctx: typeof coachCtx) => (await readView(ctx.request, eventId!)).participants.some(p => p.profile_id === maya);
    const statLines = async (ctx: typeof coachCtx) => {
      const view = await readView(ctx.request, eventId!);
      const res = await ctx.request.get(`/api/sport-events/${eventId}/rounds/${view.rounds[0].id}/stats`);
      if (!res.ok()) return [] as string[];
      return (((await res.json()).lines ?? []) as Array<{ profile_id: string }>).map(l => l.profile_id);
    };
    const setWatch = async (liveWatch: string) => {
      // Saved as the Safety panel's one writer stores it (the panel's own route is the redesign build's, with its tests):
      // a limit that exists holds whatever build is serving.
      const { error } = await admin.from('athlete_family_settings').upsert({ profile_id: maya, live_watch: liveWatch }, { onConflict: 'profile_id' });
      expect(error, error?.message).toBeNull();
    };

    // Nothing set: today's behaviour, everyone sees the whole field.
    for (const ctx of [strangerCtx, anonCtx, fanCtx]) expect(await sees(ctx)).toBe(true);

    // Fans only: the fan, the guardian, a teammate and the person running it see her; a stranger and a signed-out visitor do not.
    await setWatch('fans');
    expect(await sees(strangerCtx)).toBe(false);
    expect(await sees(anonCtx)).toBe(false);
    expect(await statLines(strangerCtx)).not.toContain(maya);
    expect(await statLines(anonCtx)).not.toContain(maya);
    for (const ctx of [fanCtx, parentCtx, mateCtx, coachCtx]) expect(await sees(ctx)).toBe(true);
    // The game is still there for the stranger, with the teammate in it.
    expect((await readView(strangerCtx.request, eventId)).participants.some(p => p.profile_id === mate.id)).toBe(true);

    // Managers: not the fan either. Nobody: the same, and the guardian still does.
    await setWatch('managers');
    expect(await sees(fanCtx)).toBe(false);
    expect(await sees(parentCtx)).toBe(true);
    await setWatch('nobody');
    expect(await sees(fanCtx)).toBe(false);
    expect(await statLines(fanCtx)).not.toContain(maya);
    for (const ctx of [parentCtx, mateCtx, coachCtx]) expect(await sees(ctx)).toBe(true);

    // The limit is about LIVE: once the game is over she is in the result like everyone.
    await transition(coachCtx.request, eventId, 'completed', { override: true });
    expect(await sees(strangerCtx)).toBe(true);
  } finally {
    await cleanupEvent(coachCtx.request, eventId).catch(() => {});
    for (const c of [parentCtx, coachCtx, fanCtx, strangerCtx, mateCtx, anonCtx]) await c.close().catch(() => {});
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
