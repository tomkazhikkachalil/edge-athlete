import { describe, expect, it } from 'vitest';
import { captionHints, hintKinds, hintRuns } from '../hints';
import { recordArea, recordCsv, recordFileName } from '../record';
import { golfBestThisWeek, heightLabel, isShareDays, liveShare, recapStats, recapWorthShowing, SHARE_TOKEN_RE, shareExpiry, shareRowLabel, shareState } from '../share-card';

const facts = { firstName: 'Maya', lastName: 'Lee', school: 'Pine Hills High' };

describe('review hints (text only)', () => {
  it('spots a full name once, not also as a last name', () => {
    const hints = captionHints('Great day for Maya Lee!', facts);
    expect(hints.map(h => h.kind)).toEqual(['full_name']);
    expect('Great day for Maya Lee!'.slice(hints[0].start, hints[0].end)).toBe('Maya Lee');
  });
  it('spots a last name, a school, an address, a phone number and an email', () => {
    const text = 'Team Lee at pine hills high, 42 Maple Street. Call 555-010-0100 or me@example.com';
    expect(hintKinds(captionHints(text, facts))).toEqual(['last_name', 'school', 'address', 'phone', 'email']);
  });
  it('does not fire inside other words, on the first name alone, or on nothing', () => {
    expect(captionHints('Fleeting sleep, Maya scored 3', facts)).toEqual([]);
    expect(captionHints('Shot 42 today, 9 holes', facts)).toEqual([]);
    expect(captionHints('', facts)).toEqual([]);
    expect(captionHints('Go Li!', { firstName: 'Bo', lastName: 'Li' })).toEqual([]); // too short to be a hint
  });
  it('treats names as text, never as a pattern', () => {
    expect(captionHints('a.b+c', { firstName: 'x', lastName: '.*+' })).toEqual([]);
  });
  it('cuts the text into runs for Show', () => {
    const text = 'Maya Lee at Pine Hills High';
    const hints = captionHints(text, facts);
    expect(hintRuns(text, hints, 'school')).toEqual([{ text: 'Maya Lee at ', marked: false }, { text: 'Pine Hills High', marked: true }]);
    expect(hintRuns(text, hints, null).map(r => r.text).join('')).toBe(text);
  });
});

describe('the share card link', () => {
  const now = Date.parse('2026-12-04T12:00:00Z');
  it('lasts 7, 30 or 90 days and nothing else', () => {
    expect([7, 30, 90, 1, 365, '30', null].map(isShareDays)).toEqual([true, true, true, false, false, false, false]);
    expect(shareExpiry(now, 7)).toBe('2026-12-11T12:00:00.000Z');
  });
  it('is on until it expires or is turned off', () => {
    expect(shareState({ expires_at: '2026-12-05T00:00:00Z', revoked_at: null }, now)).toBe('on');
    expect(shareState({ expires_at: '2026-12-04T11:59:59Z', revoked_at: null }, now)).toBe('expired');
    expect(shareState({ expires_at: '2027-01-01T00:00:00Z', revoked_at: '2026-12-01T00:00:00Z' }, now)).toBe('off');
    expect(shareState(null, now)).toBe('off');
  });
  it('one link at a time: the newest that is on', () => {
    const rows = [
      { created_at: '2026-12-01T00:00:00Z', expires_at: '2026-12-30T00:00:00Z', revoked_at: null },
      { created_at: '2026-12-03T00:00:00Z', expires_at: '2026-12-03T12:00:00Z', revoked_at: null },
    ];
    expect(liveShare(rows, now)).toBe(rows[0]);
    expect(liveShare([], now)).toBeNull();
    expect(shareRowLabel(null, now)).toBe('Share card');
    expect(shareRowLabel(rows[0], now)).toMatch(/^Card link until /);
  });
  it('takes only a 32-byte token', () => {
    expect(SHARE_TOKEN_RE.test('a'.repeat(43))).toBe(true);
    expect(SHARE_TOKEN_RE.test('a'.repeat(42))).toBe(false);
    expect(SHARE_TOKEN_RE.test(`${'a'.repeat(42)}/`)).toBe(false);
  });
  it('writes a height both ways, or not at all', () => {
    expect(heightLabel(178)).toBe(`5'10" (178 cm)`);
    expect(heightLabel(0)).toBeNull();
    expect(heightLabel(null)).toBeNull();
  });
});

describe('the weekly recap', () => {
  it('makes no card for an empty week', () => {
    expect(recapWorthShowing({ activities: 0, bests: 0, posts: 0 })).toBe(false);
    expect(recapWorthShowing({ activities: 0, bests: 0, posts: 1 })).toBe(true);
    expect(recapStats({ activities: 1, bests: 2, posts: 0 }).map(s => s.label)).toEqual(['Activity', 'New bests', 'Posts']);
  });
  it('a golf best is an 18-hole round lower than every earlier one', () => {
    const before = [{ date: '2026-11-01', gross_score: 90, holes: 18 }, { date: '2026-11-10', gross_score: 88, holes: 18 }];
    expect(golfBestThisWeek([...before, { date: '2026-12-01', gross_score: 86, holes: 18 }], '2026-11-27')).toBe(true);
    expect(golfBestThisWeek([...before, { date: '2026-12-01', gross_score: 88, holes: 18 }], '2026-11-27')).toBe(false);
    expect(golfBestThisWeek([...before, { date: '2026-12-01', gross_score: 40, holes: 9 }], '2026-11-27')).toBe(false); // nine holes never beat eighteen
    expect(golfBestThisWeek([{ date: '2026-12-01', gross_score: 80, holes: 18 }], '2026-11-27')).toBe(false); // a first round is a baseline
  });
});

describe('the family record', () => {
  it('names an area for every kind', () => {
    expect(['post_approved', 'controls_changed', 'manager_added', 'locked', 'ride_taken', 'emergency_viewed', 'emergency_changed', 'share_card_made', 'record_exported', 'something_new'].map(recordArea))
      .toEqual(['Approvals', 'Controls', 'Managers', 'Safety', 'Schedule', 'Emergency info', 'Schedule', 'Recruiting', 'Managers', 'Other']);
  });
  it('writes newest first, escapes cells, and never lets a cell run as a formula', () => {
    const csv = recordCsv([
      { at: '2026-12-01T10:00:00Z', area: 'Approvals', who: 'Jordan', what: 'Jordan approved a post' },
      { at: '2026-12-03T10:00:00Z', area: 'Emergency info', who: '=HYPERLINK("x")', what: 'viewed, at "Practice"' },
    ], false);
    expect(csv.split('\r\n')).toEqual([
      'When (UTC),Area,Who,What',
      `2026-12-03T10:00:00Z,Emergency info,"'=HYPERLINK(""x"")","viewed, at ""Practice"""`,
      '2026-12-01T10:00:00Z,Approvals,Jordan,Jordan approved a post',
      '',
    ]);
    expect(recordCsv([], true)).toContain('newest');
  });
  it('names the file', () => {
    expect(recordFileName('Maya', '2026-12-04')).toBe('family-record-maya-2026-12-04.csv');
    expect(recordFileName('../x', '2026-12-04')).toBe('family-record-x-2026-12-04.csv');
    expect(recordFileName('', '2026-12-04')).toBe('family-record-athlete-2026-12-04.csv');
  });
});
