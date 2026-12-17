-- ============================================================================
-- 347: the time zone a workout was started in (quiet hours for the "Still
--      working out?" bell, Dec 17 2026). Runs on BOTH staging and prod BEFORE
--      the code deploys: the new app writes `time_zone` when a workout starts
--      and the check-in job selects it, and a missing column fails both.
--
--   Tom, Dec 17 2026: "Go with best practice" on a bell that could arrive
--   around midnight. The rule (docs/specs/workouts-and-sessions.md, "Dec 17
--   2026"): the bell is held from 22:00 to 08:00 in the zone the workout was
--   started in. Nothing stored a zone for a person or a workout.
--
--   The model (one column, on a table that is server only since 346):
--     workout_sessions.time_zone  text, NULL = unknown (no hold)
--       An IANA name ("America/Toronto"), validated by the app
--       (src/lib/calendar/time-zones.ts); the CHECK only bounds its length.
--       Writers: POST /api/workouts (live start) and PATCH /api/workouts/[id]
--       ({ stillGoing }).
--
--   The app deployed today never reads or writes the column. No backfill.
--
-- REVERSAL: ALTER TABLE public.workout_sessions DROP COLUMN time_zone;
-- No new grant: workout_sessions is service-role only (346).
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'workout_sessions' AND column_name = 'time_zone';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

ALTER TABLE public.workout_sessions ADD COLUMN IF NOT EXISTS time_zone text;
ALTER TABLE public.workout_sessions DROP CONSTRAINT IF EXISTS workout_sessions_time_zone_check;
ALTER TABLE public.workout_sessions ADD CONSTRAINT workout_sessions_time_zone_check CHECK (time_zone IS NULL OR char_length(time_zone) BETWEEN 1 AND 64);
COMMENT ON COLUMN public.workout_sessions.time_zone IS '347: the IANA zone the workout was started in (the browser''s). NULL = unknown. Read only by the check-in bell''s quiet hours (src/lib/workouts/check-in.ts).';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (347, '347_workout_time_zone.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 347 APPLIED | 1 | 1 | 0 | 347
SELECT '347 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workout_sessions' AND column_name = 'time_zone') AS col_expect_1,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'workout_sessions_time_zone_check') AS check_expect_1,
  (SELECT count(*) FROM public.workout_sessions WHERE time_zone IS NOT NULL) AS set_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_347;
