// Family console, Phase 3 (docs/specs/family-console.md): co-posting.
// A guardian posts WITH an athlete, never as them. Pure rules, no imports.

/** posts.status while a guardian's co-post waits for the athlete (324). */
export const COPOST_PENDING = 'pending_athlete_ok';

/** Statuses of a post nobody but its people may see yet: no tag rows, no
 *  sport declared, no stat line counted until it is published. */
export function isHeldStatus(status: string | null | undefined): boolean {
  return status === 'pending_approval' || status === COPOST_PENDING;
}

/** "[Athlete] OKs it first": only an athlete who can sign in can answer, so
 *  without a login the switch is not shown and the post goes straight up. */
export function okSwitch(hasLogin: boolean): { shown: boolean; defaultOn: boolean } {
  return { shown: hasLogin, defaultOn: hasLogin };
}

/** Does this create wait for the athlete? Only a guardian's post for an
 *  athlete, only when asked, only when the athlete can answer. */
export function waitsForAthlete(input: { actingAs: boolean; askedFirst: boolean; hasLogin: boolean }): boolean {
  return input.actingAs && input.askedFirst && input.hasLogin;
}

/** Only the athlete themselves answers, and only while it waits. */
export function mayAnswerCoPost(input: { sessionUserId: string; postProfileId: string; status: string | null }): boolean {
  return input.sessionUserId === input.postProfileId && input.status === COPOST_PENDING;
}

/** A post a guardian made on the athlete's profile carries both names. */
export function isCoPost(post: { profileId: string; createdById: string | null | undefined }): boolean {
  return !!post.createdById && post.createdById !== post.profileId;
}

export function firstNameOf(person: { first_name?: string | null; full_name?: string | null } | null | undefined, fallback: string): string {
  const first = person?.first_name?.trim() || person?.full_name?.trim().split(/\s+/)[0];
  return first || fallback;
}

/** The line under the athlete's name: "with Jordan · Guardian". */
export function coPostByline(guardianFirstName: string): string {
  return `with ${guardianFirstName} · Guardian`;
}

/** The composer's slide label. */
export function slideLabel(athleteFirstName: string, athleteOkFirst: boolean): string {
  return athleteOkFirst ? `Slide to send to ${athleteFirstName}` : 'Slide to post';
}

/** "Managed with Jordan", "Managed with Jordan and Alex". */
export function managedWithLine(guardianFirstNames: string[]): string | null {
  const names = guardianFirstNames.filter(Boolean);
  if (names.length === 0) return null;
  if (names.length === 1) return `Managed with ${names[0]}`;
  if (names.length === 2) return `Managed with ${names[0]} and ${names[1]}`;
  return `Managed with ${names[0]}, ${names[1]} and ${names.length - 2} more`;
}
