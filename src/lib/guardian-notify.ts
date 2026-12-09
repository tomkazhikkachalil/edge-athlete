// ── Guardian notification fan-out ─────────────────────────────────────────────
// The family console answers "what needs me?" only when opened; these are the
// push half. Same contract as the shared-round notifiers
// (src/lib/golf/group-notifications.ts): direct inserts on the admin client
// (create_notification's preference gate has no branch for these types and
// would silently drop them), and ALL senders are BEST-EFFORT — a failed
// notification never fails the action that triggered it.
//
// Recipients are always addressed by their OWN user_id, so the existing
// bell/notifications page/RLS need no changes. A supervised child's rows
// reach them on their next PIN login, and the email digest routes a
// synthetic-address child's items to their guardians (sendChildDigest,
// digest-server.ts).

import type { SupabaseClient } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, 'public', any>;

export type GuardianNotificationType =
  | 'post_pending_approval'
  | 'post_approval_result'
  | 'comment_pending_approval'
  | 'comment_approval_result'
  | 'transfer_update'
  | 'consent_result'
  | 'athlete_added'
  // Gap-closure arc (constraint widened in 098; the union grows per round
  // as each type gains a sender — an allowed-but-unsent type is harmless).
  | 'follow_request_guardian'
  | 'follow_update'
  | 'profile_change'
  | 'tag_alert'
  | 'safety_alert'
  // 332: a plain notice to the MANAGED ATHLETE about a guardian's action.
  | 'family_notice'
  // 333: at Heads up, a new adult messaged the athlete for the first time.
  | 'chat_heads_up'
  | 'calendar_alert'
  // Wave 9 (mig 139): carpool coordination on calendar events.
  | 'carpool_offer'
  | 'carpool_update'
  // 0.10 (mig 147): an org offered a supervised athlete a roster spot —
  // either-approves: the guardian queue and the child's own accept both work.
  | 'roster_invite'
  // Phase 5 (mig 163): the registrar placed/released a supervised child.
  | 'org_registration_placed'
  | 'org_registration_released'
  // Phase 6d W2 (mig 173): a supervised child's golf league week — their
  // round counted / the week is final / the window closes tomorrow.
  | 'golf_league_round_counted'
  | 'golf_league_round_confirmed'
  | 'golf_league_window_closing'
  // Phase 6e S6: an org's announcement, copied to a supervised member's guardians.
  | 'league_update'
  | 'club_update'
  // Events program (mig 205): a supervised athlete was invited to an event /
  // an event they played has results — the guardian sees the copy.
  | 'sport_event_invite'
  | 'sport_event_results'
  // Support & Reporting, Spec 1 (mig 222): a supervised athlete's ticket —
  // opened, answered, resolved — copied to the guardians (the parent is the
  // one with the email; My requests shows it to them too).
  | 'ticket_update'
  // Teams & divisions (mig 242): a supervised athlete was added to, moved
  // between, removed from or carried forward on a team roster.
  | 'team_roster'
  // Spec 2 (mig 223): a decision against a supervised athlete — the guardians hear.
  | 'moderation_notice'
  // Play (244): a supervised athlete earned a badge — the guardians see it too;
  // every friend-challenge bell (sent, answered, settled) is copied as well.
  | 'achievement'
  | 'challenge'
  | 'challenge_result'
  // Family console Controls (323): a post or comment that published at
  // Heads up; the athlete asked for more freedom on a row.
  | 'post_heads_up'
  | 'comment_heads_up'
  | 'control_ask'
  | 'control_ask_result'
  | 'copost_request'
  | 'copost_result'
  | 'cochat_request'
  | 'cochat_result'
  // Co-managers (327): one guardian's loosening waits for the other.
  | 'control_agreement_request'
  | 'control_agreement_result';

export interface GuardianNotification {
  type: GuardianNotificationType;
  title: string;
  message?: string | null;
  actionUrl?: string | null;
  actorId?: string | null;
  metadata?: Record<string, unknown>;
}

