-- ============================================================================
-- 342: a routine can be a favourite (Training tab redesign, Task E, Dec 15
--      2026). Runs on BOTH staging and prod BEFORE the code deploys: the new
--      app reads `is_favourite` with every routine, and a select of a missing
--      column fails.
--
--   Tom's spec (docs/specs/training-tab-redesign.md, "Routine favourite: one
--   true or false per routine"): the Routines tab lists favourites first and
--   has a "Favourites" sort; the switch is in a routine's preview.
--
--   The model (one column):
--     workout_routines.is_favourite  boolean NOT NULL DEFAULT false
--       Every routine that exists reads false: nothing is a favourite until
--       the athlete says so. ONE writer: PATCH /api/workout-routines/[id]
--       ({ isFavourite }). Owner-only like the rest of the row: routines have
--       no visitor-facing read at all.
--
--   No index: the list is the athlete's own routines (200 at most), read by
--   idx_workout_routines_profile_updated and sorted in the route.
--
--   The app deployed today never reads or writes the column, so this is safe
--   to run before the code arrives. No backfill.
--
-- REVERSAL: ALTER TABLE public.workout_routines DROP COLUMN is_favourite;
-- No new table: workout_routines' grants (079) already cover a new column.
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'workout_routines' AND column_name = 'is_favourite';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

ALTER TABLE public.workout_routines ADD COLUMN IF NOT EXISTS is_favourite boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.workout_routines.is_favourite IS '342: the athlete marked this routine a favourite (Training → Routines lists favourites first). Default false. One writer: PATCH /api/workout-routines/[id].';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (342, '342_routine_favourite.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 342 APPLIED | 1 | false | 0 | 342
SELECT '342 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workout_routines' AND column_name = 'is_favourite') AS col_expect_1,
  (SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workout_routines' AND column_name = 'is_favourite') AS default_expect_false,
  (SELECT count(*) FROM public.workout_routines WHERE is_favourite) AS favourites_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_342;
