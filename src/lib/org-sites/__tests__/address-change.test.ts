import { describe, expect, it } from 'vitest';
import { ADDRESS_HELD_MAX, ADDRESS_RESERVED_MONTHS, canLeaveAnother, isHeld, oldAddressBlocks, reservedUntil, type OldAddressRow } from '../address-change';

const now = new Date('2026-12-19T15:00:00Z');
const row = (subdomain: string, site: string, until: string): OldAddressRow => ({ subdomain, site_id: site, reserved_until: until });

describe('an old address', () => {
  it('is kept for twelve months', () => {
    expect(ADDRESS_RESERVED_MONTHS).toBe(12);
    expect(reservedUntil(now).toISOString()).toBe('2027-12-19T15:00:00.000Z');
  });

  it('is held until that moment, and not after', () => {
    expect(isHeld({ reserved_until: '2027-12-19T15:00:00Z' }, now)).toBe(true);
    expect(isHeld({ reserved_until: '2026-12-19T15:00:00Z' }, now)).toBe(false);
    expect(isHeld({ reserved_until: 'not a date' }, now)).toBe(false);
  });

  it('is closed to another site while held, and open to the site that left it', () => {
    const held = row('maple-hollow', 'site-a', '2027-06-01T00:00:00Z');
    expect(oldAddressBlocks(held, 'site-b', now)).toBe(true);
    expect(oldAddressBlocks(held, null, now)).toBe(true);
    expect(oldAddressBlocks(held, 'site-a', now)).toBe(false);
  });

  it('opens to everybody once the twelve months are over', () => {
    const over = row('maple-hollow', 'site-a', '2026-01-01T00:00:00Z');
    expect(oldAddressBlocks(over, 'site-b', now)).toBe(false);
    expect(oldAddressBlocks(null, 'site-b', now)).toBe(false);
  });
});

describe('how many old addresses a site keeps', () => {
  const three = [row('a-one', 's', '2027-01-01T00:00:00Z'), row('a-two', 's', '2027-02-01T00:00:00Z'), row('a-three', 's', '2027-03-01T00:00:00Z')];

  it('is three at a time', () => {
    expect(ADDRESS_HELD_MAX).toBe(3);
    expect(canLeaveAnother(three.slice(0, 2), 'a-new', now)).toBe(true);
    expect(canLeaveAnother(three, 'a-new', now)).toBe(false);
  });

  it('does not count the one the site is going back to, or one that has run out', () => {
    expect(canLeaveAnother(three, 'a-two', now)).toBe(true);
    expect(canLeaveAnother([...three.slice(0, 2), row('a-old', 's', '2026-01-01T00:00:00Z')], 'a-new', now)).toBe(true);
  });
});
