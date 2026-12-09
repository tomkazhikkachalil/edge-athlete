// Family console Controls (323): the ONE reader and the ONE writer of
// athlete_controls. The pure rules are in controls.ts; every gate that
// follows a level reads through readControls here.
//
// A read that fails answers the DEFAULTS — every row Together, the strictest
// level and the behaviour before 323 — so an outage can never loosen a rule.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CONTROL_ROWS,
  PRESETS,
  auditFieldFor,
  commentModerationFor,
  defaultControls,
  LEVEL_LABEL,
  ROW_LABEL,
  isControlLevel,
  isControlRow,
  levelAllowed,
  nextFreerLevel,
  postNeedsApproval,
  presetOf,
  resolveControls,
  sendsHeadsUp,
  type ControlLevel,
  type ControlPreset,
  type ControlRow,
  type Controls,
} from './controls';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, 'public', any>;

const ROW_COLUMNS = 'posts, comments, chats_kids, chats_adults, notifications';

/** The levels in force for a supervised athlete. Never throws. */
export async function readControls(
  admin: Admin,
  profileId: string,
  /** Pass profiles.comment_moderation when the caller already holds it. */
  knownCommentModeration?: string | null
): Promise<Controls> {
  try {
    const [{ data: saved, error }, moderation] = await Promise.all([
      admin.from('athlete_controls').select(ROW_COLUMNS).eq('profile_id', profileId).maybeSingle(),
      knownCommentModeration !== undefined
        ? Promise.resolve(knownCommentModeration)
        : admin
            .from('profiles')
            .select('comment_moderation')
            .eq('id', profileId)
            .maybeSingle()
            .then(r => (r.data?.comment_moderation as string | null | undefined) ?? null),
    ]);
    if (error) {
      console.error('[controls] read failed, using defaults:', error);
      return defaultControls(moderation);
    }
    return resolveControls(saved as Partial<Record<ControlRow, unknown>> | null, moderation);
  } catch (e) {
    console.error('[controls] read failed, using defaults:', e);
    return defaultControls(knownCommentModeration ?? null);
  }
}

export interface ControlsState {
  controls: Controls;
  preset: ControlPreset | null;
  /** False until a guardian has saved Controls for this athlete. */
  saved: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  visibility: string | null;
  messagingPermission: string | null;
  supervised: boolean;
  dob: string | null;
}

/** Everything the Controls screens show. Null when the profile is missing. */
export async function readControlsState(admin: Admin, profileId: string): Promise<ControlsState | null> {
  const [{ data: profile }, { data: saved }] = await Promise.all([
    admin
      .from('profiles')
      .select('supervision_state, visibility, messaging_permission, comment_moderation, dob')
      .eq('id', profileId)
      .maybeSingle(),
    admin
      .from('athlete_controls')
      .select(`${ROW_COLUMNS}, updated_at, updated_by`)
      .eq('profile_id', profileId)
      .maybeSingle(),
  ]);
  if (!profile) return null;
  const controls = resolveControls(saved as Partial<Record<ControlRow, unknown>> | null, profile.comment_moderation);
  return {
    controls,
    preset: presetOf(controls, profile.visibility, profile.messaging_permission),
    saved: !!saved,
    updatedAt: (saved?.updated_at as string | undefined) ?? null,
    updatedBy: (saved?.updated_by as string | undefined) ?? null,
    visibility: profile.visibility ?? null,
    messagingPermission: profile.messaging_permission ?? null,
    supervised: profile.supervision_state === 'supervised',
    dob: (profile.dob as string | null) ?? null,
  };
}

export type ApplyControlsResult =
  | {
      ok: true;
      state: ControlsState;
      /** A preset asked for a public profile but consent is not approved: everything else was applied. */
      visibilityHeld: boolean;
    }
  | { ok: false; reason: 'not_supervised' | 'invalid' | 'locked' | 'update_failed' };

/**
 * Change an athlete's Controls: some rows, or a whole preset (which also
 * sets who sees the profile and who can message). Visibility, messaging and
 * the Comments column go through applySafetyPatch — the existing one path
 * for those three — so the consent rule and their audit rows are unchanged.
 */
