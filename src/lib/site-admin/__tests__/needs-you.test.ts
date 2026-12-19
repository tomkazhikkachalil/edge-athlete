import { describe, expect, it } from 'vitest';
import { agoLabel, initialsOf, needsYou, registeredCount } from '../needs-you';

const now = new Date('2026-12-19T18:00:00Z');

describe('needsYou', () => {
  const joins = [{ id: 'j1', name: 'Priya S.', message: 'I play Tuesdays', createdAt: '2026-12-19T17:00:00Z' }];
  const messages = [
    { id: 'm1', kind: 'contact' as const, fields: { name: 'Alex P.', email: 'alex@example.com', message: 'Do you take juniors?' }, createdAt: '2026-12-19T15:00:00Z', readAt: null, archivedAt: null },
    { id: 'm2', kind: 'interest' as const, fields: { name: 'Read Already' }, createdAt: '2026-12-19T17:30:00Z', readAt: '2026-12-19T17:40:00Z', archivedAt: null },
    { id: 'm3', kind: 'contact' as const, fields: { name: 'Archived' }, createdAt: '2026-12-19T17:45:00Z', readAt: null, archivedAt: '2026-12-19T17:50:00Z' },
  ];
  const registrations = [
    { id: 'r1', status: 'registered', createdAt: '2026-12-19T16:00:00Z', athlete: { displayName: 'Sam K.' }, programName: 'Tuesday league' },
    { id: 'r2', status: 'placed', createdAt: '2026-12-19T17:55:00Z', athlete: { displayName: 'Placed Already' } },
    { id: 'r3', status: 'evaluating', createdAt: '2026-12-19T17:56:00Z', athlete: { displayName: 'In Hand' } },
  ];

  it('lists what still waits, newest first', () => {
    const list = needsYou({ joins, messages, registrations });
    expect(list.map(i => i.key)).toEqual(['join:j1', 'registration:r1', 'message:m1']);
  });

  it('leaves out a read or archived message and a registration already in hand', () => {
    const keys = needsYou({ joins: [], messages, registrations }).map(i => i.key);
    expect(keys).not.toContain('message:m2');
    expect(keys).not.toContain('message:m3');
    expect(keys).not.toContain('registration:r2');
    expect(keys).not.toContain('registration:r3');
  });

  it('says who and what, and carries the note', () => {
    const [join, reg, msg] = needsYou({ joins, messages, registrations });
    expect(join).toMatchObject({ type: 'join', name: 'Priya S.', detail: 'Asks to join', note: 'I play Tuesdays' });
    expect(reg).toMatchObject({ type: 'registration', name: 'Sam K.', detail: 'Sign up · Tuesday league' });
    expect(msg).toMatchObject({ type: 'message', name: 'Alex P.', detail: 'Contact', note: 'Do you take juniors?', email: 'alex@example.com' });
  });

  it('treats a list the viewer may not read as absent', () => {
    expect(needsYou({ joins: null, messages: null, registrations: null })).toEqual([]);
    expect(needsYou({ joins, messages: null, registrations: null })).toHaveLength(1);
  });

  it('names a person with no name', () => {
    const [item] = needsYou({ joins: [{ id: 'j2', name: null, handle: 'priya', createdAt: '2026-12-19T17:00:00Z' }], messages: null, registrations: null });
    expect(item.name).toBe('priya');
    expect(needsYou({ joins: [{ id: 'j3', name: ' ', createdAt: '2026-12-19T17:00:00Z' }], messages: null, registrations: null })[0].name).toBe('Someone');
  });
});

describe('registeredCount', () => {
  it('counts everyone not released and not withdrawn, and is null when unread', () => {
    expect(registeredCount(null)).toBeNull();
    expect(
      registeredCount([
        { id: '1', status: 'registered', createdAt: '' },
        { id: '2', status: 'evaluating', createdAt: '' },
        { id: '3', status: 'placed', createdAt: '' },
        { id: '4', status: 'released', createdAt: '' },
        { id: '5', status: 'withdrawn', createdAt: '' },
      ])
    ).toBe(3);
  });
});

describe('the small words', () => {
  it('makes two initials', () => {
    expect(initialsOf('Priya Shah')).toBe('PS');
    expect(initialsOf('priya')).toBe('PR');
    expect(initialsOf('  ')).toBe('?');
  });

  it('says how long ago', () => {
    expect(agoLabel('2026-12-19T17:59:40Z', now)).toBe('now');
    expect(agoLabel('2026-12-19T17:55:00Z', now)).toBe('5 min ago');
    expect(agoLabel('2026-12-19T15:00:00Z', now)).toBe('3h ago');
    expect(agoLabel('2026-12-17T18:00:00Z', now)).toBe('2d ago');
    expect(agoLabel('2026-12-01T18:00:00Z', now)).toBe('2026-12-01');
    expect(agoLabel('nonsense', now)).toBe('');
  });
});
