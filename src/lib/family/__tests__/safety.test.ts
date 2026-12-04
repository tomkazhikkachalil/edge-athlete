import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import {
  cleanTime, clockWord, inQuietHours, isClubVerified, isTimeZone, messageWaits, parseQuietHours, parseSnapshot, quietEndsAt, quietLine, unlockNeedsAgreement,
} from '../safety';

const night = { start: '21:00', end: '07:00', tz: 'America/Toronto' };
// Toronto is UTC-5 in December.
const at = (utc: string) => new Date(`2026-12-04T${utc}:00Z`);

describe('quiet hours', () => {
  it('reads a saved window, and refuses a broken one', () => {
    expect(parseQuietHours({ quiet_start: '21:00:00', quiet_end: '07:00:00', quiet_tz: 'America/Toronto' })).toEqual(night);
    expect(parseQuietHours({ quiet_start: '21:00', quiet_end: '21:00', quiet_tz: 'America/Toronto' })).toBeNull();
    expect(parseQuietHours({ quiet_start: '21:00', quiet_end: '07:00', quiet_tz: 'Mars/Base' })).toBeNull();
    expect(parseQuietHours({ quiet_start: null, quiet_end: null, quiet_tz: null })).toBeNull();
    expect(parseQuietHours(null)).toBeNull();
    expect(cleanTime('25:00')).toBeNull();
    expect(isTimeZone('Europe/London')).toBe(true);
  });
  it('a window across midnight, in the athlete\'s zone', () => {
    expect(inQuietHours(night, at('03:30'))).toBe(true);   // 22:30 Toronto
    expect(inQuietHours(night, at('10:00'))).toBe(true);   // 05:00
    expect(inQuietHours(night, at('12:00'))).toBe(false);  // 07:00: over
    expect(inQuietHours(night, at('01:59'))).toBe(false);  // 20:59
    expect(inQuietHours(night, at('02:00'))).toBe(true);   // 21:00: starts
    expect(inQuietHours({ start: '09:00', end: '15:00', tz: 'America/Toronto' }, at('17:00'))).toBe(true); // noon
    expect(inQuietHours(null, at('03:30'))).toBe(false);
  });
  it('ends at the window\'s end', () => {
    expect(quietEndsAt(night, at('03:30'))?.toISOString()).toBe('2026-12-04T12:00:00.000Z');
    expect(quietEndsAt(night, at('11:59'))?.toISOString()).toBe('2026-12-04T12:00:00.000Z');
    expect(quietEndsAt(night, at('15:00'))).toBeNull();
  });
  it('a message waits for a managed athlete, never one from their guardian', () => {
    const base = { quiet: night, now: at('03:30'), senderIsGuardian: false, recipientSupervised: true };
    expect(messageWaits(base)?.toISOString()).toBe('2026-12-04T12:00:00.000Z');
    expect(messageWaits({ ...base, senderIsGuardian: true })).toBeNull();
    expect(messageWaits({ ...base, recipientSupervised: false })).toBeNull();
    expect(messageWaits({ ...base, now: at('15:00') })).toBeNull();
    expect(messageWaits({ ...base, quiet: null })).toBeNull();
  });
  it('the words', () => {
    expect([clockWord('21:00'), clockWord('07:30'), clockWord('00:00'), clockWord('12:00')]).toEqual(['9 pm', '7:30 am', '12 am', '12 pm']);
    expect(quietLine(night, true)).toBe('Quiet hours start at 9 pm');
    expect(quietLine(night, false)).toBe('9 pm to 7 am');
    expect(quietLine(null, false)).toBe('Off');
  });
});

describe('club-verified adults', () => {
  const now = at('15:00');
  const roster = [{ org_id: 'club', kind: 'roster', role: 'member', status: 'active' }];
  it('staff at a club whose roster the athlete is on', () => {
    expect(isClubVerified([{ org_id: 'club', kind: 'staff', role: 'staff', status: 'active' }], roster, now)).toBe(true);
    expect(isClubVerified([{ org_id: 'club', kind: 'follow', role: 'manager', status: 'active' }], roster, now)).toBe(true);
    expect(isClubVerified([{ org_id: 'club', kind: 'follow', role: 'owner', status: 'active' }], [{ org_id: 'club', kind: 'roster', role: 'member', status: 'placed' }], now)).toBe(true);
  });
  it('not another club, a follower, a pending or expired seat, or an athlete only invited', () => {
    expect(isClubVerified([{ org_id: 'other', kind: 'staff', role: 'staff', status: 'active' }], roster, now)).toBe(false);
    expect(isClubVerified([{ org_id: 'club', kind: 'follow', role: 'member', status: 'active' }], roster, now)).toBe(false);
    expect(isClubVerified([{ org_id: 'club', kind: 'staff', role: 'staff', status: 'pending' }], roster, now)).toBe(false);
    expect(isClubVerified([{ org_id: 'club', kind: 'staff', role: 'staff', status: 'active', expires_at: '2026-12-01T00:00:00Z' }], roster, now)).toBe(false);
    expect(isClubVerified([{ org_id: 'club', kind: 'staff', role: 'staff', status: 'active' }], [{ org_id: 'club', kind: 'roster', role: 'member', status: 'pending' }], now)).toBe(false);
    expect(isClubVerified([{ org_id: 'club', kind: 'staff', role: 'staff', status: 'active' }], [{ org_id: 'club', kind: 'follow', role: 'member', status: 'active' }], now)).toBe(false);
  });
});

describe('lock now', () => {
  it('keeps what to put back, and unlocking follows the agreement switch', () => {
    expect(parseSnapshot({ visibility: 'public', messaging_permission: 'fans_only', extra: 1 })).toEqual({ visibility: 'public', messaging_permission: 'fans_only' });
    expect(parseSnapshot(null)).toEqual({ visibility: null, messaging_permission: null });
    expect(unlockNeedsAgreement({ switchOn: true, guardianCount: 2 })).toBe(true);
    expect(unlockNeedsAgreement({ switchOn: true, guardianCount: 1 })).toBe(false);
    expect(unlockNeedsAgreement({ switchOn: false, guardianCount: 2 })).toBe(false);
  });
});

describe('migration 328', () => {
  it('never filters with NOT (quiet_for = ...): that is NULL for an ordinary message and drops it', () => {
    const sql = readFileSync('database/migrations/328_family_safety.sql', 'utf8').replace(/^\s*--.*$/gm, '');
    expect(sql).not.toMatch(/NOT \([^)]*quiet_for/);
    expect(sql.match(/quiet_for IS NULL OR/g)?.length).toBe(4);
  });
});
