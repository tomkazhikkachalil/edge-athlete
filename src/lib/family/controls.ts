// Family console, Phase 2: Controls (docs/specs/family-console.md, SPEC 2).
// How involved a guardian is in five things, per athlete, at one of three
// levels. Pure and import-free: the server half (controls-server.ts) reads
// and writes; every gate that follows a level asks a function here.
//
// THE RULE THAT KEEPS TODAY'S APP: an athlete with nothing saved has
// `defaultControls` — every row Together (Comments follows the existing
// comment_moderation column) — and Together is exactly what the app did
// before this file existed.

export type ControlLevel = 'together' | 'heads_up' | 'their_own';
export type ControlRow = 'posts' | 'comments' | 'chats_kids' | 'chats_adults' | 'notifications';
export type Controls = Record<ControlRow, ControlLevel>;

export const CONTROL_ROWS: readonly ControlRow[] = ['posts', 'comments', 'chats_kids', 'chats_adults', 'notifications'];
export const CONTROL_LEVELS: readonly ControlLevel[] = ['together', 'heads_up', 'their_own'];

export const ROW_LABEL: Record<ControlRow, string> = {
  posts: 'Posts',
  comments: 'Comments',
  chats_kids: 'Chats with kids',
  chats_adults: 'Chats with adults',
  notifications: 'Notifications',
};
export const LEVEL_LABEL: Record<ControlLevel, string> = {
  together: 'Together',
  heads_up: 'Heads up',
  their_own: 'Their own',
};

export function isControlLevel(v: unknown): v is ControlLevel {
  return v === 'together' || v === 'heads_up' || v === 'their_own';
}
export function isControlRow(v: unknown): v is ControlRow {
  return typeof v === 'string' && (CONTROL_ROWS as readonly string[]).includes(v);
}

/** Tom, Dec 3 2026: chats with adults never reach Their own before handover. */
export function levelAllowed(row: ControlRow, level: ControlLevel): boolean {
  return !(row === 'chats_adults' && level === 'their_own');
}
export function levelsFor(row: ControlRow): ControlLevel[] {
  return CONTROL_LEVELS.filter(l => levelAllowed(row, l));
}

/** Today's behaviour, as levels. `commentModeration` is the profile column. */
export function defaultControls(commentModeration: string | null | undefined): Controls {
  return {
    posts: 'together',
    comments: commentModeration === 'instant' ? 'their_own' : 'together',
    chats_kids: 'together',
    chats_adults: 'together',
    notifications: 'together',
  };
}

/**
 * The levels in force: the saved row over the defaults, with ONE fact for
 * comments — the comment_moderation column decides held or not, the saved
 * level only says whether an instant comment is a heads-up or silent. So the
 * old Comments setting (Instant / You review) and this row cannot disagree.
 */
export function resolveControls(
  saved: Partial<Record<ControlRow, unknown>> | null | undefined,
  commentModeration: string | null | undefined
): Controls {
  const out = defaultControls(commentModeration);
  for (const row of CONTROL_ROWS) {
    const v = saved?.[row];
    if (row !== 'comments' && isControlLevel(v) && levelAllowed(row, v)) out[row] = v;
  }
  if (commentModeration === 'instant') {
    out.comments = saved?.comments === 'heads_up' ? 'heads_up' : 'their_own';
  } else {
    out.comments = 'together';
  }
  return out;
}

/** The comment_moderation value a Comments level stores. */
export function commentModerationFor(level: ControlLevel): 'held' | 'instant' {
  return level === 'together' ? 'held' : 'instant';
}

// ── Quick set ───────────────────────────────────────────────────────────────

export type ControlPreset = 'close' | 'growing' | 'ready';
export const CONTROL_PRESETS: readonly ControlPreset[] = ['close', 'growing', 'ready'];
export const PRESET_LABEL: Record<ControlPreset, string> = { close: 'Close', growing: 'Growing', ready: 'Ready' };

export interface PresetSettings {
  controls: Controls;
  visibility: 'private' | 'public';
  messaging_permission: 'nobody' | 'mutual_fans' | 'fans_only';
}

export const PRESETS: Record<ControlPreset, PresetSettings> = {
  close: {
    controls: { posts: 'together', comments: 'together', chats_kids: 'together', chats_adults: 'together', notifications: 'together' },
    visibility: 'private',
    messaging_permission: 'nobody',
  },
  growing: {
    controls: { posts: 'heads_up', comments: 'heads_up', chats_kids: 'heads_up', chats_adults: 'together', notifications: 'heads_up' },
    visibility: 'private',
    messaging_permission: 'mutual_fans',
  },
  ready: {
    controls: { posts: 'their_own', comments: 'their_own', chats_kids: 'their_own', chats_adults: 'heads_up', notifications: 'their_own' },
    visibility: 'public',
    messaging_permission: 'fans_only',
  },
};

