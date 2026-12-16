// The ONE reader and the ONE writer of `training_settings` (336). The table is
// service role only: the browser cannot write it, so a supervised child cannot
// switch suggestions on with a direct table call — the API decides.

import type { SupabaseClient } from '@supabase/supabase-js';
import { guardianAllows, settingsOfRow, WEIGHT_SUGGESTIONS_AUDIT_FIELD, type TrainingSettings, type TrainingSettingsRow } from './training-settings';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is untyped across the app
type Admin = SupabaseClient<any, 'public', any>;

const COLS = 'suggestions_enabled, rir_calibrated, rir_calibration_error, rir_calibration_session, weight_step, weight_on_charts, guardian_allows';

/** The profile's settings; defaults when it has no row yet. A read error reads as the defaults (suggestions off), said in the log. */
export async function readTrainingSettings(admin: Admin, profileId: string): Promise<TrainingSettings> {
  const [{ data: row, error }, { data: profile }] = await Promise.all([
    admin.from('training_settings').select(COLS).eq('profile_id', profileId).maybeSingle(),
    admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle(),
  ]);
  if (error) console.error('[training-settings] read failed:', error.message);
  const supervised = (profile as { supervision_state?: string | null } | null)?.supervision_state === 'supervised';
  return settingsOfRow(error ? null : (row as TrainingSettingsRow | null), supervised);
}

/** Upsert the given columns for the profile. */
export async function writeTrainingSettings(admin: Admin, profileId: string, columns: TrainingSettingsRow): Promise<boolean> {
  const { error } = await admin.from('training_settings').upsert({ profile_id: profileId, ...columns, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' });
  if (error) console.error('[training-settings] write failed:', error.message);
  return !error;
}

/** The guardian's switch for a supervised athlete (338). A failed read answers false: an outage never allows. */
export async function readGuardianAllows(admin: Admin, profileId: string): Promise<boolean> {
  const { data: row, error } = await admin.from('training_settings').select('guardian_allows').eq('profile_id', profileId).maybeSingle();
  if (error) console.error('[training-settings] guardian switch read failed:', error.message);
  return !error && guardianAllows(row as TrainingSettingsRow | null);
}

/**
 * A guardian allows, or takes back, weight suggestions for a supervised
 * athlete. The caller has already checked the guardian's seat and the lock.
 * Nothing else in the row is touched: an athlete who had calibrated and
 * switched suggestions on gets them back when the guardian allows again.
 * The change goes to the family's safety feed and shared record (best-effort,
 * like every other Controls change). Returns the value now stored, or null
 * when the write failed.
 */
export async function setGuardianAllows(admin: Admin, actorId: string, profileId: string, allowed: boolean): Promise<boolean | null> {
  const before = await readGuardianAllows(admin, profileId);
  if (before === allowed) return allowed;
  if (!(await writeTrainingSettings(admin, profileId, { guardian_allows: allowed }))) return null;
  const { error: auditError } = await admin.from('safety_settings_audit').insert({
    profile_id: profileId,
    actor_id: actorId,
    field: WEIGHT_SUGGESTIONS_AUDIT_FIELD,
    old_value: before ? 'on' : 'off',
    new_value: allowed ? 'on' : 'off',
  });
  if (auditError) console.error('[training-settings] audit insert failed:', auditError.message);
  try {
    const { recordFamilyActivity } = await import('../family/managers-server');
    await recordFamilyActivity(admin, profileId, actorId, 'controls_changed', { rows: [WEIGHT_SUGGESTIONS_AUDIT_FIELD], to: { [WEIGHT_SUGGESTIONS_AUDIT_FIELD]: allowed ? 'on' : 'off' } });
  } catch (e) {
    console.error('[training-settings] family record failed:', e);
  }
  return allowed;
}
