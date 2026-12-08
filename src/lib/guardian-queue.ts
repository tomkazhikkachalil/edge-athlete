// Unified guardian action queue — pure shaping, node-testable (Wave 2).
// The route (/api/guardian/queue) runs one roster query plus batched IN-queries
// (constant query count regardless of roster size, the athletes-route doctrine)
// and reduces them here into one typed, ordered item list the console hub
// renders as its centerpiece. This module supersedes the hub's old
// buildAttentionItems: same gap/transfer rules, but items carry enough data
// for inline action instead of a bare label + link.

import { stateFromAction, type ConsentState } from './consent';
import { formatDisplayName } from './formatters';
import { agePresetChanges, type HouseholdPolicy } from './household-policy';
import { orgIdOf, type OrgKindEmbed, orgKindOf, type OrgKind } from '@/lib/orgs/org-ref';

/** Queue items older than this get the amber "waiting N days" badge, and the
 *  48h cron nudge (PR 3) re-bells guardians past the same threshold — one
 *  constant so the badge and the nudge can never disagree. */
export const AGING_BADGE_MS = 48 * 3_600_000;

/** Transfer states where the ball is in the guardian's court — mirrors the
 *  amber tone in transferStateChip (transfer-ui.ts). */
export const TRANSFER_NEEDS_GUARDIAN = new Set(['requested', 'dual_confirm']);

/** One card, exactly. Two siblings can share an id (the same event, coach or
 *  group chat makes a card for each), so the id alone is not a key. */
export function needKey(item: { kind: string; id: string; athlete: { id: string } }): string {
  return `${item.kind}:${item.id}:${item.athlete.id}`;
}

export interface QueueAthlete {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
}

export interface QueuePerson {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
}