export function isControlPreset(v: unknown): v is ControlPreset {
  return v === 'close' || v === 'growing' || v === 'ready';
}

/** The preset these settings equal, or null ("Custom"). */
export function presetOf(
  controls: Controls,
  visibility: string | null | undefined,
  messagingPermission: string | null | undefined
): ControlPreset | null {
  for (const key of CONTROL_PRESETS) {
    const p = PRESETS[key];
    if (p.visibility !== visibility || p.messaging_permission !== messagingPermission) continue;
    if (CONTROL_ROWS.every(row => p.controls[row] === controls[row])) return key;
  }
  return null;
}
export function presetLabel(preset: ControlPreset | null): string {
  return preset ? PRESET_LABEL[preset] : 'Custom';
}

/** SPEC 2.3: under 13 Close, 13 to 15 Growing, 16 and over Ready. */
export function suggestedPreset(age: number | null | undefined): ControlPreset {
  if (age === null || age === undefined || !Number.isFinite(age) || age < 13) return 'close';
  return age < 16 ? 'growing' : 'ready';
}

// ── Kid or adult (Tom, Dec 3 2026) ──────────────────────────────────────────

/** A kid is an ATHLETE account whose birth date says under this age. */
export const KID_UNDER_AGE = 16;

/** Whole years between a YYYY-MM-DD birth date and `today`; null if unreadable. */
export function ageInYears(dob: string | null | undefined, today: Date): number | null {
  if (!dob) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  let age = today.getUTCFullYear() - y;
  const beforeBirthday = today.getUTCMonth() + 1 < mo || (today.getUTCMonth() + 1 === mo && today.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/**
 * Is the other account a kid, for "Chats with kids" vs "Chats with adults"?
 * Only a MANAGED athlete account with a readable birth date under 16 (Tom,
 * Dec 8 2026: a birth date anyone can type proves nothing; a guardian set
 * this one and locked it). Everything else — a coach, scout, parent, club,
 * an account with no birth date, a self-made account of any claimed age —
 * is an adult: when unsure, the stricter row applies.
 */
export function isKidAccount(
  userType: string | null | undefined,
  dob: string | null | undefined,
  today: Date,
  supervisionState: string | null | undefined
): boolean {
  if (supervisionState !== 'supervised') return false;
  if (userType !== 'athlete') return false;
  const age = ageInYears(dob, today);
  return age !== null && age < KID_UNDER_AGE;
}
export function chatRowFor(counterpartIsKid: boolean): 'chats_kids' | 'chats_adults' {
  return counterpartIsKid ? 'chats_kids' : 'chats_adults';
}

// ── What each level DOES (the gates ask these) ──────────────────────────────

/** Posts: held for approval at Together, and always while consent is not approved. */
export function postNeedsApproval(level: ControlLevel, consentApproved: boolean): boolean {
  return level === 'together' || !consentApproved;
}
/** Posts and comments: a published one tells the guardians at Heads up only. */
export function sendsHeadsUp(level: ControlLevel): boolean {
  return level === 'heads_up';
}
/** Chats: an unknown contact is held for the guardian at Together only. */
export function holdsNewContact(level: ControlLevel): boolean {
  return level === 'together';
}
/** Chats with kids at Their own: the guardian's contact list leaves kids out. */
export function listsContact(controls: Controls, counterpartIsKid: boolean): boolean {
  return !(counterpartIsKid && controls.chats_kids === 'their_own');
}

/**
 * Notifications row. FYI = told for information, nothing to decide and not
 * about safety. Sent to guardians only at Together. Everything else (safety
 * alerts, approvals, requests, consent, handover, invitations) always goes.
 */
export const FYI_GUARDIAN_TYPES: readonly string[] = [
  'follow_update',
  'profile_change',
  'tag_alert',
  'achievement',
  'challenge',
  'challenge_result',
  'league_update',
  'club_update',
  'team_roster',
  'sport_event_results',
  'golf_league_round_counted',
  'golf_league_round_confirmed',
];
export function guardianGetsNotification(level: ControlLevel, type: string): boolean {
  return level === 'together' || !FYI_GUARDIAN_TYPES.includes(type);
}
/** The athlete's daily digest is copied to guardians except at Their own. */
export function guardianGetsChildDigest(level: ControlLevel): boolean {
  return level !== 'their_own';
}

/**
 * A managed athlete edits a post that is already published: does the edit
 * go through the Posts level again, like a new post (Dec 9 2026)? Only the
 * athlete's own edit of what people read (the words, the hashtags, who is
 * tagged). A guardian's edit, the feed switch and an unchanged save do not.
 */
export function editGoesBackForReview(input: { status: string | null | undefined; editorIsAthlete: boolean; athleteManaged: boolean; contentChanged: boolean }): boolean {
  return input.status === 'published' && input.editorIsAthlete && input.athleteManaged && input.contentChanged;
}

// ── Words ───────────────────────────────────────────────────────────────────

/** The guardian's side of each row and level (SPEC 2.1). */
export const GUARDIAN_LINE: Record<ControlRow, Record<ControlLevel, string>> = {
  posts: { together: 'You approve each one', heads_up: 'Posts, you get a heads up', their_own: 'All theirs' },
  comments: { together: 'You approve each one', heads_up: 'Posts, you get a heads up', their_own: 'All theirs' },
  chats_kids: { together: 'You OK each new contact', heads_up: 'You see who and how often', their_own: 'Private' },
  chats_adults: { together: 'You are in every chat with an adult', heads_up: 'You are told when a new adult messages them', their_own: 'Private' },
  notifications: { together: 'You get them all', heads_up: 'You get safety alerts', their_own: 'Only theirs, plus safety alerts' },
};

/** The athlete's side: `g` is the guardian's first name. */
export function athleteLine(row: ControlRow, level: ControlLevel, g: string): string {
  switch (row) {
    case 'posts':
      return level === 'together' ? `${g} OKs each post first` : level === 'heads_up' ? `Posts right away, ${g} gets a heads up` : 'Your posts are all yours';
    case 'comments':
      return level === 'together' ? `${g} OKs each comment first` : level === 'heads_up' ? `Posts right away, ${g} gets a heads up` : 'Your comments are all yours';
    case 'chats_kids':
      return level === 'together' ? `${g} OKs each new person` : level === 'heads_up' ? `${g} sees who, never what` : 'Private to you';
    case 'chats_adults':
      return level === 'together' ? `${g} is in each chat with an adult` : level === 'heads_up' ? `${g} sees who, never what` : 'Private to you';
    case 'notifications':
      return level === 'together' ? `${g} gets them too` : level === 'heads_up' ? `${g} gets safety alerts` : `Only yours. ${g} still gets safety alerts`;
  }
}

// ── Ask ─────────────────────────────────────────────────────────────────────

/** One step freer, or null when the row is already as free as it goes. */
export function nextFreerLevel(row: ControlRow, level: ControlLevel): ControlLevel | null {
  const allowed = levelsFor(row);
  const i = allowed.indexOf(level);
  return i >= 0 && i < allowed.length - 1 ? allowed[i + 1] : null;
}
/** May the athlete ask on this row? Not when it is as free as it goes. */
export function canAsk(row: ControlRow, level: ControlLevel): boolean {
  return nextFreerLevel(row, level) !== null;
}

// ── The safety feed ─────────────────────────────────────────────────────────

/** safety_settings_audit.field for a row (323 widened the CHECK). */
export function auditFieldFor(row: ControlRow): string {
  return `control_${row}`;
}
/** "posts" for "control_posts"; null for any other audit field. */
export function controlRowOfAuditField(field: string): ControlRow | null {
  const row = field.startsWith('control_') ? field.slice('control_'.length) : null;
  return isControlRow(row) ? row : null;
}
/** Feed words: the field ("chats with adults") and a value ("Heads up"). */
export function auditFieldLabel(field: string): string | null {
  // The guardian's switch for weight suggestions (338): not a level row, but a Controls change in the same feed.
  if (field === 'weight_suggestions') return 'weight suggestions';
  // The guardian's switch for showing the age to visitors (339): the same.
  if (field === 'show_age') return 'age on the profile';
  const row = controlRowOfAuditField(field);
  return row ? ROW_LABEL[row].toLowerCase() : null;
}
export function auditValueLabel(field: string, value: string | null): string | null {
  if (field === 'weight_suggestions') return value === 'on' ? 'Allowed' : value === 'off' ? 'Off' : value ?? '—';
  if (field === 'show_age') return value === 'on' ? 'Shown' : value === 'off' ? 'Hidden' : value ?? '—';
  if (!controlRowOfAuditField(field)) return null;
  return isControlLevel(value) ? LEVEL_LABEL[value] : value ?? '—';
}