export async function applyControls(
  admin: Admin,
  /** The acting guardian (audit attribution). */
  actorId: string,
  profileId: string,
  change: { rows?: Partial<Record<ControlRow, ControlLevel>>; preset?: ControlPreset }
): Promise<ApplyControlsResult> {
  const before = await readControlsState(admin, profileId);
  if (!before || !before.supervised) return { ok: false, reason: 'not_supervised' };
  // A locked account's Controls wait for the unlock, whoever asks (the
  // Controls screen, an allowed Ask, an agreed request).
  if (await (await import('./safety-server')).isLocked(admin, profileId)) return { ok: false, reason: 'locked' };

  const preset = change.preset ? PRESETS[change.preset] : null;
  const next: Controls = { ...before.controls, ...(preset?.controls ?? {}), ...(change.rows ?? {}) };
  for (const row of CONTROL_ROWS) {
    if (!levelAllowed(row, next[row])) return { ok: false, reason: 'invalid' };
  }

  // The three existing settings, through their one writer.
  const safety: Record<string, string> = {};
  let visibilityHeld = false;
  if (preset) {
    safety.messaging_permission = preset.messaging_permission;
    if (preset.visibility === 'public' && before.visibility !== 'public') {
      const { getConsentState } = await import('../consent');
      if ((await getConsentState(admin, profileId)) === 'approved') safety.visibility = 'public';
      else visibilityHeld = true;
    } else {
      safety.visibility = preset.visibility;
    }
  }
  safety.comment_moderation = commentModerationFor(next.comments);
  const { applySafetyPatch } = await import('../safety-settings');
  const patched = await applySafetyPatch(admin, actorId, profileId, safety);
  if (!patched.ok) {
    return { ok: false, reason: patched.reason === 'not_supervised' ? 'not_supervised' : 'update_failed' };
  }

  const now = new Date().toISOString();
  const { error } = await admin.from('athlete_controls').upsert(
    { profile_id: profileId, ...next, updated_by: actorId, updated_at: now },
    { onConflict: 'profile_id' }
  );
  if (error) {
    console.error('[controls] upsert failed:', error);
    return { ok: false, reason: 'update_failed' };
  }

  // The safety feed: one row per level that changed. Best-effort, like 091.
  const auditRows = CONTROL_ROWS.filter(row => before.controls[row] !== next[row]).map(row => ({
    profile_id: profileId,
    actor_id: actorId,
    field: auditFieldFor(row),
    old_value: before.controls[row],
    new_value: next[row],
  }));
  if (auditRows.length > 0) {
    const { error: auditError } = await admin.from('safety_settings_audit').insert(auditRows);
    if (auditError) console.error('[controls] audit insert failed:', auditError);
    // Co-managers (327): the shared record.
    const { recordFamilyActivity } = await import('./managers-server');
    await recordFamilyActivity(admin, profileId, actorId, 'controls_changed', {
      rows: auditRows.map(r => r.field),
      // The new level of each row that changed: what the athlete is told.
      to: Object.fromEntries(CONTROL_ROWS.filter(row => before.controls[row] !== next[row]).map(row => [row, next[row]])),
    });
  }

  // An open Ask about a row a guardian has just changed is answered by the
  // change itself (Dec 8 2026): it is withdrawn, so the athlete's "Asked"
  // pill and the guardian's card do not outlive it. An Ask being ALLOWED is
  // already claimed (not pending) before it reaches here. Best-effort.
  const changedRows = CONTROL_ROWS.filter(row => before.controls[row] !== next[row]);
  if (changedRows.length > 0) {
    const { error: askError } = await admin.from('control_asks').update({ status: 'withdrawn' }).eq('profile_id', profileId).eq('status', 'pending').in('control_row', changedRows);
    if (askError) console.error('[controls] ask withdraw failed:', askError);
  }

  const state = await readControlsState(admin, profileId);
  if (!state) return { ok: false, reason: 'update_failed' };

  // Co-chat (326): "Chats with adults" is now a saved Together, and it was
  // not before: the athlete's existing chats with adults follow it (paused
  // until a guardian joins). Best-effort: the send route applies the same
  // rule to any chat this misses.
  if (next.chats_adults === 'together' && (!before.saved || before.controls.chats_adults !== 'together')) {
    try {
      const { sweepForTogether } = await import('./cochat-server');
      await sweepForTogether(admin, profileId, actorId);
    } catch (e) {
      console.error('[controls] co-chat sweep failed:', e);
    }
  }
  return { ok: true, state, visibilityHeld };
}

/**
 * A supervised athlete's own post: held for approval, or published with or
 * without a heads-up to the guardians. Held at Together, and at every level
 * until consent is approved (the promise the approve action already keeps:
 * nothing is visible before consent). Never throws; a failed read holds.
 */
export async function supervisedPostDecision(
  admin: Admin,
  profileId: string
): Promise<{ hold: boolean; headsUp: boolean }> {
  // Lock now (328): while the account is locked every new post waits for a guardian.
  const { isLocked } = await import('./safety-server');
  if (await isLocked(admin, profileId)) return { hold: true, headsUp: false };
  const controls = await readControls(admin, profileId);
  if (controls.posts === 'together') return { hold: true, headsUp: false };
  let consentApproved = false;
  try {
    const { getConsentState } = await import('../consent');
    consentApproved = (await getConsentState(admin, profileId)) === 'approved';
  } catch (e) {
    console.error('[controls] consent read failed, holding the post:', e);
  }
  if (postNeedsApproval(controls.posts, consentApproved)) return { hold: true, headsUp: false };
  return { hold: false, headsUp: sendsHeadsUp(controls.posts) };
}

// ── Ask (SPEC 2.4) ──────────────────────────────────────────────────────────

export interface PendingAsk {
  id: string;
  profileId: string;
  row: ControlRow;
  requestedLevel: ControlLevel;
  createdAt: string;
}

function toAsk(r: { id: string; profile_id: string; control_row: string; requested_level: string; created_at: string }): PendingAsk | null {
  if (!isControlRow(r.control_row) || !isControlLevel(r.requested_level)) return null;
  return { id: r.id, profileId: r.profile_id, row: r.control_row, requestedLevel: r.requested_level, createdAt: r.created_at };
}

