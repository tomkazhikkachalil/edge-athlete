/**
 * Who sees an athlete's age (Tom, Dec 10 2026). Pure.
 *
 * A visitor sees the age as a NUMBER, worked out on the server. The date of
 * birth itself leaves the server only for the owner's side (the athlete and
 * their guardians). On a supervised (child) profile a visitor sees no age
 * unless a guardian turned it on in the family console's Controls
 * (`guardian_profile_switches.show_age`, migration 339; off by default).
 *
 * Whether the visitor may see the profile at all is the caller's question
 * (the profile privacy setting): this rule only runs for a permitted viewer.
 */

import { ageInYears } from '../family/controls';

export interface AgeFacts {
  /** profiles.dob, or the legacy profiles.birthday when dob is empty. */
  dob: string | null | undefined;
  /** profiles.supervision_state is 'supervised'. */
  supervised: boolean;
  /** The guardian's switch as stored: only a saved `true` shows. */
  guardianShowsAge: boolean;
}

/** The age in whole years this viewer may see, or null. */
export function ageForViewer(facts: AgeFacts, isOwnerSide: boolean, today: Date): number | null {
  const age = ageInYears(facts.dob ?? null, today);
  if (age === null) return null;
  if (isOwnerSide) return age;
  if (facts.supervised && !facts.guardianShowsAge) return null;
  return age;
}

/** The date of birth to work from: `dob` is what Edit Profile saves, `birthday` the legacy column. */
export function dobOf(profile: { dob?: string | null; birthday?: string | null } | null | undefined): string | null {
  return profile?.dob || profile?.birthday || null;
}

/** The guardian's switch in the family safety feed (`safety_settings_audit.field`, 339); its values are 'on' | 'off'. */
export const SHOW_AGE_AUDIT_FIELD = 'show_age';
