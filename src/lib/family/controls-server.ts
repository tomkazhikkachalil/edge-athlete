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
  levelAllowed,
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
  | { ok: false; reason: 'not_supervised' | 'invalid' | 'update_failed' };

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
  }

  const state = await readControlsState(admin, profileId);
  if (!state) return { ok: false, reason: 'update_failed' };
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
