import { describe, expect, it } from 'vitest';
import { csvCell, filterMessages, filterSignups, messageCounts, messageState, messagesCsv, signupCounts, signupState } from '../lists';
import type { SiteMessageIn } from '../needs-you';

const msg = (id: string, readAt: string | null, archivedAt: string | null, fields: Record<string, unknown> = {}): SiteMessageIn => ({
  id,
  kind: 'contact',
  fields,
  createdAt: '2026-12-19T15:00:00Z',
  readAt,
  archivedAt,
});

describe('messages', () => {
  const rows = [msg('a', null, null), msg('b', '2026-12-19T16:00:00Z', null), msg('c', null, '2026-12-19T17:00:00Z'), msg('d', '2026-12-19T16:00:00Z', '2026-12-19T17:00:00Z')];

  it('have one state each: archived wins, then unread', () => {
    expect(rows.map(messageState)).toEqual(['new', 'read', 'archived', 'archived']);
  });

  it('filter and count by that state', () => {
    expect(filterMessages(rows, 'all')).toHaveLength(4);
    expect(filterMessages(rows, 'new').map(m => m.id)).toEqual(['a']);
    expect(filterMessages(rows, 'archived').map(m => m.id)).toEqual(['c', 'd']);
    expect(messageCounts(rows)).toEqual({ all: 4, new: 1, read: 1, archived: 2 });
  });
});

describe('sign ups', () => {
  it('sit under one chip each', () => {
    expect(['registered', 'pending', 'evaluating', 'placed', 'active', 'released', 'withdrawn', 'anything'].map(signupState)).toEqual(['new', 'new', 'inhand', 'placed', 'placed', 'left', 'left', 'left']);
  });

  it('filter and count', () => {
    const rows = [{ status: 'registered' }, { status: 'evaluating' }, { status: 'placed' }, { status: 'released' }, { status: 'withdrawn' }];
    expect(filterSignups(rows, 'left')).toHaveLength(2);
    expect(signupCounts(rows)).toEqual({ all: 5, new: 1, inhand: 1, placed: 1, left: 2 });
  });
});

describe('the download', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(12)).toBe('12');
  });

  it('never hands a spreadsheet a formula', () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csvCell('+1 613 555 0100')).toBe("'+1 613 555 0100");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@handle')).toBe("'@handle");
  });

  it('writes one line per message under the header, with the state in words', () => {
    const csv = messagesCsv([
      msg('a', null, null, { name: 'Alex Parent', email: 'alex@example.com', message: 'Juniors, Tuesdays?' }),
      { ...msg('b', '2026-12-19T16:00:00Z', null, { name: 'Sam', email: 'sam@example.com', phone: '+1 613 555 0100', ageGroup: 'U12' }), kind: 'interest' },
    ]);
    expect(csv.split('\r\n')).toEqual([
      'Name,Email,Phone,Age group,Message,Form,Received,State',
      'Alex Parent,alex@example.com,,,"Juniors, Tuesdays?",Contact,2026-12-19T15:00:00Z,New',
      "Sam,sam@example.com,'+1 613 555 0100,U12,,Interest,2026-12-19T15:00:00Z,Read",
      '',
    ]);
  });
});
