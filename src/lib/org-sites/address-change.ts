// ── Changing a site's web address (Dec 19 2026) — pure rules, zero imports ──
// Tom's website spec (v2, section 5.3): an old address forwards to the new one
// and stays reserved for that club for 12 months. The writer and the reader
// are `address-server.ts`; the table is `org_site_old_addresses` (350).

/** How long a left address is kept for the site that left it. */
export const ADDRESS_RESERVED_MONTHS = 12;

/** How many left addresses one site may hold at a time. Without a ceiling a
 *  site could collect addresses by changing again and again (each one is
 *  closed to everybody else for a year). */
export const ADDRESS_HELD_MAX = 3;

export interface OldAddressRow {
  subdomain: string;
  site_id: string;
  reserved_until: string;
}

/** The moment a left address opens to everybody: the same day, twelve
 *  months on (UTC; a 31st that the month does not have rolls forward). */
export function reservedUntil(now: Date): Date {
  const until = new Date(now.getTime());
  until.setUTCMonth(until.getUTCMonth() + ADDRESS_RESERVED_MONTHS);
  return until;
}

/** Is the address still kept for its old site at `now`? */
export function isHeld(row: Pick<OldAddressRow, 'reserved_until'>, now: Date): boolean {
  const until = Date.parse(row.reserved_until);
  return Number.isFinite(until) && until > now.getTime();
}

/** May `siteId` (null = an organization with no site yet) take an address
 *  that has an old-address row? Its own old address: always (going back is
 *  allowed). Somebody else's: only once the twelve months are over. */
export function oldAddressBlocks(row: OldAddressRow | null, siteId: string | null, now: Date): boolean {
  if (!row) return false;
  if (siteId !== null && row.site_id === siteId) return false;
  return isHeld(row, now);
}

/** May the site leave one more address behind? `rows` are its own old
 *  addresses; going back to one of them frees that row, so it is not counted. */
export function canLeaveAnother(rows: readonly OldAddressRow[], goingTo: string, now: Date): boolean {
  const held = rows.filter(r => r.subdomain !== goingTo && isHeld(r, now));
  return held.length < ADDRESS_HELD_MAX;
}
