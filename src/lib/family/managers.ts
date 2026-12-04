// Family console, Phase 5 (docs/specs/family-console.md): co-managers.
// An athlete has up to two guardians and up to four helpers. A helper is a
// `viewer` access row a guardian may give abilities. Pure rules, no imports.

export type ManagerAbility = 'schedule' | 'approvals' | 'chats';
export const MANAGER_ABILITIES: readonly ManagerAbility[] = ['schedule', 'approvals', 'chats'];
export const ABILITY_LABEL: Record<ManagerAbility | 'controls', string> = {
  schedule: 'Schedule',
  controls: 'Controls',
  approvals: 'Approvals',
  chats: 'Chats',
};
export const ABILITY_LINE: Record<ManagerAbility, string> = {
  schedule: 'Answers invites and declines',
  approvals: 'Reviews posts, comments and fan requests',
  chats: 'Can join chats with adults',
};

export const GUARDIAN_CAP = 2;
/** Tom, Dec 4 2026: two guardians plus up to four helpers. */
export const HELPER_CAP = 4;

export type AlertChoice = 'all' | 'safety' | 'digest';
export const ALERT_CHOICES: readonly AlertChoice[] = ['all', 'safety', 'digest'];
export const ALERT_LABEL: Record<AlertChoice, string> = {
  all: 'All',
  safety: 'Safety and requests',
  digest: 'Weekly summary only',
};
export function isAlertChoice(v: unknown): v is AlertChoice {
  return v === 'all' || v === 'safety' || v === 'digest';
}

export interface AccessFacts {
  role: string | null | undefined;
  can_schedule?: boolean | null;
  can_approvals?: boolean | null;
  can_chats?: boolean | null;
  alerts?: string | null;
}

/** The abilities written on a row (a guardian's row says nothing: they have all). */
export function abilitiesOf(row: AccessFacts): ManagerAbility[] {
  const out: ManagerAbility[] = [];
  if (row.can_schedule) out.push('schedule');
  if (row.can_approvals) out.push('approvals');
  if (row.can_chats) out.push('chats');
  return out;
}

/**
 * May this person use this ability for the athlete? A guardian: always. A
 * helper: only when a guardian switched it on AND the athlete is still
 * managed (after the handover a former guardian holds a `viewer` row too:
 * it must carry nothing). Anyone else: never.
 */
export function managerCan(row: AccessFacts | null | undefined, ability: ManagerAbility, athleteSupervised: boolean): boolean {
  if (!row) return false;
  if (row.role === 'guardian') return true;
  if (row.role !== 'viewer' || !athleteSupervised) return false;
  return abilitiesOf(row).includes(ability);
}

/** Abilities from a request body: unknown words are dropped, never an error. */
export function parseAbilities(input: unknown): ManagerAbility[] {
  if (!Array.isArray(input)) return [];
  return MANAGER_ABILITIES.filter(a => input.includes(a));
}

/** A role word such as "Grandparent": trimmed, one line, at most 30 characters; empty = none. */
export function cleanLabel(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const label = input.replace(/\s+/g, ' ').trim().slice(0, 30);
  return label || null;
}

/** What a person is called on the Managers screen. */
export function roleWord(row: AccessFacts & { label?: string | null }): string {
  if (row.role === 'guardian') return 'Guardian';
  if (row.label) return row.label;
  return abilitiesOf(row).length === 0 ? 'View only' : 'Helper';
}

// ── How guardians decide ────────────────────────────────────────────────────

const RANK: Record<string, number> = { together: 0, heads_up: 1, their_own: 2 };

/** The rows a change moves toward Their own. Tightening is never in it. */
export function loosenedRows<R extends string>(before: Record<R, string>, next: Record<R, string>): R[] {
  return (Object.keys(next) as R[]).filter(row => (RANK[next[row]] ?? 0) > (RANK[before[row]] ?? 0));
}

/** Does this change wait for the other guardian? Only with the switch on,
 *  a second guardian to ask, and something actually loosened. */
export function needsAgreement(input: { switchOn: boolean; guardianCount: number; loosened: number }): boolean {
  return input.switchOn && input.guardianCount >= 2 && input.loosened > 0;
}

// ── Notices ─────────────────────────────────────────────────────────────────

/** Requests a helper with the ability is told about. */
const TYPES_BY_ABILITY: Record<ManagerAbility, readonly string[]> = {
  approvals: ['post_pending_approval', 'comment_pending_approval', 'follow_request_guardian'],
  chats: ['cochat_request'],
  schedule: ['calendar_alert', 'sport_event_invite', 'carpool_offer', 'carpool_update'],
};
/** A guardian gets these whatever they chose. */
export const ALWAYS_GUARDIAN_TYPES: readonly string[] = [
  'safety_alert', 'moderation_notice', 'transfer_update', 'consent_result', 'athlete_added',
  'control_agreement_request', 'control_agreement_result',
];

/**
 * Does this person get this notice about the athlete?
 *  - a guardian: everything at All; everything but the FYI kinds at Safety
 *    and requests; only the always-kinds at Weekly summary only.
 *  - a helper: only the requests their abilities cover, and none at Weekly
 *    summary only. Never a safety alert: those are the guardians'.
 * `fyiTypes` is controls.ts's FYI list (passed in: this file imports nothing).
 */
export function managerGetsNotice(row: AccessFacts, type: string, athleteSupervised: boolean, fyiTypes: readonly string[]): boolean {
  const choice: AlertChoice = isAlertChoice(row.alerts) ? row.alerts : 'all';
  if (row.role === 'guardian') {
    if (ALWAYS_GUARDIAN_TYPES.includes(type)) return true;
    if (choice === 'digest') return false;
    return choice === 'all' || !fyiTypes.includes(type);
  }
  if (row.role !== 'viewer' || !athleteSupervised || choice === 'digest') return false;
  return abilitiesOf(row).some(a => TYPES_BY_ABILITY[a].includes(type));
}

