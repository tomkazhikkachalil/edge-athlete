import type { SupabaseClient } from '@supabase/supabase-js';
import type { UnitSystem } from './unit-prefs';

/**
 * The ONE writer of the account's unit system (293): one word onto the
 * ACCOUNT's own profile row. The caller (PATCH /api/settings/units) has
 * already run the zod enum — this stores exactly what it is given, like the
 * favourites and theme-prefs routes.
 */
export async function writeUnitSystem(
  client: SupabaseClient,
  profileId: string,
  sys: UnitSystem,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await client
    .from('profiles')
    .update({ unit_system: sys })
    .eq('id', profileId);
  if (error) {
    console.error('[units] writeUnitSystem failed:', error.message);
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/**
 * The ONE writer of the account's lifting unit (340): 'lb' or 'kg' onto the
 * ACCOUNT's own profile row. Nothing stored in a workout is converted: the
 * choice only decides what every lifted weight is shown in.
 */
export async function writeLiftUnit(
  client: SupabaseClient,
  profileId: string,
  unit: 'lb' | 'kg',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await client
    .from('profiles')
    .update({ lift_unit: unit })
    .eq('id', profileId);
  if (error) {
    console.error('[units] writeLiftUnit failed:', error.message);
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/** The account's lifting unit for a server rule (a routine start). Null when not chosen, or when the read fails. */
export async function readLiftUnit(client: SupabaseClient, profileId: string): Promise<'lb' | 'kg' | null> {
  const { data, error } = await client.from('profiles').select('lift_unit').eq('id', profileId).maybeSingle();
  if (error) return null;
  const raw = (data as { lift_unit?: unknown } | null)?.lift_unit;
  return raw === 'lb' || raw === 'kg' ? raw : null;
}
