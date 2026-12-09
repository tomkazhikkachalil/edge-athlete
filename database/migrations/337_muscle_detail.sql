-- ============================================================================
-- 337: the muscle map counts individual muscles (Dec 9 2026).
--      Runs on BOTH staging and prod BEFORE the code deploys: the new app
--      writes the new names into primary_muscles / secondary_muscles, and the
--      336 checks only allow the thirteen old ones.
--
--   What changes: the two checks on workout_exercises are replaced by the same
--   checks over a longer list — the 20 muscles the app counts now, PLUS the
--   four names 336 allowed that are retired ('chest', 'shoulders', 'core',
--   'traps'), so a choice saved before this file stays valid. The app reads a
--   retired name as the muscles it became (set-fields.ts LEGACY_MUSCLES).
--
--   No column, no data, no function changes. The old app only writes names
--   that stay allowed, so this is safe to run before the code arrives.
--   Idempotent: drop if there, add again.
-- ============================================================================

DO $$
DECLARE
  muscles constant text := 'ARRAY[''upper_chest'',''lower_chest'',''front_delts'',''side_delts'',''rear_delts'',''triceps'',''biceps'',''forearms'',''abs'',''obliques'',''lats'',''upper_traps'',''mid_back'',''lower_back'',''glutes'',''abductors'',''adductors'',''quads'',''hamstrings'',''calves'',''chest'',''shoulders'',''core'',''traps'']::text[]';
BEGIN
  ALTER TABLE public.workout_exercises DROP CONSTRAINT IF EXISTS workout_exercises_primary_muscles_check;
  ALTER TABLE public.workout_exercises DROP CONSTRAINT IF EXISTS workout_exercises_secondary_muscles_check;
  EXECUTE 'ALTER TABLE public.workout_exercises ADD CONSTRAINT workout_exercises_primary_muscles_check CHECK (primary_muscles IS NULL OR primary_muscles <@ ' || muscles || ')';
  EXECUTE 'ALTER TABLE public.workout_exercises ADD CONSTRAINT workout_exercises_secondary_muscles_check CHECK (secondary_muscles IS NULL OR secondary_muscles <@ ' || muscles || ')';
END $$;

COMMENT ON COLUMN public.workout_exercises.primary_muscles IS '336, 337: the athlete''s own muscle choice for this exercise (20 muscles; four retired group names stay valid); NULL = the catalog''s tags (or the name match).';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (337, '337_muscle_detail.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 337 APPLIED | 2 | true | true | 337
SELECT '337 APPLIED' AS result,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('workout_exercises_primary_muscles_check', 'workout_exercises_secondary_muscles_check') AND conrelid = 'public.workout_exercises'::regclass) AS constraints_expect_2,
  (SELECT bool_and(pg_get_constraintdef(oid) LIKE '%rear_delts%') FROM pg_constraint WHERE conname IN ('workout_exercises_primary_muscles_check', 'workout_exercises_secondary_muscles_check') AND conrelid = 'public.workout_exercises'::regclass) AS new_names_expect_true,
  (SELECT bool_and(pg_get_constraintdef(oid) LIKE '%shoulders%') FROM pg_constraint WHERE conname IN ('workout_exercises_primary_muscles_check', 'workout_exercises_secondary_muscles_check') AND conrelid = 'public.workout_exercises'::regclass) AS old_names_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_337;
