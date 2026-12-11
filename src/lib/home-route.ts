/**
 * Where `/` sends a signed-in account that has a profile (Dec 11 2026).
 * Zero imports: a pure rule, pinned by home-route.test.ts.
 *
 * `null` means WAIT. The profile `/` holds first may be the device's
 * remembered copy (Phase 2b), painted before the network answers. Every
 * answer here but one is safe to take from that copy: `onboarded_at` is
 * stamped once and never cleared, so a copy that says "onboarded" is right.
 * A copy that says "not onboarded" may simply be old (taken before the first
 * run finished), and acting on it sent an onboarded account back to its
 * first-run door. So a first-run answer waits for the fresh read.
 */

export interface HomeRouteProfile {
  user_type?: string | null;
  onboarded_at?: string | null;
  supervision_state?: string | null;
}

export function homeRoute(profile: HomeRouteProfile, profileChecked: boolean): string | null {
  const onboarded = !!profile.onboarded_at;

  // Scouts (mig 182) live in the scouting area whatever the stamp says.
  if (profile.user_type === 'scout') return '/app/scout';

  // A managed athlete never sees the adult first-run wizard (Dec 8 2026): a
  // guardian set the account up for them.
  const athlete = profile.user_type !== 'parent' && profile.user_type !== 'organizer';
  if (athlete && profile.supervision_state === 'supervised') return '/athlete';

  if (!onboarded && !profileChecked) return null;

  // Parents (097) live in the family console, never the athlete wizard or
  // profile: their first run goes straight to add-athlete.
  if (profile.user_type === 'parent') return onboarded ? '/app/guardian' : '/app/guardian/add-athlete';
  // Organizers (mig 178) never see the athlete wizard: the feed carries their
  // orgs card; a first run with no org goes to the org door.
  if (profile.user_type === 'organizer') return onboarded ? '/feed' : '/club/start';
  return onboarded ? '/athlete' : '/onboarding';
}
