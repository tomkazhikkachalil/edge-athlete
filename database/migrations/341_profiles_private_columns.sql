-- ============================================================================
-- 341: a browser reads `profiles` column by column (Dec 11 2026). Runs on BOTH
--      staging and prod AFTER the code that names its columns is deployed
--      (#1754). This is the one migration that must NOT run ahead of its code.
--
--   Found Dec 10 2026 (the Training report's follow-up; devlog). Row-level
--   security decides which ROWS of `profiles` a caller reads; it says nothing
--   about columns. The read policy is TO public and passes every row with
--   visibility = 'public', and the browser roles held SELECT on the whole
--   table. So the public key alone, with no login, returned the birth date,
--   e-mail, phone, gender and postal code of every public profile straight
--   from the Data API — past every route that strips them for a visitor.
--
--   The model: SELECT on the table is taken from `anon` and `authenticated`
--   and given back one column at a time, for every column EXCEPT eight:
--     email, phone, birthday, dob, gender, postal_code, nickname,
--     recruiting_profile        (PRIVATE_PROFILE_COLUMNS, src/lib/profiles/columns.ts)
--   Those are read by the service role only: the routes, which check who is
--   asking (GET /api/profile/private for the account's own; the owner's
--   /api/profile; the guardian routes).
--   Not private, on purpose: unit_system, lift_unit, favourite_sports. They
--   are settings the app reads on every load, not personal data.
--
--   What still works for a browser: every row it could read before, with
--   every other column; filters and orders on those columns; INSERT, UPDATE
--   and DELETE as before (the policies and 331's guard are untouched but for
--   the one line below). What now fails for a browser, with 42501: selecting,
--   filtering on or ordering by a private column, and `select=*`.
--   No policy, view or function a browser can run reads a private column
--   (checked on staging, Dec 11 2026).
--
--   A NEW column on profiles is readable by NO browser until its migration
--   says `GRANT SELECT (<column>) ON public.profiles TO anon, authenticated;`
--   or it is listed as private. profile-columns.test.ts fails until one of
--   the two is true.
--
--   Also here, the same family of hole on the write side: 331's guard kept
--   dob / birthday against a browser write only on a SUPERVISED row. A row
--   whose date is locked (dob_locked, set at a transfer) but no longer
--   supervised could rewrite its own date through the Data API. The guard now
--   keeps both whenever the date is locked.
--
-- ORDER: the app before #1754 reads its own profile with `select=*`. Run this
--   ahead of that code and every signed-in page loses its profile. Open tabs
--   that loaded the older code must be reloaded once after this runs.
--
-- REVERSAL (restores the old, open state):
--   GRANT SELECT ON public.profiles TO anon, authenticated;
--   NOTIFY pgrst, 'reload schema';
--
-- PRE-FLIGHT (expect: true — the whole table is still readable; after this
--   migration the same query answers false):
--   SELECT has_table_privilege('authenticated', 'public.profiles', 'SELECT');
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 1. The read: the table's SELECT goes, 71 columns come back ──────────────
REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, first_name, last_name, location, user_type, created_at, updated_at, username, full_name, bio,
  height_cm, weight_kg, class_year, social_twitter, social_instagram, social_facebook, avatar_url,
  weight_unit, weight_display, display_name, sport, school, coach, graduation_year, gpa, sat_score,
  act_score, visibility, middle_name, search_vector, handle, handle_updated_at, handle_change_count,
  messaging_permission, onboarded_at, cover_url, supervision_state, jurisdiction, minor_threshold_age,
  dob_locked, equipment_prefs, social_tiktok, theme_prefs, comment_moderation, place_id, city, region,
  region_code, country, country_code, lat, lng, location_source, vitals_privacy, deletion_requested_at,
  household_policy, recruiting_status, scout_affiliation, moderation_state, moderation_until,
  moderation_ticket_id, followers_count, following_count, departed_at, avatar_source_url, avatar_recipe,
  cover_source_url, cover_recipe, favourite_sports, unit_system, lift_unit
) ON public.profiles TO anon, authenticated;

-- ── 2. The write: a locked birth date is kept, supervised or not ────────────
-- 331's function, whole, with one condition widened (the two date lines moved
-- out of the supervised block).
CREATE OR REPLACE FUNCTION public.guard_profile_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
BEGIN
  IF caller NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  NEW.supervision_state := OLD.supervision_state;
  NEW.dob_locked := OLD.dob_locked;
  NEW.moderation_state := OLD.moderation_state;
  NEW.moderation_until := OLD.moderation_until;
  IF OLD.supervision_state = 'supervised' THEN
    NEW.visibility := OLD.visibility;
    NEW.messaging_permission := OLD.messaging_permission;
    NEW.comment_moderation := OLD.comment_moderation;
    NEW.user_type := OLD.user_type;
  END IF;
  IF OLD.supervision_state = 'supervised' OR OLD.dob_locked THEN
    NEW.dob := OLD.dob;
    NEW.birthday := OLD.birthday;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.guard_profile_columns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_profile_columns() TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (341, '341_profiles_private_columns.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 341 APPLIED | false | 0 | 71 | 71 | true | 341
SELECT '341 APPLIED' AS result,
  (has_table_privilege('authenticated', 'public.profiles', 'SELECT') OR has_table_privilege('anon', 'public.profiles', 'SELECT')) AS whole_table_readable_expect_false,
  (SELECT count(*) FROM unnest(ARRAY['email', 'phone', 'birthday', 'dob', 'gender', 'postal_code', 'nickname', 'recruiting_profile']) AS c
     WHERE has_column_privilege('authenticated', 'public.profiles', c, 'SELECT') OR has_column_privilege('anon', 'public.profiles', c, 'SELECT')) AS private_readable_expect_0,
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'profiles' AND has_column_privilege('authenticated', 'public.profiles', column_name, 'SELECT')) AS signed_in_columns_expect_71,
  (SELECT count(*) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'profiles' AND has_column_privilege('anon', 'public.profiles', column_name, 'SELECT')) AS signed_out_columns_expect_71,
  (SELECT prosrc FROM pg_proc WHERE proname = 'guard_profile_columns' AND pronamespace = 'public'::regnamespace) LIKE '%OR OLD.dob_locked%' AS locked_date_kept_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_341;