/** The open asks of these athletes, oldest first. Never throws. */
export async function readPendingAsks(admin: Admin, profileIds: readonly string[]): Promise<PendingAsk[]> {
  if (profileIds.length === 0) return [];
  try {
    const { data, error } = await admin
      .from('control_asks')
      .select('id, profile_id, control_row, requested_level, created_at')
      .in('profile_id', [...profileIds])
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []).map(toAsk).filter((a): a is PendingAsk => a !== null);
  } catch (e) {
    console.error('[controls] asks read failed:', e);
    return [];
  }
}

export type AskResult =
  | { ok: true; ask: PendingAsk }
  | { ok: false; reason: 'not_supervised' | 'nothing_to_ask' | 'already_asked' | 'failed' };

/** The athlete asks for one step more freedom on a row; every guardian is told. */
export async function createAsk(admin: Admin, profileId: string, row: ControlRow): Promise<AskResult> {
  const state = await readControlsState(admin, profileId);
  if (!state || !state.supervised) return { ok: false, reason: 'not_supervised' };
  const requested = nextFreerLevel(row, state.controls[row]);
  if (!requested) return { ok: false, reason: 'nothing_to_ask' };
  const { data, error } = await admin
    .from('control_asks')
    .insert({ profile_id: profileId, control_row: row, requested_level: requested })
    .select('id, profile_id, control_row, requested_level, created_at')
    .single();
  if (error || !data) {
    // 23505 = the one-pending-ask-per-row index.
    if ((error as { code?: string } | null)?.code === '23505') return { ok: false, reason: 'already_asked' };
    console.error('[controls] ask insert failed:', error);
    return { ok: false, reason: 'failed' };
  }
  const ask = toAsk(data);
  if (!ask) return { ok: false, reason: 'failed' };
  const { notifyGuardians, profileFirstName } = await import('../guardian-notify');
  const childName = await profileFirstName(admin, profileId);
  await notifyGuardians(admin, profileId, {
    type: 'control_ask',
    title: `${childName} asked for more freedom: ${ROW_LABEL[row]}`,
    actionUrl: '/app/guardian',
    actorId: profileId,
    metadata: { ask_id: ask.id, control_row: row, requested_level: requested },
  });
  return { ok: true, ask };
}

/** The pending ask, or null. The route authorises against its profileId. */
export async function readAsk(admin: Admin, askId: string): Promise<(PendingAsk & { status: string }) | null> {
  const { data } = await admin
    .from('control_asks')
    .select('id, profile_id, control_row, requested_level, created_at, status')
    .eq('id', askId)
    .maybeSingle();
  if (!data) return null;
  const ask = toAsk(data);
  return ask ? { ...ask, status: data.status as string } : null;
}

/**
 * A guardian answers an ask. Allow moves the row to the level that was asked
 * for (through applyControls, so it is audited like any other change) unless
 * the row is already that free. The athlete is told either way.
 */
export async function decideAsk(
  admin: Admin,
  actorId: string,
  ask: PendingAsk,
  allow: boolean
): Promise<{ ok: true } | { ok: false; reason: 'gone' | 'failed' }> {
  // Claim the ask first: of two guardians answering at once, one wins.
  const { data: claimed, error } = await admin
    .from('control_asks')
    .update({ status: allow ? 'allowed' : 'declined', decided_by: actorId, decided_at: new Date().toISOString() })
    .eq('id', ask.id)
    .eq('status', 'pending')
    .select('id');
  if (error) {
    console.error('[controls] ask decide failed:', error);
    return { ok: false, reason: 'failed' };
  }
  if (!claimed || claimed.length === 0) return { ok: false, reason: 'gone' };

  if (allow) {
    const state = await readControlsState(admin, ask.profileId);
    const levels: ControlLevel[] = ['together', 'heads_up', 'their_own'];
    const freer = state && levels.indexOf(ask.requestedLevel) > levels.indexOf(state.controls[ask.row]);
    if (freer) {
      const applied = await applyControls(admin, actorId, ask.profileId, { rows: { [ask.row]: ask.requestedLevel } });
      if (!applied.ok) {
        // Put the ask back so it can be answered again.
        await admin.from('control_asks').update({ status: 'pending', decided_by: null, decided_at: null }).eq('id', ask.id);
        return { ok: false, reason: 'failed' };
      }
    }
  }
  const { notifyUser, profileFirstName } = await import('../guardian-notify');
  const guardianName = await profileFirstName(admin, actorId);
  await notifyUser(admin, ask.profileId, {
    type: 'control_ask_result',
    title: allow
      ? `${guardianName} said yes: ${ROW_LABEL[ask.row]} is now ${LEVEL_LABEL[ask.requestedLevel]}`
      : `${guardianName} said not yet: ${ROW_LABEL[ask.row]}`,
    actionUrl: '/settings?tab=privacy',
    actorId,
    metadata: { ask_id: ask.id, control_row: ask.row },
  });
  return { ok: true };
}
