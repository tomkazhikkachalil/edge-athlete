// Family console, the closing phase (docs/specs/family-console.md, "Where the
// family console meets public sites"): how a managed athlete appears on a
// PUBLIC org page (a roster, standings, a leaderboard). Pure rules, no
// imports. Stored NULL is today's behaviour: shown with their name masked.
//
// The website builder calls `publicListingFor` (public-listing-server.ts)
// for the profiles it is about to render and leaves out every `hidden` one.
// Nothing on public pages reads this yet: the builder is being upgraded and
// wires it in then.

export type PublicListing = 'masked' | 'hidden';
/** What the builder is told for one profile. */
export type PublicListingAnswer = 'shown-masked' | 'hidden';

export const PUBLIC_LISTING: readonly PublicListing[] = ['masked', 'hidden'];
export const PUBLIC_LISTING_LABEL: Record<PublicListing, string> = { masked: 'Initials only', hidden: 'Not shown' };
export const PUBLIC_LISTING_LINE: Record<PublicListing, string> = {
  masked: 'On a club or league\'s public pages they appear with their first name and last initial',
  hidden: 'They are left off a club or league\'s public pages',
};

export function isPublicListing(v: unknown): v is PublicListing {
  return v === 'masked' || v === 'hidden';
}
export function publicListingOf(stored: unknown): PublicListing {
  return stored === 'hidden' ? 'hidden' : 'masked';
}
export const storedPublicListing = (l: PublicListing) => (l === 'masked' ? null : l);

/** The answer for one profile. A lock stops everything public (Tom, Dec 8 2026). */
export function publicListingAnswer(input: { setting: PublicListing; locked: boolean }): PublicListingAnswer {
  return input.locked || input.setting === 'hidden' ? 'hidden' : 'shown-masked';
}

/** Showing them again is a loosening (it waits for the other guardian when "both must agree" is on). */
export function loosensPublicListing(from: PublicListing, to: PublicListing): boolean {
  return from === 'hidden' && to === 'masked';
}