/** Pure recipient selection: dedupe, drop the excluded actor. Exported for
 *  node tests — the fan-out below is a thin I/O wrapper around it. */
export function guardianRecipients(
  rows: Array<{ user_id: string }>,
  excludeUserId?: string | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.user_id || r.user_id === excludeUserId || seen.has(r.user_id)) continue;
    seen.add(r.user_id);
    out.push(r.user_id);
  }
  return out;
}

/** The supervised athlete's display name, for notification titles. */
export async function profileFirstName(admin: Admin, profileId: string): Promise<string> {
  const { data } = await admin
    .from('profiles')
    .select('first_name, full_name, display_name')
    .eq('id', profileId)
    .maybeSingle();
  return data?.first_name || data?.display_name || data?.full_name || 'Your athlete';
}

/** Notify every guardian of a profile (optionally excluding the acting one). */
export async function notifyGuardians(
  admin: Admin,
  profileId: string,
  n: GuardianNotification,
  excludeUserId?: string | null
): Promise<void> {
  try {
    // Co-managers (327): a helper with the matching ability is told about
    // the requests they can answer, and every manager's own alert choice is
    // followed (managerGetsNotice). Rows as they were before 327 read as a
    // guardian at "all": exactly the old fan-out.
    const [{ data: accessRows }, { data: athlete }] = await Promise.all([
      admin
        .from('profile_access')
        .select('user_id, role, can_schedule, can_approvals, can_chats, alerts')
        .eq('profile_id', profileId)
        .in('role', ['guardian', 'viewer']),
      admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle(),
    ]);
    const { managerGetsNotice } = await import('./family/managers');
    const { FYI_GUARDIAN_TYPES: fyi } = await import('./family/controls');
    const supervised = athlete?.supervision_state === 'supervised';
    const rows = (accessRows ?? []).filter(r =>
      // A guardian of an athlete who is no longer managed is told as before.
      r.role === 'guardian' ? managerGetsNotice(r, n.type, true, fyi) : managerGetsNotice(r, n.type, supervised, fyi)
    );
    const recipients = guardianRecipients(rows, excludeUserId);
    if (recipients.length === 0) return;
    // Family console Controls (323): the Notifications level. FYI types go
    // to guardians only at Together (the default); safety alerts, approvals
    // and requests always go. Only an FYI type costs the read.
    const { FYI_GUARDIAN_TYPES, guardianGetsNotification } = await import('./family/controls');
    if (FYI_GUARDIAN_TYPES.includes(n.type)) {
      const { readControls } = await import('./family/controls-server');
      const controls = await readControls(admin, profileId);
      if (!guardianGetsNotification(controls.notifications, n.type)) return;
    }
    const { error } = await admin.from('notifications').insert(
      recipients.map(user_id => ({
        user_id,
        type: n.type,
        actor_id: n.actorId ?? null,
        title: n.title,
        message: n.message ?? null,
        action_url: n.actionUrl ?? null,
        is_read: false,
        metadata: { profile_id: profileId, ...(n.metadata ?? {}) },
      }))
    );
    if (error) console.error('[GUARDIAN NOTIFY] fan-out failed:', error);
  } catch (e) {
    console.error('[GUARDIAN NOTIFY] fan-out failed:', e);
  }
}

/** Notify one user directly (e.g. the supervised athlete themselves). */
export async function notifyUser(
  admin: Admin,
  userId: string,
  n: GuardianNotification
): Promise<void> {
  try {
    const { error } = await admin.from('notifications').insert({
      user_id: userId,
      type: n.type,
      actor_id: n.actorId ?? null,
      title: n.title,
      message: n.message ?? null,
      action_url: n.actionUrl ?? null,
      is_read: false,
      metadata: n.metadata ?? {},
    });
    if (error) console.error('[GUARDIAN NOTIFY] user notify failed:', error);
  } catch (e) {
    console.error('[GUARDIAN NOTIFY] user notify failed:', e);
  }
}
