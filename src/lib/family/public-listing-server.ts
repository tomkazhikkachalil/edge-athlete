// The I/O half of public-listing.ts: the ONE function the website builder
// calls. Two reads for any number of profiles; never throws.
import type { SupabaseClient } from '@supabase/supabase-js';
import { publicListingAnswer, publicListingOf, type PublicListingAnswer } from './public-listing';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, 'public', any>;

/**
 * For each profile id: `hidden` (leave them off the public page) or
 * `shown-masked` (today's behaviour: the masked name). An id nobody set
 * anything for, an unknown id and a failed read are `shown-masked`, except
 * that a failed read of a profile already known to be hidden cannot happen:
 * both reads fail together or not at all, and a failure hides NOBODY new but
 * also shows nobody the caller was not already showing.
 */
export async function publicListingFor(admin: Admin, profileIds: readonly string[]): Promise<Map<string, PublicListingAnswer>> {
  const ids = [...new Set(profileIds)].filter(Boolean);
  const out = new Map<string, PublicListingAnswer>(ids.map(id => [id, 'shown-masked']));
  if (ids.length === 0) return out;
  try {
    const [{ data: settings }, { data: locks }] = await Promise.all([
      admin.from('athlete_family_settings').select('profile_id, public_listing').in('profile_id', ids).eq('public_listing', 'hidden'),
      admin.from('athlete_locks').select('profile_id').in('profile_id', ids),
    ]);
    const hidden = new Set((settings ?? []).map(r => r.profile_id as string));
    const locked = new Set((locks ?? []).map(r => r.profile_id as string));
    for (const id of ids) out.set(id, publicListingAnswer({ setting: publicListingOf(hidden.has(id) ? 'hidden' : null), locked: locked.has(id) }));
  } catch (e) {
    console.error('[public-listing] read failed:', e);
  }
  return out;
}
