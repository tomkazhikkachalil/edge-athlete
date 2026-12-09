import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// Every family route refuses everyone who is not this athlete's guardian
// (the bullet-proof round, PR 4). One table: each door is tried by someone
// signed out, a stranger, the athlete themselves and a helper with no
// abilities. A refusal is 401, 403 or 404, never a 2xx and never a 500, and
// afterwards nothing about the athlete has changed. Runs in any build (with
// the redesign's switch off its routes answer 404, which is a refusal too).

type Method = 'get' | 'post' | 'patch' | 'delete';
interface Door { method: Method; path: string; data?: unknown; guardianOnly?: boolean; athleteReads?: boolean }

const ZERO = '00000000-0000-4000-8000-000000000000';

function doors(maya: string): Door[] {
  const a = `/api/guardian/athletes/${maya}`;
  return [
    // Reads of the athlete's private state.
    // The athlete may read their OWN settings and recap (settings about them,
    // no note, no contact details): everyone else is refused.
    { method: 'get', path: `${a}/safety`, athleteReads: true },
    { method: 'get', path: `${a}/controls`, athleteReads: true },
    { method: 'get', path: `${a}/consent` },
    { method: 'get', path: `${a}/contacts` },
    { method: 'get', path: `${a}/guardians` },
    { method: 'get', path: `${a}/managers` },
    { method: 'get', path: `${a}/recap`, athleteReads: true },
    { method: 'get', path: `${a}/rides?eventIds=${ZERO}` },
    { method: 'get', path: `${a}/share-card` },
    { method: 'get', path: `/api/guardian/audit?profileId=${maya}` },
    { method: 'get', path: `/api/guardian/blocks?profileId=${maya}` },
    // Writes. Bodies are well-formed so the answer is about WHO, not shape.
    { method: 'patch', path: a, data: { safety: { visibility: 'public' } }, guardianOnly: true },
    { method: 'delete', path: a, data: { confirm: true }, guardianOnly: true },
    { method: 'patch', path: `${a}/safety`, data: { quiet: null }, guardianOnly: true },
    { method: 'post', path: `${a}/safety`, data: { action: 'lock' }, guardianOnly: true },
    { method: 'post', path: `${a}/safety`, data: { action: 'unlock' }, guardianOnly: true },
    { method: 'patch', path: `${a}/controls`, data: { controls: { posts: 'their_own' } }, guardianOnly: true },
    { method: 'post', path: `${a}/consent`, data: { granted: true }, guardianOnly: true },
    { method: 'post', path: `${a}/credentials`, data: { mode: 'pin', secret: '135790' }, guardianOnly: true },
    { method: 'post', path: `${a}/contacts`, data: { profileId: ZERO, decision: 'allow' }, guardianOnly: true },
    { method: 'post', path: `${a}/guardians`, data: { email: 'someone@example.com' }, guardianOnly: true },
    { method: 'delete', path: `${a}/guardians`, data: { userId: ZERO }, guardianOnly: true },
    { method: 'patch', path: `${a}/managers`, data: { loosenNeedsBoth: false }, guardianOnly: true },
    { method: 'post', path: `${a}/record`, data: {}, guardianOnly: true },
    { method: 'post', path: `${a}/share-card`, data: { days: 7 }, guardianOnly: true },
    { method: 'delete', path: `${a}/share-card`, guardianOnly: true },
    { method: 'post', path: `${a}/rides`, data: { eventId: ZERO, action: 'take' }, guardianOnly: true },
    { method: 'post', path: `${a}/cochats/${ZERO}`, data: { decision: 'join' }, guardianOnly: true },
    { method: 'post', path: '/api/guardian/age-preset', data: { transferId: ZERO, decision: 'apply' }, guardianOnly: true },
    { method: 'post', path: '/api/guardian/blocks', data: { profileId: maya, blockedId: ZERO }, guardianOnly: true },
    { method: 'post', path: '/api/guardian/household/apply', data: { profileIds: [maya], safety: { visibility: 'public' } }, guardianOnly: true },
  ];
}

test('family routes refuse the signed-out, a stranger, the athlete and a helper with no abilities; nothing changes', { tag: '@smoke' }, async ({ browser }) => {
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const stranger = await createQaUser({ displayName: 'Sam Stranger', firstName: 'Sam', lastName: 'Stranger' });
    const helper = await createQaUser({ displayName: 'Gran Lee', firstName: 'Gran', lastName: 'Lee' });
    ids.push(parent.id, stranger.id, helper.id);
    const maya = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle: `qakid${n}`, ageYears: 13 });
    // A helper seat with NO abilities (a view-only row a guardian gave).
    const { error: seatError } = await admin.from('profile_access').insert({ user_id: helper.id, profile_id: maya, role: 'viewer', granted_by: parent.id });
    expect(seatError, seatError?.message).toBeNull();

    const ctxOf = async (u: typeof parent) => browser.newContext({ storageState: (await mintStorageState(u)) as never, baseURL: E2E_BASE_URL });
    const parentCtx = await ctxOf(parent);
    const pin = await parentCtx.request.post(`/api/guardian/athletes/${maya}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(pin.ok(), await pin.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    const login = await childCtx.request.post('/api/auth/username-login', { data: { username: `qakid${n}`, secret: '482915' } });
    expect(login.ok(), await login.text()).toBe(true);
    const outCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL: E2E_BASE_URL });
    const strangerCtx = await ctxOf(stranger);
    const helperCtx = await ctxOf(helper);

    const snapshot = async () => {
      const [{ data: p }, { data: locks }, { data: access }, { data: controls }, { data: cards }] = await Promise.all([
        admin.from('profiles').select('visibility, messaging_permission, comment_moderation, supervision_state').eq('id', maya).single(),
        admin.from('athlete_locks').select('profile_id').eq('profile_id', maya),
        admin.from('profile_access').select('user_id, role, can_schedule, can_approvals, can_chats').eq('profile_id', maya).order('user_id'),
        admin.from('athlete_controls').select('*').eq('profile_id', maya),
        admin.from('athlete_share_cards').select('id').eq('profile_id', maya),
      ]);
      return JSON.stringify({ p, locks, access, controls, cards });
    };
    const before = await snapshot();

    const actors = [
      { name: 'signed out', ctx: outCtx, all: true },
      { name: 'a stranger', ctx: strangerCtx, all: true },
      { name: 'the athlete', ctx: childCtx, all: true, athlete: true },
      // A helper may read what a view-only seat reads; every guardian-only write is refused.
      { name: 'a helper with no abilities', ctx: helperCtx, all: false },
    ];
    const wrong: string[] = [];
    for (const actor of actors) {
      for (const door of doors(maya)) {
        if (!actor.all && !door.guardianOnly) continue;
        if ('athlete' in actor && door.athleteReads) continue;
        const res = await actor.ctx.request[door.method](door.path, door.data === undefined ? {} : { data: door.data });
        if (![401, 403, 404].includes(res.status())) {
          wrong.push(`${actor.name}: ${door.method.toUpperCase()} ${door.path.replace(maya, ':id')} → ${res.status()} ${(await res.text()).slice(0, 120)}`);
        }
      }
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
    expect(await snapshot(), 'a refused request changed the athlete').toBe(before);
    // And the athlete still exists, still managed.
    expect((await admin.from('profiles').select('supervision_state').eq('id', maya).single()).data?.supervision_state).toBe('supervised');

    for (const c of [parentCtx, childCtx, outCtx, strangerCtx, helperCtx]) await c.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