export type QueueItem =
  | {
      kind: 'approve_post';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      caption: string | null;
      mediaCount: number;
      /** First media thumbnail, already proxied by the route. */
      thumbnailUrl: string | null;
      /** Approving will 403 until the athlete's consent review completes. */
      consentBlocked: boolean;
      href: string;
    }
  | {
      kind: 'release_comment';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      excerpt: string | null;
      consentBlocked: boolean;
      href: string;
    }
  | {
      kind: 'follow_request';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      follower: QueuePerson;
      message: string | null;
    }
  | {
      kind: 'transfer_step';
      id: string;
      athlete: QueueAthlete;
      state: string;
      /** Handover moment (Wave 8, mig 138): the athlete is an adult and the
       *  transfer is still parked — celebratory framing, same link. */
      handover?: boolean;
      href: string;
    }
  | {
      kind: 'consent_gap';
      id: string;
      athlete: QueueAthlete;
      consentState: Extract<ConsentState, 'none' | 'rejected'>;
      href: string;
    }
  | {
      kind: 'credentials_gap';
      id: string;
      athlete: QueueAthlete;
      href: string;
    }
  | {
      /** A sent-back item (status = changes_requested, mig 129): the ball is
       *  in the CHILD's court — non-actionable, gray, sorted last, shown so
       *  the parent never wonders where the post went. */
      kind: 'waiting_on_child';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      contentKind: 'post' | 'comment';
    }
  | {
      /** First-contact hold (mig 131): someone new wants to message the
       *  child. Inline Approve/Deny via the contacts POST; `requester.id`
       *  is the contactProfileId the decision takes. */
      kind: 'contact_request';
      id: string;
      athlete: QueueAthlete;
      /** The child's held_at — drives the aging badge. */
      createdAt: string;
      requester: QueuePerson;
      conversationId: string;
    }
  | {
      /** Age-preset prompt (Wave 4, mig 133): the child crossed the legal
       *  threshold and the CALLER's older overrides would change something.
       *  `id` is the eligible_notified transfer row; Apply/Keep POST to the
       *  age-preset decision route. */
      kind: 'age_preset_prompt';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      changes: Array<{ field: string; from: string; to: string }>;
    }
  | {
      /** Risk signal (Wave 7, mig 137): a heuristic, metadata-only "worth a
       *  look" row. Non-accusatory by contract — the hub renders it with
       *  signalCopy()'s calm phrasing and a single Got-it acknowledge via
       *  PATCH /api/guardian/risk-signals/<id>. */
      kind: 'risk_signal';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      signalKind: 'new_contact_burst' | 'message_volume_spike' | 'report_filed' | 'late_night_activity';
    }
  | {
      /** Pending roster offer for a child (0.10, either-approves) — inline
       *  accept via PATCH /api/{side}s/<org.id>/roster {action:'accept',
       *  profileId} or decline via DELETE ?profileId=&as=guardian. `id` is
       *  the memberships row. */
      kind: 'roster_invite';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      org: { side: OrgKind; id: string; name: string };
    }
  | {
      /** Photo-consent ask (phase 4 R4, mig 159): an ACTIVE roster
       *  membership of a supervised child whose photo_consent was never
       *  answered (NULL). Allow / not-now via PATCH /api/{side}s/<org.id>
       *  /roster {action:'set_photo_consent', profileId, consent}. `id`
       *  is the memberships row. */
      kind: 'photo_consent';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      org: { side: OrgKind; id: string; name: string };
    }
  | {
      /** Pending event invite for a child — inline respond-as-child via
       *  POST /api/calendar/events/<event.id>/respond. `id` is the guest
       *  row (unique per child+event). */
      kind: 'calendar_invite';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      event: {
        id: string;
        title: string;
        starts_at: string;
        ends_at: string;
        all_day: boolean;
        timezone: string;
      };
    }
  | {
      /** Family console Controls (323): the athlete asked for one step more
       *  freedom on a row. Allow / Not yet via
       *  POST /api/guardian/control-asks/<id>. `row` and `requestedLevel`
       *  are ControlRow / ControlLevel values (src/lib/family/controls.ts). */
      kind: 'control_ask';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      row: string;
      requestedLevel: string;
    }
  | {
      /** Co-managers (327): the other guardian wants to loosen Controls and
       *  the family asked that both agree. Agree / Not yet via
       *  POST /api/guardian/control-agreements/<id>. */
      kind: 'control_agreement';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      requestedByName: string;
      /** The applyControls input being asked for, or `unlock` (328). */
      change: { rows?: Record<string, string>; preset?: string; unlock?: boolean };
    }
  | {
      /** Club-verified adults (328): staff who joined a club the athlete is
       *  on the roster of. Pre-approve / Ask each time via
       *  PATCH /api/guardian/athletes/<id>/safety. Guardians only. */
      kind: 'club_coach';
      /** `<athlete id>:<coach id>`. */
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      coach: { id: string; name: string; avatarUrl: string | null };
      orgName: string;
      setting: 'ask' | 'pre_approved';
    }
  | {
      /** Who's taking them (329): an event in the next 24 hours nobody is
       *  taking the athlete to. I will / Ask [name] via
       *  POST /api/guardian/athletes/<id>/rides. A guardian or a helper
       *  with Schedule. */
      kind: 'ride_needed';
      /** `<athlete id>:<event id>`. */
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      event: { id: string; title: string; starts_at: string };
      /** True when another manager asked THIS viewer. */
      askedYou: boolean;
      askTarget: { id: string; firstName: string } | null;
    }
  | {
      /** Live events (329): the athlete is in a live round. Watch opens
       *  /live/<id>. Guardians only. */
      kind: 'athlete_live';
      /** The group post id. */
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      title: string;
      canWatch: boolean;
    }
  | {
      /** Co-chat (326): a chat the athlete may only have with a guardian in
       *  it is waiting for one to join. Join / Decline via
       *  POST /api/guardian/athletes/<athlete>/cochats/<id>. `title` is the
       *  adult's name, or the group's. */
      kind: 'cochat_request';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      group: boolean;
      title: string;
    }
  | {
      /** Co-posting (324): a guardian's post for the athlete is waiting for
       *  the ATHLETE's OK. Not the guardian's move: shown so nothing
       *  vanishes, never counted. The guardian can cancel it (DELETE). */
      kind: 'copost_waiting';
      id: string;
      athlete: QueueAthlete;
      createdAt: string;
      caption: string | null;
      thumbnailUrl: string | null;
    };

