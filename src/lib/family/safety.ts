// Family console, Phase 6a (docs/specs/family-console.md): Lock now,
// club-verified adults, quiet hours. Pure rules, no imports.

// ── Quiet hours ─────────────────────────────────────────────────────────────

export interface QuietHours {
  /** "HH:MM", 24 hour, in `tz`. */
  start: string;
  end: string;
  /** An IANA zone (the device's when the guardian saved it). */
  tz: string;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "21:00" or Postgres's "21:00:00" → "21:00"; anything else → null. */
export function cleanTime(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const hhmm = input.trim().slice(0, 5);
  return TIME_RE.test(hhmm) ? hhmm : null;
}

export function isTimeZone(input: unknown): input is string {
  if (typeof input !== 'string' || !input || input.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: input });
    return true;
  } catch {
    return false;
  }
}

/** A saved window, or null when it is not a usable one (no row, a start
 *  equal to its end, an unknown zone): no quiet hours. */
export function parseQuietHours(row: { quiet_start?: unknown; quiet_end?: unknown; quiet_tz?: unknown } | null | undefined): QuietHours | null {
  const start = cleanTime(row?.quiet_start);
  const end = cleanTime(row?.quiet_end);
  if (!start || !end || start === end || !isTimeZone(row?.quiet_tz)) return null;
  return { start, end, tz: row.quiet_tz as string };
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The wall-clock minute of the day in a zone. */
export function minuteOfDay(now: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0) % 24;
  const minute = Number(parts.find(p => p.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

/** Is it quiet now? A window may cross midnight (21:00 to 07:00). */
export function inQuietHours(quiet: QuietHours | null, now: Date): boolean {
  if (!quiet) return false;
  const m = minuteOfDay(now, quiet.tz);
  const s = minutes(quiet.start);
  const e = minutes(quiet.end);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/** When the quiet window that holds `now` ends (whole minutes). Null when it is not quiet. */
export function quietEndsAt(quiet: QuietHours | null, now: Date): Date | null {
  if (!quiet || !inQuietHours(quiet, now)) return null;
  const left = (minutes(quiet.end) - minuteOfDay(now, quiet.tz) + 1440) % 1440 || 1440;
  const end = new Date(now.getTime() + left * 60_000);
  end.setSeconds(0, 0);
  return end;
}

/** "9 pm", "7:30 am". */
export function clockWord(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3, 5);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m === '00' ? '' : `:${m}`} ${h < 12 ? 'am' : 'pm'}`;
}

export function quietLine(quiet: QuietHours | null, forAthlete: boolean): string {
  if (!quiet) return forAthlete ? 'No quiet hours' : 'Off';
  return forAthlete ? `Quiet hours start at ${clockWord(quiet.start)}` : `${clockWord(quiet.start)} to ${clockWord(quiet.end)}`;
}

/**
 * Does a message to this managed athlete wait? Only while it is quiet for
 * them, and never one from their own guardian (Tom, Dec 4 2026: a parent
 * always gets through). The athlete's own sending is never held.
 */
export function messageWaits(input: { quiet: QuietHours | null; now: Date; senderIsGuardian: boolean; recipientSupervised: boolean }): Date | null {
  if (!input.recipientSupervised || input.senderIsGuardian) return null;
  return quietEndsAt(input.quiet, input.now);
}

// ── Club-verified adults ────────────────────────────────────────────────────

export type ClubVerifiedSetting = 'ask' | 'pre_approved';
export function isClubVerifiedSetting(v: unknown): v is ClubVerifiedSetting {
  return v === 'ask' || v === 'pre_approved';
}
export const CLUB_VERIFIED_LABEL: Record<ClubVerifiedSetting, string> = { ask: 'Ask each time', pre_approved: 'Pre-approved' };
export const CLUB_VERIFIED_LINE: Record<ClubVerifiedSetting, string> = {
  ask: 'You are asked to join each coach’s chat',
  pre_approved: 'A coach’s chat opens with you already in it',
};

export interface MembershipFacts { org_id: string; kind: string | null; role: string | null; status: string | null; expires_at?: string | null }

const STAFF_ROLES = new Set(['owner', 'manager', 'admin', 'staff']);
const ON_ROSTER = new Set(['active', 'placed']);

/** Is this row a live staff seat at an org? */
export function isStaffRow(row: MembershipFacts, now: Date): boolean {
  if (row.status !== 'active') return false;
  if (row.expires_at && Date.parse(row.expires_at) <= now.getTime()) return false;
  return row.kind === 'staff' || STAFF_ROLES.has(row.role ?? '');
}

/** Is this row the athlete being on an org's roster? */
export function isRosterRow(row: MembershipFacts): boolean {
  return row.kind === 'roster' && ON_ROSTER.has(row.status ?? '');
}

/** "Club verified": the adult is staff at an org whose roster the athlete is on. */
export function isClubVerified(adultRows: MembershipFacts[], athleteRows: MembershipFacts[], now: Date): boolean {
  const rosterOrgs = new Set(athleteRows.filter(isRosterRow).map(r => r.org_id));
  return adultRows.some(r => isStaffRow(r, now) && rosterOrgs.has(r.org_id));
}

// ── Lock now ────────────────────────────────────────────────────────────────

/** What a lock puts back when it is lifted. */
export interface LockSnapshot { visibility: string | null; messaging_permission: string | null }

/** What the lock sets while it holds. */
export const LOCKED_SETTINGS = { visibility: 'private', messaging_permission: 'nobody' } as const;

/** What a locked account's own public doors answer (403). One sentence, one
 *  code, everywhere: posts are held instead (controls-server postHoldFor). */
export const ACCOUNT_LOCKED = { error: 'A guardian has locked this account. Ask them to unlock it.', code: 'account_locked' } as const;

export const LOCK_EFFECTS: readonly string[] = ['Profile hidden', 'Messages and live paused', 'New posts held', 'Other managers told'];

export function parseSnapshot(raw: unknown): LockSnapshot {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    visibility: typeof s.visibility === 'string' ? s.visibility : null,
    messaging_permission: typeof s.messaging_permission === 'string' ? s.messaging_permission : null,
  };
}

/** Unlocking gives freedom back, so it follows the "both must agree" rule. */
export function unlockNeedsAgreement(input: { switchOn: boolean; guardianCount: number }): boolean {
  return input.switchOn && input.guardianCount >= 2;
}
