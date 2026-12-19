// ── Site admin, Home: the "Needs you" list (Dec 19 2026) — pure, zero imports ──
// Tom's website spec (v2, section 7): one list of the things waiting for an
// admin, newest first — a request to join (Approve / Decline), a message from
// the site (Read), a registration waiting to be looked at (Open).
//
// The three lists already exist, each with its own writer (join-requests-
// server, forms-server, registration-server). This file only MERGES what the
// viewer's own reads returned; a list the viewer may not read is simply
// absent, so the page shows a person exactly what their role allows.

export interface JoinRequestIn {
  id: string;
  name: string | null;
  handle?: string | null;
  message?: string | null;
  createdAt: string;
}

export interface SiteMessageIn {
  id: string;
  kind: 'contact' | 'interest';
  fields: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
}

export interface RegistrationIn {
  id: string;
  status: string;
  createdAt: string;
  athlete?: { displayName?: string | null } | null;
  programName?: string | null;
  divisionName?: string | null;
}

export type NeedsYouItem =
  | { type: 'join'; key: string; id: string; name: string; detail: string; at: string; note: string | null }
  | { type: 'message'; key: string; id: string; name: string; detail: string; at: string; note: string | null; email: string | null }
  | { type: 'registration'; key: string; id: string; name: string; detail: string; at: string; note: null };

/** The registration states that wait for the organization: signed up, not yet
 *  looked at. `evaluating` is already in someone's hands. */
export const REGISTRATION_WAITING = ['registered'] as const;
/** The registration states that count as "registered" on the tile: everyone
 *  the organization has not released and who has not withdrawn. */
export const REGISTRATION_COUNTED = ['registered', 'evaluating', 'placed'] as const;

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Two letters for the avatar: the first letters of the first two words. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0];
  return letters.toUpperCase();
}

/** "now", "5 min ago", "3h ago", "2d ago", then the date. */
export function agoLabel(iso: string, now: Date): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.floor((now.getTime() - then) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(then).toISOString().slice(0, 10);
}

export interface NeedsYouInput {
  /** null = the viewer may not read that list (or it is not switched on). */
  joins: readonly JoinRequestIn[] | null;
  messages: readonly SiteMessageIn[] | null;
  registrations: readonly RegistrationIn[] | null;
}

/** The merged list, newest first. Only what still waits: every join request
 *  (a decided one is deleted), unread messages that are not archived, and
 *  registrations nobody has looked at. */
export function needsYou(input: NeedsYouInput): NeedsYouItem[] {
  const items: NeedsYouItem[] = [];
  for (const j of input.joins ?? []) {
    items.push({ type: 'join', key: `join:${j.id}`, id: j.id, name: text(j.name) ?? text(j.handle) ?? 'Someone', detail: 'Asks to join', at: j.createdAt, note: text(j.message) });
  }
  for (const m of input.messages ?? []) {
    if (m.readAt || m.archivedAt) continue;
    items.push({
      type: 'message',
      key: `message:${m.id}`,
      id: m.id,
      name: text(m.fields.name) ?? 'Someone',
      detail: m.kind === 'contact' ? 'Contact' : 'Interest',
      at: m.createdAt,
      note: text(m.fields.message),
      email: text(m.fields.email),
    });
  }
  for (const r of input.registrations ?? []) {
    if (!(REGISTRATION_WAITING as readonly string[]).includes(r.status)) continue;
    const where = text(r.programName) ?? text(r.divisionName);
    items.push({ type: 'registration', key: `registration:${r.id}`, id: r.id, name: text(r.athlete?.displayName) ?? 'A player', detail: where ? `Sign up · ${where}` : 'Sign up', at: r.createdAt, note: null });
  }
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key.localeCompare(b.key)));
}

/** The "Registered" tile: null when the viewer cannot read registrations. */
export function registeredCount(registrations: readonly RegistrationIn[] | null): number | null {
  if (registrations === null) return null;
  return registrations.filter(r => (REGISTRATION_COUNTED as readonly string[]).includes(r.status)).length;
}
