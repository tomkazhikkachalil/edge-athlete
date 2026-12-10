-- ============================================================================
-- 339: a guardian decides whether a supervised athlete's AGE is shown
--      (Dec 10 2026). Runs on BOTH staging and prod BEFORE the code deploys.
--
--   Tom, Dec 10 2026: a visitor sees an athlete's age as a NUMBER, never the
--   birth date. The server works the number out; the date of birth leaves the
--   server only for the owner (and the guardians, who are the owner's side).
--   On a supervised (child) profile the age is hidden from visitors unless a
--   guardian turns it on in the family console's Controls. Off by default.
--
--   What changes:
--   1. public.guardian_profile_switches (NEW; one row per supervised profile,
--      made on first write): show_age boolean, false. A TABLE and not a column
--      on profiles, on purpose: a profile row is writable by its owner from the
--      browser (RLS), and a supervised child must not be able to turn this on
--      with a direct table call. Not a column on athlete_controls either: a
--      row there means "a guardian has saved Controls" and carries the five
--      levels. Service role only (posture A, 270). One writer:
--      src/lib/profiles/age-server.ts.
--   2. safety_settings_audit_field_check gains 'show_age', so the change is in
--      the family's safety feed like every other Controls change.
--
--   The app deployed today never reads or writes the table and never writes
--   the new audit field, so this is safe to run before the code arrives.
--   No backfill: no row means off.
--
-- PRE-FLIGHT (expect: NULL):
--   SELECT to_regclass('public.guardian_profile_switches');
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 1. The switch ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.guardian_profile_switches (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  show_age boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guardian_profile_switches_updated_by_idx ON public.guardian_profile_switches (updated_by);
COMMENT ON TABLE public.guardian_profile_switches IS 'What a guardian has switched on for a SUPERVISED profile (339). show_age: visitors see the age as a number (never the birth date). Ignored for any other profile. Service role only — the guardian Controls route decides; the browser cannot read or write it.';
ALTER TABLE public.guardian_profile_switches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.guardian_profile_switches FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.guardian_profile_switches TO service_role;

-- ── 2. The safety audit feed covers it (the 338 list + one) ─────────────────
ALTER TABLE public.safety_settings_audit DROP CONSTRAINT IF EXISTS safety_settings_audit_field_check;
ALTER TABLE public.safety_settings_audit ADD CONSTRAINT safety_settings_audit_field_check
  CHECK (field IN ('visibility', 'messaging_permission', 'comment_moderation',
                   'control_posts', 'control_comments', 'control_chats_kids', 'control_chats_adults', 'control_notifications',
                   'weight_suggestions', 'show_age'));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (339, '339_guardian_show_age.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 339 APPLIED | true | false | true | 339
SELECT '339 APPLIED' AS result,
  (to_regclass('public.guardian_profile_switches') IS NOT NULL) AS table_expect_true,
  has_table_privilege('authenticated', 'public.guardian_profile_switches', 'SELECT') AS browser_reads_expect_false,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'safety_settings_audit_field_check') LIKE '%show_age%' AS audit_field_allowed,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_339;
