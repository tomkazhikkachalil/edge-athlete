-- ============================================================================
-- 346: the workout and body tables are server only (Training tab redesign,
--      Task F2, approved by Tom Dec 16 2026). Runs on BOTH staging and prod.
--      Order with the code does not matter: no deployed code reads or writes
--      these tables with a browser role (the audit below).
--
--   The gap this closes (the plan, "The database gap"): the row rules on
--     workout_sessions, workout_exercises, workout_sets, athlete_vitals
--   check only that the profile is public, so anyone holding the public key
--   could read a public athlete's rows straight from the database: unposted
--   and hidden workouts, rest, effort, reps left, every dated weigh-in,
--   whatever the four Training privacy switches say. The app's own answers
--   are filtered on the server (visitor-projection.ts, training-privacy.ts);
--   the database was not.
--
--   The change: the two browser roles (anon, authenticated) lose every
--   privilege on the four tables. The service role keeps all of them. The row
--   rules stay as they are (with nothing granted they are never reached), so
--   the reversal is the two GRANT lines and nothing else. No row is touched.
--
--   The audit (Dec 16 2026, on this checkout and on staging's catalog):
--     - every `.from('<one of the four>')` in src/ is in a server file, on the
--       service-role client (getSupabaseAdmin / supabaseAdmin); no component,
--       hook or page queries them, and no browser select embeds them;
--     - no row rule on any OTHER table reads them; no view reads them;
--     - none is in a realtime publication;
--     - the functions that read them are SECURITY DEFINER
--       (platform_rollup_day, platform_table_estimates) or executable by the
--       service role only (replace_workout_entries, 256);
--     - the one trigger (set_workout_sessions_updated_at) touches no table.
--   Pinned by src/lib/__tests__/workout-tables-server-only.test.ts and
--   e2e/training-direct-read.spec.ts (a signed-in visitor and an anonymous
--   caller are refused by the database itself).
--
-- REVERSAL:
--   GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_sessions, public.workout_exercises,
--     public.workout_sets, public.athlete_vitals TO anon, authenticated;
--
-- PRE-FLIGHT (expect: 8 rows, each browser role holding privileges on each table):
--   SELECT table_name, grantee, count(*) FROM information_schema.role_table_grants
--   WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
--     AND table_name IN ('workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals')
--   GROUP BY 1, 2 ORDER BY 1, 2;
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

REVOKE ALL ON TABLE public.workout_sessions  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.workout_exercises FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.workout_sets      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.athlete_vitals    FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.workout_sessions  TO service_role;
GRANT ALL ON TABLE public.workout_exercises TO service_role;
GRANT ALL ON TABLE public.workout_sets      TO service_role;
GRANT ALL ON TABLE public.athlete_vitals    TO service_role;

COMMENT ON TABLE public.workout_sessions  IS '346: server only. Read and written by the service role behind /api/workouts and the Training readers; nothing granted to anon or authenticated.';
COMMENT ON TABLE public.workout_exercises IS '346: server only. Read and written by the service role behind /api/workouts and the Training readers; nothing granted to anon or authenticated.';
COMMENT ON TABLE public.workout_sets      IS '346: server only. Read and written by the service role behind /api/workouts and the Training readers; nothing granted to anon or authenticated.';
COMMENT ON TABLE public.athlete_vitals    IS '346: server only. Read and written by the service role behind /api/vitals; nothing granted to anon or authenticated.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (346, '346_workout_tables_server_only.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 346 APPLIED | 0 | 4 | 4 | 16 | 346
SELECT '346 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'PUBLIC')
      AND table_name IN ('workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals')) AS browser_grants_expect_0,
  (SELECT count(DISTINCT table_name) FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee = 'service_role' AND privilege_type = 'SELECT'
      AND table_name IN ('workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals')) AS service_tables_expect_4,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relrowsecurity
      AND c.relname IN ('workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals')) AS row_security_on_expect_4,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
      AND tablename IN ('workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals')) AS row_rules_kept_expect_16,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_346;