// ── Route row shapes ─────────────────────────────────────────────────────────
// Raw-ish rows as the batched queries return them. Supabase embeds can come
// back object OR single-element array; the shaper guards both.

export interface RosterRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  supervision_state: string | null;
  /** Wave 4 (age-preset prompts) — present when the route selects them. */
  visibility?: string | null;
  messaging_permission?: string | null;
  comment_moderation?: string | null;
  dob?: string | null;
  jurisdiction?: string | null;
}

export interface QueuePostRow {
  id: string;
  profile_id: string;
  caption: string | null;
  created_at: string;
  status: string;
  mediaCount: number;
  thumbnailUrl: string | null;
}

export interface QueueCommentRow {
  id: string;
  profile_id: string;
  content: string | null;
  created_at: string;
  status: string;
}

export interface QueueFollowRow {
  id: string;
  following_id: string;
  message: string | null;
  created_at: string;
  follower:
    | { id: string; first_name: string | null; last_name: string | null; full_name: string | null; handle: string | null; avatar_url: string | null }
    | Array<{ id: string; first_name: string | null; last_name: string | null; full_name: string | null; handle: string | null; avatar_url: string | null }>
    | null;
}

function unwrapEmbed<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

// ── First-contact holds (Wave 3, mig 131) ────────────────────────────────────

export interface RawHeldRow {
  conversation_id: string;
  profile_id: string;
  held_at: string;
  conversations:
    | { type: string }
    | Array<{ type: string }>
    | null;
}

export interface RawCounterpartRow {
  conversation_id: string;
  profile_id: string;
  profiles:
    | { id: string; first_name: string | null; last_name: string | null; full_name: string | null; handle: string | null; avatar_url: string | null }
    | Array<{ id: string; first_name: string | null; last_name: string | null; full_name: string | null; handle: string | null; avatar_url: string | null }>
    | null;
}

export interface QueueHeldContactRow {
  childProfileId: string;
  heldAt: string;
  conversationId: string;
  requester: QueuePerson;
}

/** Join the held child rows to their conversation counterparts — pure,
 *  embed-guarded; non-direct conversations and orphan rows drop. */
export function buildHeldContactRows(
  heldRows: RawHeldRow[],
  counterpartRows: RawCounterpartRow[]
): QueueHeldContactRow[] {
  const counterpartByConv = new Map<string, RawCounterpartRow>();
  for (const row of counterpartRows) counterpartByConv.set(row.conversation_id, row);
  const out: QueueHeldContactRow[] = [];
  for (const held of heldRows) {
    const conv = unwrapEmbed(held.conversations);
    if (conv?.type !== 'direct') continue;
    const counterpart = counterpartByConv.get(held.conversation_id);
    const profile = counterpart ? unwrapEmbed(counterpart.profiles) : null;
    if (!counterpart || !profile) continue;
    out.push({
      childProfileId: held.profile_id,
      heldAt: held.held_at,
      conversationId: held.conversation_id,
      requester: {
        id: profile.id,
        name: formatDisplayName(profile.first_name, null, profile.last_name, profile.full_name),
        handle: profile.handle,
        avatarUrl: profile.avatar_url,
      },
    });
  }
  return out;
}

// ── Calendar invites (Wave 2 PR 4) ───────────────────────────────────────────

interface InviteEventEmbed {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  timezone: string;
  status: string;
}

export interface RawInviteRow {
  id: string;
  profile_id: string;
  created_at: string;
  events: InviteEventEmbed | InviteEventEmbed[] | null;
}

export interface QueueInviteRow {
  id: string;
  profile_id: string;
  created_at: string;
  event: Omit<InviteEventEmbed, 'status'>;
}

/** Pending roster offer (0.10) — the memberships row plus the org name the
 *  route resolves in one batched lookup. */
export interface QueueRosterOfferRow {
  id: string;
  profile_id: string;
  org_id: string | null;
  org?: OrgKindEmbed;
  joined_at: string;
  orgName: string;
}