// ── The queue a helper sees ─────────────────────────────────────────────────

const KIND_ABILITY: Record<string, ManagerAbility> = {
  approve_post: 'approvals',
  release_comment: 'approvals',
  follow_request: 'approvals',
  cochat_request: 'chats',
  calendar_invite: 'schedule',
  ride_needed: 'schedule',
};

/** May this person see (and act on) this kind of Needs you item? A guardian
 *  sees all of them; a helper only the kinds their abilities answer. */
export function seesQueueKind(row: AccessFacts | null | undefined, kind: string, athleteSupervised: boolean): boolean {
  if (!row) return false;
  if (row.role === 'guardian') return true;
  const ability = KIND_ABILITY[kind];
  return !!ability && managerCan(row, ability, athleteSupervised);
}

// ── Recent ──────────────────────────────────────────────────────────────────

export type ActivityKind =
  | 'post_approved' | 'post_declined' | 'post_sent_back'
  | 'comment_approved' | 'comment_declined' | 'comment_sent_back'
  | 'fan_allowed' | 'fan_declined'
  | 'ask_allowed' | 'ask_declined'
  | 'chat_joined' | 'chat_declined'
  | 'invite_accepted' | 'invite_declined'
  | 'controls_changed'
  | 'agreement_asked' | 'agreement_agreed' | 'agreement_declined'
  | 'manager_added' | 'manager_removed' | 'abilities_changed' | 'decide_switch'
  | 'locked' | 'unlocked' | 'quiet_changed' | 'club_verified_changed' | 'coach_noted'
  | 'live_changed' | 'emergency_changed' | 'emergency_viewed' | 'ride_taken' | 'ride_asked' | 'ride_cleared'
  | 'share_card_made' | 'share_card_off' | 'record_exported';

/** One line of Recent: "[Name] approved a post". `athlete` is their first name. */
export function activityLine(kind: string, actor: string, athlete: string, detail: Record<string, unknown> = {}): string {
  const who = typeof detail.name === 'string' && detail.name ? detail.name : 'someone';
  switch (kind) {
    case 'post_approved': return `${actor} approved a post`;
    case 'post_declined': return `${actor} declined a post`;
    case 'post_sent_back': return `${actor} sent a post back`;
    case 'comment_approved': return `${actor} approved a comment`;
    case 'comment_declined': return `${actor} declined a comment`;
    case 'comment_sent_back': return `${actor} sent a comment back`;
    case 'fan_allowed': return `${actor} allowed a fan request`;
    case 'fan_declined': return `${actor} declined a fan request`;
    case 'ask_allowed': return `${actor} allowed ${athlete}'s ask`;
    case 'ask_declined': return `${actor} said not yet to ${athlete}'s ask`;
    case 'chat_joined': return `${actor} joined a chat`;
    case 'chat_declined': return `${actor} declined a chat`;
    case 'invite_accepted': return `${actor} accepted an invite`;
    case 'invite_declined': return `${actor} declined an invite`;
    case 'controls_changed': return `${actor} changed Controls`;
    case 'agreement_asked': return Array.isArray(detail.rows) && detail.rows.includes('unlock') ? `${actor} asked to unlock the account` : `${actor} asked to loosen Controls`;
    case 'live_changed': return `${actor} changed live settings`;
    case 'emergency_changed': return detail.setting === 'during_events' ? `${actor} allowed emergency info for coaches during events` : `${actor} turned off emergency info for coaches`;
    case 'emergency_viewed': return `${who} viewed ${athlete}'s emergency info${typeof detail.event === 'string' ? ` at ${detail.event}` : ''}`;
    case 'ride_taken': return `${actor} is taking ${athlete}${typeof detail.event === 'string' ? ` to ${detail.event}` : ''}`;
    case 'ride_asked': return `${actor} asked ${who} to take ${athlete}${typeof detail.event === 'string' ? ` to ${detail.event}` : ''}`;
    case 'ride_cleared': return `${actor} is no longer taking ${athlete}${typeof detail.event === 'string' ? ` to ${detail.event}` : ''}`;
    case 'share_card_made': return `${actor} made a share card link${typeof detail.days === 'number' ? ` for ${detail.days} days` : ''}`;
    case 'share_card_off': return `${actor} turned off the share card link`;
    case 'record_exported': return `${actor} exported the family record`;
    case 'locked': return `${actor} locked ${athlete}'s account`;
    case 'unlocked': return `${actor} unlocked ${athlete}'s account`;
    case 'quiet_changed': return detail.off ? `${actor} turned off quiet hours` : `${actor} set quiet hours`;
    case 'club_verified_changed': return detail.setting === 'pre_approved' ? `${actor} pre-approved club coaches` : `${actor} set club coaches to ask each time`;
    case 'coach_noted': return detail.setting === 'pre_approved' ? `${actor} pre-approved ${who}` : `${actor} chose ask each time for ${who}`;
    case 'agreement_agreed': return `${actor} agreed to loosen Controls`;
    case 'agreement_declined': return `${actor} said not yet to loosening Controls`;
    case 'manager_added': return `${who} joined as a manager`;
    case 'manager_removed': return `${actor} removed ${who}`;
    case 'abilities_changed': return `${actor} changed what ${who} can do`;
    case 'decide_switch': return detail.on ? `${actor} turned on "both must agree"` : `${actor} turned off "both must agree"`;
    default: return `${actor} made a change`;
  }
}
