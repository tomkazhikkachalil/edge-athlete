import { createClient } from '@supabase/supabase-js';
import { test, expect, request as pwRequest } from './helpers/test';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState, requireEnv } from './helpers/qa-user';
import { seedTraining } from './helpers/training-seed';

// Training tab redesign, Task F2 (migration 346, Dec 16 2026): the workout and body tables are server
// only. A PUBLIC athlete's rows were readable straight from the database by anyone holding the public
// key, whatever the Training privacy switches said. This spec asks the database itself, the way a
// stranger with the public key would: as nobody, as a signed-in visitor, and as the athlete. Every
// one is refused; the app's own routes still answer.

const TABLES = ['workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals'] as const;

test('the workout and body tables answer no browser role: anonymous, a visitor and the athlete are refused; the app still serves them', async () => {
  test.setTimeout(240_000);
  const admin = adminClient();
  const { url, anonKey } = requireEnv();
  const owner = await createQaUser({ displayName: 'Maya Direct', firstName: 'Maya', lastName: 'Direct' });
  const visitor = await createQaUser({ displayName: 'Visitor Vik', firstName: 'Visitor', lastName: 'Vik' });
  const ownerApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: await mintStorageState(owner), extraHTTPHeaders: bypassHeaders() });
  const visitorApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  const direct = () => createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });

  try {
    // The case the gap was about: a public athlete, nothing hidden.
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();
    await seedTraining(ownerApi, { weeks: 2 });

    // The rows exist (the service role reads them).
    for (const table of TABLES) {
      const column = table === 'workout_sessions' || table === 'athlete_vitals' ? 'profile_id' : null;
      const query = admin.from(table).select('id', { count: 'exact', head: true });
      const { count, error } = column ? await query.eq(column, owner.id) : await query;
      expect(error, table).toBeNull();
      expect(count ?? 0, table).toBeGreaterThan(0);
    }

    // Nobody, a visitor, the athlete: each asks the database directly and is refused (42501, permission denied).
    const anonymous = direct();
    const asVisitor = direct();
    expect((await asVisitor.auth.signInWithPassword({ email: visitor.email, password: visitor.password })).error).toBeNull();
    const asOwner = direct();
    expect((await asOwner.auth.signInWithPassword({ email: owner.email, password: owner.password })).error).toBeNull();
    for (const [who, client] of [['anonymous', anonymous], ['visitor', asVisitor], ['athlete', asOwner]] as const) {
      for (const table of TABLES) {
        const { data, error } = await client.from(table).select('*').limit(5);
        expect(error?.code, `${who} reads ${table}`).toBe('42501');
        expect(data, `${who} reads ${table}`).toBeNull();
      }
      // Nor a write.
      const write = await client.from('workout_sessions').update({ title: 'taken' }).eq('profile_id', owner.id);
      expect(write.error?.code, `${who} writes workout_sessions`).toBe('42501');
      const remove = await client.from('athlete_vitals').delete().eq('profile_id', owner.id);
      expect(remove.error?.code, `${who} deletes athlete_vitals`).toBe('42501');
    }

    // The app's own routes still answer: the athlete reads their workouts, a visitor reads the public ones.
    const mine = await ownerApi.get(`/api/workouts?profileId=${owner.id}`);
    expect(mine.status()).toBe(200);
    expect(JSON.stringify(await mine.json())).toContain('Bench Press');
    const theirs = await visitorApi.get(`/api/workouts?profileId=${owner.id}`);
    expect(theirs.status()).toBe(200);
    expect(JSON.stringify(await theirs.json())).toContain('Bench Press');
    const body = await ownerApi.get(`/api/vitals?profileId=${owner.id}`);
    expect(body.status()).toBe(200);
  } finally {
    await ownerApi.dispose();
    await visitorApi.dispose();
    for (const id of [owner.id, visitor.id]) await deleteQaUser(id);
  }
});