/** Unanswered photo-consent membership (phase 4 R4) — the same row shape;
 *  the route pre-filters to ACTIVE org-roster rows with photo_consent
 *  NULL for SUPERVISED children (pre-159 degrades to none). */
export type QueuePhotoConsentRow = QueueRosterOfferRow;

/** Unwrap the events!inner embed (object OR array) and keep only invites a
 *  guardian can still act on: event active and not already over. */
export function flattenInviteRows(rows: RawInviteRow[], nowMs: number): QueueInviteRow[] {
  const out: QueueInviteRow[] = [];
  for (const row of rows) {
    const event = unwrapEmbed(row.events);
    if (!event) continue;
    if (event.status === 'cancelled') continue;
    if (Date.parse(event.ends_at) <= nowMs) continue;
    out.push({
      id: row.id,
      profile_id: row.profile_id,
      created_at: row.created_at,
      event: {
        id: event.id,
        title: event.title,
        starts_at: event.starts_at,
        ends_at: event.ends_at,
        all_day: event.all_day,
        timezone: event.timezone,
      },
    });
  }
  return out;
}

/** Unacknowledged risk_signals rows as the route selects them (Wave 7). */
export interface QueueRiskRow {
  id: string;
  profile_id: string;
  kind: 'new_contact_burst' | 'message_volume_spike' | 'report_filed' | 'late_night_activity';
  created_at: string;
}

function toQueueAthlete(row: RosterRow): QueueAthlete {
  return {
    id: row.id,
    name: formatDisplayName(row.first_name, null, row.last_name, row.full_name),
    handle: row.handle,
    avatarUrl: row.avatar_url,
  };
}

/**
 * Reduce the batched query results into the ordered queue.
 *
 * `consentRows` MUST arrive ordered created_at DESC (append-only table, first
 * row per profile wins — same contract as buildAthleteSummaries).
 *
 * Ordering: content items (posts + comments interleaved) oldest first, then
 * follow requests oldest first, then transfer steps, consent gaps and
 * credentials gaps in roster order. Content ages; setup gaps don't.
 */
