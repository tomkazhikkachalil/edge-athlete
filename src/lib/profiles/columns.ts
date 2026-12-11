// ── Which profile columns a BROWSER may read (pure) ──────────────────────────
// Row-level security decides which ROWS of `profiles` a caller sees; it says
// nothing about columns. Until Dec 11 2026 the whole table was readable, so
// the public key alone (no login) returned the birth date, e-mail and phone
// of every public profile straight from the database — past every route that
// strips them (found by the Training report's follow-up, devlog Dec 10 2026).
//
// The private columns below are readable by the service role only. A browser
// gets them from a route that checks who is asking:
//   GET /api/profile/private   the signed-in account's own
//   GET /api/profile           the owner's own row
//   /api/guardian/*            a guardian, for a managed athlete
// Every other column is granted to the browser roles one by one (migration
// 341). A NEW column is readable by no browser until it is added to one of
// the two lists here and granted, or left private: `profile-columns.test.ts`
// fails until every live column is in exactly one list.
//
// Not private, on purpose: `unit_system`, `lift_unit` and `favourite_sports`.
// The API hides them from visitors, but they are settings, not personal
// data, and the app reads them on every load to draw the right units.

export const PRIVATE_PROFILE_COLUMNS = ['email', 'phone', 'birthday', 'dob', 'gender', 'postal_code', 'nickname', 'recruiting_profile'] as const;

export type PrivateProfileColumn = (typeof PRIVATE_PROFILE_COLUMNS)[number];

/** Every column a browser role may select, in the table's own order. */
export const BROWSER_PROFILE_COLUMNS = [
  'id', 'first_name', 'last_name', 'location', 'user_type', 'created_at', 'updated_at', 'username', 'full_name', 'bio',
  'height_cm', 'weight_kg', 'class_year', 'social_twitter', 'social_instagram', 'social_facebook', 'avatar_url',
  'weight_unit', 'weight_display', 'display_name', 'sport', 'school', 'coach', 'graduation_year', 'gpa', 'sat_score',
  'act_score', 'visibility', 'middle_name', 'search_vector', 'handle', 'handle_updated_at', 'handle_change_count',
  'messaging_permission', 'onboarded_at', 'cover_url', 'supervision_state', 'jurisdiction', 'minor_threshold_age',
  'dob_locked', 'equipment_prefs', 'social_tiktok', 'theme_prefs', 'comment_moderation', 'place_id', 'city', 'region',
  'region_code', 'country', 'country_code', 'lat', 'lng', 'location_source', 'vitals_privacy', 'deletion_requested_at',
  'household_policy', 'recruiting_status', 'scout_affiliation', 'moderation_state', 'moderation_until',
  'moderation_ticket_id', 'followers_count', 'following_count', 'departed_at', 'avatar_source_url', 'avatar_recipe',
  'cover_source_url', 'cover_recipe', 'favourite_sports', 'unit_system', 'lift_unit',
] as const;

/**
 * The list a browser query names instead of `*` (which the database refuses once a column is private).
 * `search_vector` is the search index: readable, but no screen wants it.
 */
export const BROWSER_PROFILE_SELECT = BROWSER_PROFILE_COLUMNS.filter(c => c !== 'search_vector').join(', ');

/** The private part of a profile row, as `GET /api/profile/private` sends it. */
export type PrivateProfileFields = {
  email: string | null;
  phone: string | null;
  birthday: string | null;
  dob: string | null;
  gender: string | null;
  postal_code: string | null;
  nickname: string | null;
  recruiting_profile: { gpa?: number | null; academic_notes?: string | null; target_level?: string | null } | null;
};

/**
 * A profile as the browser holds it, with the account's own private fields laid over it — what an
 * editor fills its form from. A null field is left off, as the table's own answer would read to a form.
 */
export function withPrivateFields<T extends object>(profile: T, fields: PrivateProfileFields): T {
  const out: Record<string, unknown> = { ...(profile as Record<string, unknown>) };
  for (const c of PRIVATE_PROFILE_COLUMNS) {
    if (fields[c] === null || fields[c] === undefined) delete out[c];
    else out[c] = fields[c];
  }
  return out as T;
}

/** A database row cut down to the private columns; a missing one is null. */
export function privateFieldsOf(row: Record<string, unknown> | null | undefined): PrivateProfileFields {
  const out: Record<string, unknown> = {};
  for (const c of PRIVATE_PROFILE_COLUMNS) out[c] = row?.[c] ?? null;
  return out as PrivateProfileFields;
}
