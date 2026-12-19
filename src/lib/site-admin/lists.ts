// ── Site admin, Lists (Dec 19 2026) — pure, type-only imports ───────────────
// Tom's website spec (v2, section 7, "Registrations"): one table per list,
// filter chips with counts, and a download of what the admin can see. The
// lists are the ones the app already keeps (messages from the site's forms,
// requests to join, sign ups); this file holds the filters and the download.

import type { RegistrationIn, SiteMessageIn } from './needs-you';

// ── Messages ────────────────────────────────────────────────────────────────
export const MESSAGE_FILTERS = ['all', 'new', 'read', 'archived'] as const;
export type MessageFilter = (typeof MESSAGE_FILTERS)[number];
export const MESSAGE_FILTER_LABEL: Record<MessageFilter, string> = { all: 'All', new: 'New', read: 'Read', archived: 'Archived' };

/** One state per message: archived wins, then unread. */
export function messageState(m: Pick<SiteMessageIn, 'readAt' | 'archivedAt'>): Exclude<MessageFilter, 'all'> {
  if (m.archivedAt) return 'archived';
  return m.readAt ? 'read' : 'new';
}

export function filterMessages<T extends Pick<SiteMessageIn, 'readAt' | 'archivedAt'>>(rows: readonly T[], filter: MessageFilter): T[] {
  return filter === 'all' ? [...rows] : rows.filter(m => messageState(m) === filter);
}

export function messageCounts(rows: readonly Pick<SiteMessageIn, 'readAt' | 'archivedAt'>[]): Record<MessageFilter, number> {
  const counts: Record<MessageFilter, number> = { all: rows.length, new: 0, read: 0, archived: 0 };
  for (const m of rows) counts[messageState(m)] += 1;
  return counts;
}

// ── Sign ups ────────────────────────────────────────────────────────────────
export const SIGNUP_FILTERS = ['all', 'new', 'inhand', 'placed', 'left'] as const;
export type SignupFilter = (typeof SIGNUP_FILTERS)[number];
export const SIGNUP_FILTER_LABEL: Record<SignupFilter, string> = { all: 'All', new: 'New', inhand: 'Being looked at', placed: 'Placed', left: 'Left' };

/** The registration's own status → the chip it sits under. Anything the
 *  organization released or the family withdrew is "Left". */
export function signupState(status: string): Exclude<SignupFilter, 'all'> {
  if (status === 'registered' || status === 'pending') return 'new';
  if (status === 'evaluating') return 'inhand';
  if (status === 'placed' || status === 'active') return 'placed';
  return 'left';
}

export function filterSignups<T extends Pick<RegistrationIn, 'status'>>(rows: readonly T[], filter: SignupFilter): T[] {
  return filter === 'all' ? [...rows] : rows.filter(r => signupState(r.status) === filter);
}

export function signupCounts(rows: readonly Pick<RegistrationIn, 'status'>[]): Record<SignupFilter, number> {
  const counts: Record<SignupFilter, number> = { all: rows.length, new: 0, inhand: 0, placed: 0, left: 0 };
  for (const r of rows) counts[signupState(r.status)] += 1;
  return counts;
}

// ── The download ────────────────────────────────────────────────────────────
/** One CSV cell. Quoted when it holds a comma, a quote or a line break. A
 *  cell a spreadsheet would run as a formula (it starts with = + - @, a tab
 *  or a return) gets a leading apostrophe: these words were typed by
 *  strangers into a public form. */
export function csvCell(value: unknown): string {
  let v = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const field = (fields: Record<string, unknown>, key: string): string => (typeof fields[key] === 'string' ? (fields[key] as string) : '');

export const MESSAGE_CSV_HEADER = ['Name', 'Email', 'Phone', 'Age group', 'Message', 'Form', 'Received', 'State'] as const;

/** The messages the admin is looking at, as a CSV file's text (CRLF lines,
 *  as spreadsheets expect). */
export function messagesCsv(rows: readonly SiteMessageIn[]): string {
  const lines = [MESSAGE_CSV_HEADER.join(',')];
  for (const m of rows) {
    lines.push(
      [
        field(m.fields, 'name'),
        field(m.fields, 'email'),
        field(m.fields, 'phone'),
        field(m.fields, 'ageGroup'),
        field(m.fields, 'message'),
        m.kind === 'contact' ? 'Contact' : 'Interest',
        m.createdAt,
        MESSAGE_FILTER_LABEL[messageState(m)],
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