export function buildQueueItems(
  roster: RosterRow[],
  posts: QueuePostRow[],
  comments: QueueCommentRow[],
  follows: QueueFollowRow[],
  consentRows: Array<{ profile_id: string; action: string }>,
  supervisedRows: Array<{ user_id: string; profile_id: string }>,
  transferRows: Array<{
    profile_id: string;
    state: string;
    /** Wave 4: eligible_notified rows carry the age-preset rider. */
    id?: string;
    created_at?: string;
    age_preset_prompt?: string | null;
    /** Wave 8: set once the athlete hit adulthood still parked. */
    handover_prompted_at?: string | null;
  }>,
  invites: QueueInviteRow[] = [],
  heldContacts: QueueHeldContactRow[] = [],
  policy: HouseholdPolicy | null = null,
  riskRows: QueueRiskRow[] = [],
  rosterOffers: QueueRosterOfferRow[] = [],
  photoConsentAsks: QueuePhotoConsentRow[] = [],
  controlAsks: Array<{ id: string; profileId: string; row: string; requestedLevel: string; createdAt: string }> = [],
  coChatRequests: Array<{ conversationId: string; athleteId: string; group: boolean; title: string; createdAt: string }> = [],
  agreements: Array<{ id: string; profileId: string; requestedByName: string; change: { rows?: Record<string, string>; preset?: string; unlock?: boolean }; createdAt: string }> = [],
  newCoaches: Array<{ athleteId: string; coachId: string; coachName: string; coachAvatarUrl: string | null; orgName: string; setting: 'ask' | 'pre_approved'; joinedAt: string }> = [],
  ridesNeeded: Array<{ athleteId: string; event: { id: string; title: string; starts_at: string }; state: { kind: string }; askTarget: { id: string; firstName: string } | null }> = [],
  liveRounds: Array<{ athleteId: string; roundId: string; title: string; startedAt: string; canWatch: boolean }> = []
): QueueItem[] {
  const athletesById = new Map<string, RosterRow>();
  for (const row of roster) athletesById.set(row.id, row);

  const consentState = new Map<string, ConsentState>();
  for (const row of consentRows) {
    if (!athletesById.has(row.profile_id) || consentState.has(row.profile_id)) continue;
    consentState.set(row.profile_id, stateFromAction(row.action));
  }
  const stateOf = (profileId: string): ConsentState => consentState.get(profileId) ?? 'none';

  const hasLogin = new Set<string>();
  for (const row of supervisedRows) {
    // Only a SELF row means the child has credentials (rollup rule).
    if (row.user_id === row.profile_id) hasLogin.add(row.profile_id);
  }

  const content: QueueItem[] = [];
  // Sent-back items (changes_requested, mig 129) are the CHILD's to act on —
  // they render as muted informational rows after everything actionable.
  const waiting: QueueItem[] = [];
  for (const post of posts) {
    const athlete = athletesById.get(post.profile_id);
    if (!athlete) continue;
    if (post.status === 'pending_athlete_ok') {
      waiting.push({
        kind: 'copost_waiting',
        id: post.id,
        athlete: toQueueAthlete(athlete),
        createdAt: post.created_at,
        caption: post.caption,
        thumbnailUrl: post.thumbnailUrl,
      });
      continue;
    }
    if (post.status === 'changes_requested') {
      waiting.push({
        kind: 'waiting_on_child',
        id: post.id,
        athlete: toQueueAthlete(athlete),
        createdAt: post.created_at,
        contentKind: 'post',
      });
      continue;
    }
    content.push({
      kind: 'approve_post',
      id: post.id,
      athlete: toQueueAthlete(athlete),
      createdAt: post.created_at,
      caption: post.caption,
      mediaCount: post.mediaCount,
      thumbnailUrl: post.thumbnailUrl,
      consentBlocked: stateOf(post.profile_id) !== 'approved',
      href: `/app/guardian/approvals?athlete=${post.profile_id}`,
    });
  }
  for (const comment of comments) {
    const athlete = athletesById.get(comment.profile_id);
    if (!athlete) continue;
    if (comment.status === 'changes_requested') {
      waiting.push({
        kind: 'waiting_on_child',
        id: comment.id,
        athlete: toQueueAthlete(athlete),
        createdAt: comment.created_at,
        contentKind: 'comment',
      });
      continue;
    }
    content.push({
      kind: 'release_comment',
      id: comment.id,
      athlete: toQueueAthlete(athlete),
      createdAt: comment.created_at,
      excerpt: comment.content,
      consentBlocked: stateOf(comment.profile_id) !== 'approved',
      href: `/app/guardian/approvals?athlete=${comment.profile_id}`,
    });
  }
  content.sort((a, b) => {
    const aAt = 'createdAt' in a ? a.createdAt : '';
    const bAt = 'createdAt' in b ? b.createdAt : '';
    return aAt.localeCompare(bAt);
  });

  const followItems: QueueItem[] = [];
  for (const row of follows) {
    const athlete = athletesById.get(row.following_id);
    const follower = unwrapEmbed(row.follower);
    if (!athlete || !follower) continue;
    followItems.push({
      kind: 'follow_request',
      id: row.id,
      athlete: toQueueAthlete(athlete),
      createdAt: row.created_at,
      follower: {
        id: follower.id,
        name: formatDisplayName(follower.first_name, null, follower.last_name, follower.full_name),
        handle: follower.handle,
        avatarUrl: follower.avatar_url,
      },
      message: row.message,
    });
  }
  followItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  // Roster offers (0.10) — decide items like follows; org name resolved by
  // the route's one batched lookup.
  const rosterItems: QueueItem[] = [];
  for (const row of rosterOffers) {
    const athlete = athletesById.get(row.profile_id);
    const orgId = orgIdOf(row);
    if (!athlete || !orgId) continue;
    rosterItems.push({
      kind: 'roster_invite',
      id: row.id,
      athlete: toQueueAthlete(athlete),
      createdAt: row.joined_at,
      org: { side: orgKindOf(row) ?? 'club', id: orgId, name: row.orgName },
    });
  }
  rosterItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  // Photo-consent asks (phase 4 R4): setup-gap-like — they don't age, so
  // they sit with the decide items right after roster invites.
  const photoConsentItems: QueueItem[] = [];
  for (const row of photoConsentAsks) {
    const athlete = athletesById.get(row.profile_id);
    const orgId = orgIdOf(row);
    if (!athlete || !orgId) continue;
    photoConsentItems.push({
      kind: 'photo_consent',
      id: row.id,
      athlete: toQueueAthlete(athlete),
      createdAt: row.joined_at,
      org: { side: orgKindOf(row) ?? 'club', id: orgId, name: row.orgName },
    });
  }
  photoConsentItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  const contactItems: QueueItem[] = [];
  for (const row of heldContacts) {
    const athlete = athletesById.get(row.childProfileId);
    if (!athlete) continue;
    contactItems.push({
      kind: 'contact_request',
      id: `contact-${row.childProfileId}-${row.requester.id}`,
      athlete: toQueueAthlete(athlete),
      createdAt: row.heldAt,
      requester: row.requester,
      conversationId: row.conversationId,
    });
  }
  contactItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  // Risk signals (Wave 7): safety-adjacent, so they sit right after the
  // contact requests — but they are observations, not requests, and the
  // only action is acknowledging.
  const riskItems: QueueItem[] = [];
  for (const row of riskRows) {
    const athlete = athletesById.get(row.profile_id);
    if (!athlete) continue;
    riskItems.push({
      kind: 'risk_signal',
      id: row.id,
      athlete: toQueueAthlete(athlete),
      createdAt: row.created_at,
      signalKind: row.kind,
    });
  }
  riskItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  // Age-preset prompts (Wave 4): derived from the eligible_notified row's
  // rider, but only when the CALLER's own older overrides would actually
  // change something — a co-guardian without a differing preset sees nothing.
  const ageItems: QueueItem[] = [];
  for (const row of transferRows) {
    if (row.state !== 'eligible_notified' || row.age_preset_prompt !== 'pending' || !row.id) continue;
    const athlete = athletesById.get(row.profile_id);
    if (!athlete) continue;
    const changes = agePresetChanges(
      {
        visibility: athlete.visibility ?? null,
        messaging_permission: athlete.messaging_permission ?? null,
        comment_moderation: athlete.comment_moderation ?? null,
      },
      policy
    );
    if (changes.length === 0) continue;
    ageItems.push({
      kind: 'age_preset_prompt',
      id: row.id,
      athlete: toQueueAthlete(athlete),
      createdAt: row.created_at ?? '',
      changes,
    });
  }
  ageItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  const inviteItems: QueueItem[] = [];
  for (const row of invites) {
    const athlete = athletesById.get(row.profile_id);
    if (!athlete) continue;
    inviteItems.push({
      kind: 'calendar_invite',
      id: row.id,
      athlete: toQueueAthlete(athlete),
      createdAt: row.created_at,
      event: row.event,
    });
  }
  inviteItems.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );

  const tail: QueueItem[] = [];
  for (const row of transferRows) {
    const athlete = athletesById.get(row.profile_id);
    if (!athlete) continue;
    // Handover moment (Wave 8): an adult athlete's parked transfer gets a
    // standing celebratory row until the ceremony actually starts.
    const handover = row.state === 'eligible_notified' && !!row.handover_prompted_at;
    if (!handover && !TRANSFER_NEEDS_GUARDIAN.has(row.state)) continue;
    tail.push({
      kind: 'transfer_step',
      id: `transfer-${row.profile_id}`,
      athlete: toQueueAthlete(athlete),
      state: row.state,
      ...(handover ? { handover: true } : {}),
      href: `/app/transfer/${row.profile_id}`,
    });
  }
  for (const row of roster) {
    if (row.supervision_state !== 'supervised') continue;
    const state = stateOf(row.id);
    if (state === 'none' || state === 'rejected') {
      tail.push({
        kind: 'consent_gap',
        id: `consent-${row.id}`,
        athlete: toQueueAthlete(row),
        consentState: state,
        href: `/app/guardian/consent/${row.id}`,
      });
    }
  }
  for (const row of roster) {
    if (row.supervision_state !== 'supervised' || hasLogin.has(row.id)) continue;
    tail.push({
      kind: 'credentials_gap',
      id: `login-${row.id}`,
      athlete: toQueueAthlete(row),
      href: `/app/guardian/credentials/${row.id}`,
    });
  }

  waiting.sort((a, b) =>
    ('createdAt' in a ? a.createdAt : '').localeCompare('createdAt' in b ? b.createdAt : '')
  );
  // Controls asks (323): oldest first, with the other things to decide.
  const askItems: QueueItem[] = [];
  for (const ask of controlAsks) {
    const athlete = athletesById.get(ask.profileId);
    if (!athlete || athlete.supervision_state !== 'supervised') continue;
    askItems.push({
      kind: 'control_ask',
      id: ask.id,
      athlete: toQueueAthlete(athlete),
      createdAt: ask.createdAt,
      row: ask.row,
      requestedLevel: ask.requestedLevel,
    });
  }

  // Co-chat requests (326): with the contact requests they replace.
  const coChatItems: QueueItem[] = [];
  for (const req of coChatRequests) {
    const athlete = athletesById.get(req.athleteId);
    if (!athlete || athlete.supervision_state !== 'supervised') continue;
    coChatItems.push({
      kind: 'cochat_request',
      id: req.conversationId,
      athlete: toQueueAthlete(athlete),
      createdAt: req.createdAt,
      group: req.group,
      title: req.title,
    });
  }

  // Control agreements (327).
  const agreementItems: QueueItem[] = [];
  for (const a of agreements) {
    const athlete = athletesById.get(a.profileId);
    if (!athlete || athlete.supervision_state !== 'supervised') continue;
    agreementItems.push({ kind: 'control_agreement', id: a.id, athlete: toQueueAthlete(athlete), createdAt: a.createdAt, requestedByName: a.requestedByName, change: a.change });
  }

  // New club coaches (328).
  const coachItems: QueueItem[] = [];
  for (const c of newCoaches) {
    const athlete = athletesById.get(c.athleteId);
    if (!athlete || athlete.supervision_state !== 'supervised') continue;
    coachItems.push({
      kind: 'club_coach', id: `${c.athleteId}:${c.coachId}`, athlete: toQueueAthlete(athlete), createdAt: c.joinedAt,
      coach: { id: c.coachId, name: c.coachName, avatarUrl: c.coachAvatarUrl }, orgName: c.orgName, setting: c.setting,
    });
  }

  // Who's taking them, and live rounds (329).
  const rideItems: QueueItem[] = [];
  for (const r of ridesNeeded) {
    const athlete = athletesById.get(r.athleteId);
    if (!athlete || athlete.supervision_state !== 'supervised') continue;
    rideItems.push({
      kind: 'ride_needed', id: `${r.athleteId}:${r.event.id}`, athlete: toQueueAthlete(athlete), createdAt: r.event.starts_at,
      event: r.event, askedYou: r.state.kind === 'asked', askTarget: r.askTarget,
    });
  }
  const liveItems: QueueItem[] = [];
  for (const l of liveRounds) {
    const athlete = athletesById.get(l.athleteId);
    if (!athlete || athlete.supervision_state !== 'supervised') continue;
    liveItems.push({ kind: 'athlete_live', id: l.roundId, athlete: toQueueAthlete(athlete), createdAt: l.startedAt, title: l.title, canWatch: l.canWatch });
  }

  // Safety alerts sit at the very top (SPEC 2.8: "a red card at the top of
  // Needs you"), above even a live round.
  return [...riskItems, ...liveItems, ...content, ...followItems, ...rosterItems, ...photoConsentItems, ...contactItems, ...coChatItems, ...agreementItems, ...coachItems, ...rideItems, ...askItems, ...ageItems, ...inviteItems, ...tail, ...waiting];
}
