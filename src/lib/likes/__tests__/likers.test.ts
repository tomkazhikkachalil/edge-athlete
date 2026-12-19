import { describe, it, expect } from 'vitest';
import { LIKERS_PAGE, likersPage, parseLikersCursor } from '../likers';

const row = (n: number, profile: unknown = { id: `p${n}`, first_name: 'Sam', last_name: `N${n}`, full_name: null, avatar_url: null, handle: `sam${n}` }) => ({
  profile_id: `p${n}`,
  created_at: new Date(Date.UTC(2026, 11, 18, 12, 0, 60 - n)).toISOString(),
  profile,
});

describe('parseLikersCursor', () => {
  it('reads an ISO time and normalises it', () => {
    expect(parseLikersCursor('2026-12-18T12:00:00+00:00')).toBe('2026-12-18T12:00:00.000Z');
  });
  it('anything else is the first page, never an error', () => {
    expect(parseLikersCursor(null)).toBeNull();
    expect(parseLikersCursor('')).toBeNull();
    expect(parseLikersCursor('not a time')).toBeNull();
    expect(parseLikersCursor('2026-12-18T12:00:00.000Z'.padEnd(60, '0'))).toBeNull();
  });
});

describe('likersPage (who liked a post)', () => {
  it('a short list is one page with no more', () => {
    const page = likersPage([row(1), row(2)]);
    expect(page.people.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(page.next).toBeNull();
  });
  it('exactly a page is still the last page', () => {
    const rows = Array.from({ length: LIKERS_PAGE }, (_, i) => row(i));
    expect(likersPage(rows).next).toBeNull();
  });
  it('one row over the page means more: the cursor is the last SHOWN like', () => {
    const rows = Array.from({ length: 4 }, (_, i) => row(i));
    const page = likersPage(rows, 3);
    expect(page.people).toHaveLength(3);
    expect(page.next).toBe(rows[2].created_at);
  });
  it('reads an embedded profile as an object or a one-item array, and skips a like whose profile is gone', () => {
    const page = likersPage([row(1, [{ id: 'p1', first_name: 'A', handle: '' }]), row(2, null), row(3, { first_name: 'no id' })]);
    expect(page.people).toEqual([{ id: 'p1', first_name: 'A', last_name: null, full_name: null, avatar_url: null, handle: null }]);
  });
});
