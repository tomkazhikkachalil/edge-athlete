// The ONE reader and the ONE writer of `guardian_profile_switches` (339), and
// the one place a route asks "what age may a visitor see?". The table is
// service role only: a supervised child cannot turn the switch on with a
// direct table call — the guardian Controls route decides.

import type { SupabaseClient } from '@supabase/supabase-js';
import { ageForViewer, SHOW_AGE_AUDIT_FIELD } from './age';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is untyped across the app
type Admin = SupabaseClient<any, 'public', any>;

/** The guardian's switch for a supervised athlete. A failed read answers false: an outage never shows a child's age. */
export async function readGuardianShowsAge(admin: Admin, profileId: string): Promise<boolean> {
  const { data: row, error } = await admin.from('guardian_profile_switches').select('show_age').eq('profile_id', profileId).maybeSingle();
  if (error) console.error('[age] guardian switch read failed:', error.message);
  return !error && (row as { show_age?: boolean | null } | null)?.show_age === true;
}

/**
 * The age a VISITOR may see on this profile, or null. The caller has already
 * decided the visitor may see the profile. `supervisionState` is passed when
 * the caller holds it; left out, it is read here. The switch is read only for
 * a supervised profile that has a date of birth.
 */
export async function ageForVisitors(
  admin: Admin,
  profileId: string,
  dob: string | null | undefined,
  supervisionState?: string | null,
): Promise<number | null> {
  if (!dob) return null;
  let state = supervisionState;
  if (state === undefined) {
    const { data, error } = await admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle();
    // A failed read is treated as a child's profile: nothing is shown.
    if (error) return null;
    state = (data as { supervision_state?: string | null } | null)?.supervision_state ?? null;
  }
  const supervised = state === 'supervised';
  const guardianShowsAge = supervised ? await readGuardianShowsAge(admin, profileId) : false;
  return ageForViewer({ dob, supervised, guardianShowsAge }, false, new Date());
}

/**
 * A guardian shows, or hides again, a supervised athlete's age. The caller has
 * already checked the guardian's seat and the lock. The change goes to the
 * family's safety feed and shared record (best-effort, like every other
 * Controls change). Returns the value now stored, or null when the write failed.
 */
export async function setGuardianShowsAge(admin: Admin, actorId: string, profileId: string, show: boolean): Promise<boolean | null> {
  const before = await readGuardianShowsAge(admin, profileId);
  if (before === show) return show;
  const { error } = await admin
    .from('guardian_profile_switches')
    .upsert({ profile_id: profileId, show_age: show, updated_by: actorId, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' });
  if (error) {
    console.error('[age] guardian switch write failed:', error.message);
    return null;
  }
  const { error: auditError } = await admin.from('safety_settings_audit').insert({
    profile_id: profileId,
    actor_id: actorId,
    field: SHOW_AGE_AUDIT_FIELD,
    old_value: before ? 'on' : 'off',
    new_value: show ? 'on' : 'off',
  });
  if (auditError) console.error('[age] audit insert failed:', auditError.message);
  try {
    const { recordFamilyActivity } = await import('../family/managers-server');
    await recordFamilyActivity(admin, profileId, actorId, 'controls_changed', { rows: [SHOW_AGE_AUDIT_FIELD], to: { [SHOW_AGE_AUDIT_FIELD]: show ? 'on' : 'off' } });
  } catch (e) {
    console.error('[age] family record failed:', e);
  }
  return show;
}
