-- ============================================================================
-- 335: a routine keeps its weights, and a workout remembers its routine
--      (Dec 9 2026). Runs on BOTH staging and prod BEFORE the code deploys:
--      the new app selects and writes the columns.
-- ============================================================================
-- Tom's gym workout redesign, Task B. Until now a routine stored a set COUNT
-- per exercise (079: "a planned set count, no set values") and a workout
-- started from one kept no trace of it ("No FK from sessions to routines").
-- Both change, on purpose:
--
--   public.workout_routines.weights_mode   text NOT NULL DEFAULT 'empty'
--       'weights'  the routine was saved with each set's reps and weight
--       'empty'    reps only, weights blank (every routine made before today)
--
--   public.workout_routine_exercises.sets  jsonb NOT NULL DEFAULT '[]'
--       one object per planned set, in order:
--         { "reps": 5, "weight": 100, "weightUnit": "lbs", "durationSeconds": null }
--       '[]' = a routine made before today: target_sets empty sets, as before.
--       target_sets stays the count; the app keeps the two in step.
--
--   public.workout_sessions.routine_id     uuid → workout_routines, SET NULL
--       the routine a workout was STARTED from. Still copy-on-start: the
--       workout's rows are its own. The link is what lets a routine show its
--       last sessions and offer "Update routine" at the finish. NULL on every
--       workout made before today (Tom: start fresh, nothing is guessed), and
--       again when the routine is deleted.
--
-- One partial index: a routine's sessions, newest first.
-- No grant change: a column on an existing table inherits the table's grants
-- and RLS (workout_routines* are owner-only, 079; workout_sessions, 271).
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT table_name, column_name FROM information_schema.columns
--   WHERE table_schema = 'public'
--     AND ((table_name = 'workout_routines' AND column_name = 'weights_mode')
--       OR (table_name = 'workout_routine_exercises' AND column_name = 'sets')
--       OR (table_name = 'workout_sessions' AND column_name = 'routine_id'));
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

ALTER TABLE public.workout_routines
  ADD COLUMN IF NOT EXISTS weights_mode text NOT NULL DEFAULT 'empty';

ALTER TABLE public.workout_routine_exercises
  ADD COLUMN IF NOT EXISTS sets jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.workout_sessions
  ADD COLUMN IF NOT EXISTS routine_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_routines_weights_mode_check' AND conrelid = 'public.workout_routines'::regclass) THEN
    ALTER TABLE public.workout_routines ADD CONSTRAINT workout_routines_weights_mode_check
      CHECK (weights_mode IN ('weights', 'empty'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_routine_exercises_sets_check' AND conrelid = 'public.workout_routine_exercises'::regclass) THEN
    ALTER TABLE public.workout_routine_exercises ADD CONSTRAINT workout_routine_exercises_sets_check
      CHECK (jsonb_typeof(sets) = 'array' AND jsonb_array_length(sets) <= 10);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sessions_routine_id_fkey' AND conrelid = 'public.workout_sessions'::regclass) THEN
    ALTER TABLE public.workout_sessions ADD CONSTRAINT workout_sessions_routine_id_fkey
      FOREIGN KEY (routine_id) REFERENCES public.workout_routines(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_workout_sessions_routine
  ON public.workout_sessions (routine_id, started_at DESC)
  WHERE routine_id IS NOT NULL;

COMMENT ON COLUMN public.workout_routines.weights_mode IS '335: weights = saved with each set''s reps and weight; empty = reps only.';
COMMENT ON COLUMN public.workout_routine_exercises.sets IS '335: the planned sets, [{reps, weight, weightUnit, durationSeconds}]; [] = target_sets empty sets (a routine made before 335).';
COMMENT ON COLUMN public.workout_sessions.routine_id IS '335: the routine this workout was started from (copy-on-start; a link, never shared rows). NULL before 335 and after the routine is deleted.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (335, '335_workout_routine_weights.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 335 APPLIED | 3 | 3 | true | 335
SELECT '335 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'workout_routines' AND column_name = 'weights_mode')
       OR (table_name = 'workout_routine_exercises' AND column_name = 'sets')
       OR (table_name = 'workout_sessions' AND column_name = 'routine_id'))) AS columns_expect_3,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('workout_routines_weights_mode_check', 'workout_routine_exercises_sets_check', 'workout_sessions_routine_id_fkey')) AS constraints_expect_3,
  (to_regclass('public.idx_workout_sessions_routine') IS NOT NULL) AS index_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_335;
