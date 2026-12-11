import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { resolveActingProfile } from '../guardian-gate';
import { resolveProfileAction } from '../profile-roles';
import { audienceFor } from '../activities/visibility';

// The activity page by family seat (Tom, Dec 11 2026): the seat's authority decides on the
// server. A full guardian is the owner's side and every write lands on the child's row; a
// view-only seat is a viewer and every write route refuses it. e2e: activity-guardian.spec.ts.

// The gate reads the flag lazily, at call time (see guardian-gate.test.ts).
process.env.NEXT_PUBLIC_FEATURE_GUARDIAN_PROFILES = '1';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('the activity page by family seat', () => {
  it('only the athlete or a full guardian is the owner\'s side; every other seat is a viewer', () => {
    const access = read('src/lib/activities/read-server.ts');
    expect(access).toContain("if (viewerId === profileId || role === 'guardian') return { ok: true, audience: 'owner' };");
    // Anything past that line is a viewer, whatever the seat.
    expect(access).toContain('audienceFor({ isSelfOrGuardian: false,');
    expect(audienceFor({ isSelfOrGuardian: false, profileSupervised: true })).not.toBe('owner');
    expect(audienceFor({ isSelfOrGuardian: false, profileSupervised: false })).not.toBe('owner');
    // The screen draws the controls from the server's answer alone.
    expect(read('src/lib/activities/visibility.ts')).toMatch(/owner: audience === 'owner' \?/);
    expect(read('src/components/activities/ActivityScreen.tsx')).toContain('{a.owner && <OwnerControls');
  });

  it('edit, hide and delete need the owner\'s side and write the activity\'s own profile', () => {
    const route = read('src/app/api/activities/[id]/route.ts');
    expect(route.match(/if \(!read\.ok \|\| read\.audience !== 'owner'\) return notFound\(\);/g)).toHaveLength(2);
    expect(route).toContain(".eq('profile_id', read.row.profile_id)");
    expect(route).not.toMatch(/profile_id: user\.id|eq\('profile_id', user\.id\)/);
  });

  it('a photo is added, edited or removed as the named athlete, by a full guardian only', async () => {
    for (const file of ['src/app/api/activities/[id]/media/route.ts', 'src/app/api/activities/[id]/media/[mediaId]/route.ts']) {
      const route = read(file);
      expect(route, file).toContain('resolveActingProfile(');
      expect(route, file).toContain("read.audience !== 'owner' || read.row.profile_id !== gate.actorId");
    }
    const io = (role: string | null, consent = 'approved') => ({ getRole: async () => role, getConsent: async () => consent }) as never;
    expect(await resolveActingProfile('g', 'kid', 'no', io('guardian'))).toEqual({ ok: true, actorId: 'kid', actingAs: true });
    for (const role of ['viewer', 'supervised', null]) {
      expect(await resolveActingProfile('g', 'kid', 'no', io(role))).toMatchObject({ ok: false, status: 403 });
    }
    // Naming nobody is acting as oneself: the route then finds the activity is not the caller's.
    expect(await resolveActingProfile('g', null, 'no', io('viewer'))).toEqual({ ok: true, actorId: 'g', actingAs: false });
  });

  it('the feed switch and a post\'s content: a full guardian may, a view-only seat may not', () => {
    expect(resolveProfileAction('guardian', 'write_content')).toBe(true);
    expect(resolveProfileAction('viewer', 'write_content')).toBe(false);
    expect(resolveProfileAction(null, 'write_content')).toBe(false);
    expect(read('src/app/api/posts/route.ts')).toContain("resolveProfileAction(await getProfileRole(userId, ownerId), 'write_content')");
  });
});
