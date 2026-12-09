import { describe, it, expect } from 'vitest';
import { askTarget, emergencyFromAnswers, emergencyWindowOpen, rideLine, rideNeedsCard, rideState } from '../rides';

const names: Record<string, string> = { j: 'Jordan', a: 'Alex', g: 'Gran' };
const nameOf = (id: string) => names[id] ?? 'Someone';
const row = (taker: string | null, asked: string | null) => ({ event_id: 'e', profile_id: 'm', taker_id: taker, asked_id: asked });

describe("who's taking them", () => {
  it('taken, asked, open; a taker wins over an ask', () => {
    expect(rideState(null)).toEqual({ kind: 'open' });
    expect(rideState(row(null, 'a'))).toEqual({ kind: 'asked', askedId: 'a' });
    expect(rideState(row('j', 'a'))).toEqual({ kind: 'taken', takerId: 'j' });
  });
  it('the line under an event', () => {
    expect(rideLine(rideState(row('a', null)), 'Maya', 'j', nameOf)).toBe('Alex is taking Maya');
    expect(rideLine(rideState(row('j', null)), 'Maya', 'j', nameOf)).toBe('You are taking Maya');
    expect(rideLine(rideState(row(null, 'a')), 'Maya', 'j', nameOf)).toBe('Asked Alex');
    expect(rideLine(rideState(row(null, 'j')), 'Maya', 'j', nameOf)).toBe('You were asked to take Maya');
    expect(rideLine(rideState(null), 'Maya', 'j', nameOf)).toBe('Who’s taking Maya?');
  });
  it('Ask goes to another manager, the next one when one was already asked', () => {
    const people = [{ id: 'j', firstName: 'Jordan' }, { id: 'a', firstName: 'Alex' }, { id: 'g', firstName: 'Gran' }];
    expect(askTarget(people, 'j', { kind: 'open' })?.id).toBe('a');
    expect(askTarget(people, 'j', { kind: 'asked', askedId: 'a' })?.id).toBe('g');
    expect(askTarget(people.slice(0, 2), 'j', { kind: 'asked', askedId: 'a' })?.id).toBe('a');
    expect(askTarget(people.slice(0, 1), 'j', { kind: 'open' })).toBeNull();
  });
  it('a card only inside 24 hours, before the start, with nobody taking them', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    const h = 3_600_000;
    expect(rideNeedsCard(now + 23 * h, now, { kind: 'open' })).toBe(true);
    expect(rideNeedsCard(now + 23 * h, now, { kind: 'asked', askedId: 'a' })).toBe(true);
    expect(rideNeedsCard(now + 23 * h, now, { kind: 'taken', takerId: 'a' })).toBe(false);
    expect(rideNeedsCard(now + 25 * h, now, { kind: 'open' })).toBe(false);
    expect(rideNeedsCard(now - h, now, { kind: 'open' })).toBe(false);
  });
});

describe('emergency info for coaches', () => {
  const at = (s: string) => Date.parse(`2026-12-04T${s}:00Z`);
  const OLD = '2026-11-01T00:00:00Z';
  it('closed for an event made in the last thirty minutes, or with no readable stamp', () => {
    const s = '2026-12-04T17:00:00Z';
    expect(emergencyWindowOpen(s, null, at('17:00'), '2026-12-04T16:31:00Z')).toBe(false);
    expect(emergencyWindowOpen(s, null, at('17:00'), '2026-12-04T16:30:00Z')).toBe(true);
    expect(emergencyWindowOpen(s, null, at('17:00'), null)).toBe(false);
    expect(emergencyWindowOpen(s, null, at('17:00'), 'nope')).toBe(false);
  });
  it('open one hour before to one hour after', () => {
    const s = '2026-12-04T17:00:00Z';
    const e = '2026-12-04T18:30:00Z';
    expect(emergencyWindowOpen(s, e, at('15:59'), OLD)).toBe(false);
    expect(emergencyWindowOpen(s, e, at('16:00'), OLD)).toBe(true);
    expect(emergencyWindowOpen(s, e, at('19:30'), OLD)).toBe(true);
    expect(emergencyWindowOpen(s, e, at('19:31'), OLD)).toBe(false);
    // An end far away opens no standing window: twelve hours of the event count, then one more.
    expect(emergencyWindowOpen('2026-12-04T10:00:00Z', '2027-12-04T10:00:00Z', Date.parse('2026-12-04T23:00:00Z'), OLD)).toBe(true);
    expect(emergencyWindowOpen('2026-12-04T10:00:00Z', '2027-12-04T10:00:00Z', Date.parse('2026-12-04T23:01:00Z'), OLD)).toBe(false);
    expect(emergencyWindowOpen(s, null, at('20:00'), OLD)).toBe(true);   // no end: two hours long
    expect(emergencyWindowOpen(s, null, at('20:01'), OLD)).toBe(false);
    expect(emergencyWindowOpen(null, null, at('17:00'), OLD)).toBe(false);
  });
  it('reads the contact and the notes, nothing else', () => {
    expect(emergencyFromAnswers({ emergencyContact: { name: ' Jordan Lee ', phone: '555-0100' }, medicalNotes: 'Asthma', other: 'x' }))
      .toEqual({ contactName: 'Jordan Lee', contactPhone: '555-0100', medicalNotes: 'Asthma' });
    expect(emergencyFromAnswers({ medicalNotes: '  ' })).toBeNull();
    expect(emergencyFromAnswers(null)).toBeNull();
  });
});

describe('emergency window after the start was moved (334)', () => {
  it('stays closed for thirty minutes after the start is moved, then opens as usual', async () => {
    const { emergencyWindowOpen } = await import('../rides');
    const now = Date.parse('2026-12-09T15:00:00Z');
    const start = '2026-12-09T15:10:00Z';
    const made = '2026-12-01T10:00:00Z';
    expect(emergencyWindowOpen(start, null, now, made)).toBe(true);
    expect(emergencyWindowOpen(start, null, now, made, null)).toBe(true);
    expect(emergencyWindowOpen(start, null, now, made, '2026-12-09T14:50:00Z')).toBe(false);
    expect(emergencyWindowOpen(start, null, now, made, '2026-12-09T14:29:00Z')).toBe(true);
    expect(emergencyWindowOpen(start, null, now, made, 'nonsense')).toBe(false);
  });
});
