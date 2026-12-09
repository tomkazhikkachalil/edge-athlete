-- ============================================================================
-- 336: what a set and an exercise carry for the gym redesign's Tasks C, D, E
--      (Dec 9 2026). Runs on BOTH staging and prod BEFORE the code deploys:
--      the new app writes the columns through replace_workout_entries.
-- ============================================================================
-- Tom's gym workout redesign. One file for three tasks, because all three add
-- fields to the same two tables and each field has to ride the same chain
-- (docs/WORKOUTS.md "One chain": entries.ts → the RPC → the readers). Writing
-- the RPC once is one definition to review instead of three.
--
-- public.workout_sets
--   Task C (set rows)
--     set_type          text      NULL = a normal set | 'warmup' | 'drop' | 'failure'
--     set_type_manual   boolean   the athlete tapped the type: auto tagging
--                                 never overwrites it
--     is_pb             boolean   this set beat the athlete's history when it
--                                 was ticked (the gold "PB" lamp)
--   Task D (reps left)
--     rir               smallint  0–5 (5 = "5 or more"); NULL = not rated
--     missed_reps       integer   reps short of the routine's target, 0 = none
--     suggested_weight  numeric   the weight the app prefilled; NULL = none
--     suggestion_reason text      "5+ left, up 4%" (≤ 80)
--     target_reps       integer   the routine's target for this set, kept when
--                                 the athlete types over the reps well (missed
--                                 reps cannot be computed without it)
--
-- public.workout_exercises
--   Task E (muscle map)
--     primary_muscles   text[]    the ATHLETE's own choice for this exercise;
--     secondary_muscles text[]    NULL = use the catalog (or the name match).
--                                 Each value is one of the 13 groups.
--
-- public.training_settings (NEW; one row per profile, made on first write)
--   Task D: suggestions_enabled, rir_calibrated, rir_calibration_error,
--   rir_calibration_session (one attempt per workout), weight_step (NULL = 5
--   for lb, 2.5 for kg). A TABLE and not columns on profiles, on purpose: a
--   profile row is writable by its owner from the browser (RLS), and a
--   supervised child must not be able to switch suggestions on with a direct
--   table call. This table is service role only (posture A, 270): the API
--   decides, and refuses a supervised profile.
--
-- replace_workout_entries is redefined to write the ten new fields; every one
-- is read as OPTIONAL, so the app deployed today (which sends none) keeps
-- working after this runs.
--
-- No backfill. No grant change on the two existing tables.
--
-- PRE-FLIGHT (expect: 0 rows, and to_regclass NULL):
--   SELECT table_name, column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name IN ('workout_sets', 'workout_exercises')
--     AND column_name IN ('set_type', 'set_type_manual', 'is_pb', 'rir', 'missed_reps',
--       'suggested_weight', 'suggestion_reason', 'target_reps', 'primary_muscles', 'secondary_muscles');
--   SELECT to_regclass('public.training_settings');
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 1. The set ──────────────────────────────────────────────────────────────
ALTER TABLE public.workout_sets
  ADD COLUMN IF NOT EXISTS set_type text,
  ADD COLUMN IF NOT EXISTS set_type_manual boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_pb boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rir smallint,
  ADD COLUMN IF NOT EXISTS missed_reps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS suggested_weight numeric,
  ADD COLUMN IF NOT EXISTS suggestion_reason text,
  ADD COLUMN IF NOT EXISTS target_reps integer;

-- ── 2. The exercise ─────────────────────────────────────────────────────────
ALTER TABLE public.workout_exercises
  ADD COLUMN IF NOT EXISTS primary_muscles text[],
  ADD COLUMN IF NOT EXISTS secondary_muscles text[];

DO $$
DECLARE
  muscles constant text := 'ARRAY[''chest'',''shoulders'',''triceps'',''biceps'',''forearms'',''core'',''lats'',''traps'',''lower_back'',''glutes'',''quads'',''hamstrings'',''calves'']::text[]';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sets_set_type_check' AND conrelid = 'public.workout_sets'::regclass) THEN
    ALTER TABLE public.workout_sets ADD CONSTRAINT workout_sets_set_type_check
      CHECK (set_type IS NULL OR set_type IN ('warmup', 'drop', 'failure'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sets_rir_check' AND conrelid = 'public.workout_sets'::regclass) THEN
    ALTER TABLE public.workout_sets ADD CONSTRAINT workout_sets_rir_check
      CHECK (rir IS NULL OR rir BETWEEN 0 AND 5);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sets_missed_reps_check' AND conrelid = 'public.workout_sets'::regclass) THEN
    ALTER TABLE public.workout_sets ADD CONSTRAINT workout_sets_missed_reps_check
      CHECK (missed_reps BETWEEN 0 AND 1000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sets_suggested_weight_check' AND conrelid = 'public.workout_sets'::regclass) THEN
    ALTER TABLE public.workout_sets ADD CONSTRAINT workout_sets_suggested_weight_check
      CHECK (suggested_weight IS NULL OR suggested_weight BETWEEN 0 AND 5000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sets_suggestion_reason_check' AND conrelid = 'public.workout_sets'::regclass) THEN
    ALTER TABLE public.workout_sets ADD CONSTRAINT workout_sets_suggestion_reason_check
      CHECK (suggestion_reason IS NULL OR char_length(suggestion_reason) <= 80);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_sets_target_reps_check' AND conrelid = 'public.workout_sets'::regclass) THEN
    ALTER TABLE public.workout_sets ADD CONSTRAINT workout_sets_target_reps_check
      CHECK (target_reps IS NULL OR target_reps BETWEEN 0 AND 1000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_exercises_primary_muscles_check' AND conrelid = 'public.workout_exercises'::regclass) THEN
    EXECUTE 'ALTER TABLE public.workout_exercises ADD CONSTRAINT workout_exercises_primary_muscles_check CHECK (primary_muscles IS NULL OR primary_muscles <@ ' || muscles || ')';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workout_exercises_secondary_muscles_check' AND conrelid = 'public.workout_exercises'::regclass) THEN
    EXECUTE 'ALTER TABLE public.workout_exercises ADD CONSTRAINT workout_exercises_secondary_muscles_check CHECK (secondary_muscles IS NULL OR secondary_muscles <@ ' || muscles || ')';
  END IF;
END $$;

COMMENT ON COLUMN public.workout_sets.set_type IS '336: NULL = normal; warmup | drop | failure. A warm up is excluded from volume, bests, the top set and reps-left ratings.';
COMMENT ON COLUMN public.workout_sets.set_type_manual IS '336: the athlete chose the type; auto tagging never overwrites it.';
COMMENT ON COLUMN public.workout_sets.is_pb IS '336: this set beat the athlete''s history when it was ticked.';
COMMENT ON COLUMN public.workout_sets.rir IS '336: reps left, 0–5 (5 = five or more); NULL = not rated. RPE = 10 − rir.';
COMMENT ON COLUMN public.workout_sets.missed_reps IS '336: reps short of target_reps; a set with missed reps is scored as rir 0 and never asked for a rating.';
COMMENT ON COLUMN public.workout_sets.suggested_weight IS '336: the weight the app prefilled for this set; cleared when the athlete types their own.';
COMMENT ON COLUMN public.workout_sets.suggestion_reason IS '336: why, e.g. "5+ left, up 4%".';
COMMENT ON COLUMN public.workout_sets.target_reps IS '336: the routine''s target reps for this set (copied at start).';
COMMENT ON COLUMN public.workout_exercises.primary_muscles IS '336: the athlete''s own muscle choice for this exercise; NULL = the catalog''s tags (or the name match).';
COMMENT ON COLUMN public.workout_exercises.secondary_muscles IS '336: see primary_muscles.';

-- ── 3. Training settings: service role only ─────────────────────────────────
CREATE TABLE IF NOT EXISTS public.training_settings (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  suggestions_enabled boolean NOT NULL DEFAULT false,
  rir_calibrated boolean NOT NULL DEFAULT false,
  rir_calibration_error integer,
  rir_calibration_session uuid,
  weight_step numeric,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.training_settings DROP CONSTRAINT IF EXISTS training_settings_weight_step_check;
ALTER TABLE public.training_settings ADD CONSTRAINT training_settings_weight_step_check CHECK (weight_step IS NULL OR (weight_step > 0 AND weight_step <= 100));
ALTER TABLE public.training_settings DROP CONSTRAINT IF EXISTS training_settings_error_check;
ALTER TABLE public.training_settings ADD CONSTRAINT training_settings_error_check CHECK (rir_calibration_error IS NULL OR rir_calibration_error BETWEEN 0 AND 1000);
COMMENT ON TABLE public.training_settings IS 'Reps-left suggestions per profile (336): on only after a passed calibration, never for a supervised profile. Service role only — the API decides; the browser cannot write it.';
ALTER TABLE public.training_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.training_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.training_settings TO service_role;

-- ── 4. The replace carries the new fields ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.replace_workout_entries(
  p_session_id uuid,
  p_profile_id uuid,
  p_saved_at timestamptz,
  p_exercises jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_last timestamptz;
  v_exercise record;
  v_set jsonb;
  v_exercise_id uuid;
BEGIN
  -- The lock: concurrent PUTs for the same session queue here, one at a time.
  SELECT status, last_activity_at INTO v_status, v_last
    FROM public.workout_sessions
   WHERE id = p_session_id AND profile_id = p_profile_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  -- The stale rule, inside the lock (live sessions only — entries-stale.ts).
  IF v_status <> 'completed' AND v_last IS NOT NULL AND p_saved_at <= v_last THEN
    RETURN jsonb_build_object('ok', false, 'stale', true);
  END IF;

  DELETE FROM public.workout_exercises WHERE session_id = p_session_id;

  FOR v_exercise IN
    SELECT value AS ex, (ordinality - 1)::int AS position
      FROM jsonb_array_elements(COALESCE(p_exercises, '[]'::jsonb)) WITH ORDINALITY
  LOOP
    -- 260: client_id is CARRIED (the editor's stable id); a payload without
    -- one (an old client) gets a distinct id from the default.
    INSERT INTO public.workout_exercises (
      session_id, profile_id, name, exercise_key, category, position, notes,
      client_id, group_id, group_kind, group_rounds, exercise_ref,
      primary_muscles, secondary_muscles
    )
    VALUES (
      p_session_id,
      p_profile_id,
      v_exercise.ex->>'name',
      v_exercise.ex->>'exerciseKey',
      COALESCE(v_exercise.ex->>'category', 'strength'),
      v_exercise.position,
      v_exercise.ex->>'notes',
      COALESCE((v_exercise.ex->>'clientId')::uuid, gen_random_uuid()),
      (v_exercise.ex->>'groupId')::uuid,
      v_exercise.ex->>'groupKind',
      (v_exercise.ex->>'groupRounds')::int,
      -- 306: the identity the ROUTE computed (exercise-identity.ts); a payload
      -- without one (a deploy older than the migration) leaves it NULL — readers
      -- recompute identity from key and name, and 307 heals the gap.
      left(NULLIF(v_exercise.ex->>'exerciseRef', ''), 80),
      -- 336: the athlete's own muscle choice; absent (or not a list) = NULL = the catalog decides.
      CASE WHEN jsonb_typeof(v_exercise.ex->'primaryMuscles') = 'array'
           THEN ARRAY(SELECT jsonb_array_elements_text(v_exercise.ex->'primaryMuscles')) END,
      CASE WHEN jsonb_typeof(v_exercise.ex->'secondaryMuscles') = 'array'
           THEN ARRAY(SELECT jsonb_array_elements_text(v_exercise.ex->'secondaryMuscles')) END
    )
    RETURNING id INTO v_exercise_id;

    FOR v_set IN SELECT value FROM jsonb_array_elements(COALESCE(v_exercise.ex->'sets', '[]'::jsonb))
    LOOP
      INSERT INTO public.workout_sets (
        exercise_id, profile_id, set_number, reps, weight, weight_unit,
        duration_seconds, distance, distance_unit, completed_at, media, rest_seconds,
        set_type, set_type_manual, is_pb, rir, missed_reps, suggested_weight, suggestion_reason, target_reps
      )
      VALUES (
        v_exercise_id,
        p_profile_id,
        (v_set->>'setNumber')::int,
        (v_set->>'reps')::int,
        (v_set->>'weight')::numeric,
        v_set->>'weightUnit',
        (v_set->>'durationSeconds')::int,
        (v_set->>'distance')::numeric,
        v_set->>'distanceUnit',
        (v_set->>'completedAt')::timestamptz,
        COALESCE(v_set->'media', '[]'::jsonb),
        (v_set->>'restSeconds')::int,
        -- 336: every one optional — a payload without them (an older deploy) writes a normal, unrated set.
        NULLIF(v_set->>'setType', ''),
        COALESCE((v_set->>'setTypeManual')::boolean, false),
        COALESCE((v_set->>'isPb')::boolean, false),
        (v_set->>'rir')::smallint,
        COALESCE((v_set->>'missedReps')::int, 0),
        (v_set->>'suggestedWeight')::numeric,
        left(NULLIF(v_set->>'suggestionReason', ''), 80),
        (v_set->>'targetReps')::int
      );
    END LOOP;
  END LOOP;

  -- A live session's activity moves with the write; a completed one keeps its end.
  IF v_status <> 'completed' THEN
    UPDATE public.workout_sessions SET last_activity_at = p_saved_at WHERE id = p_session_id;
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;
COMMENT ON FUNCTION public.replace_workout_entries IS 'Replace a workout session''s exercises and sets in ONE transaction, serialized per session by FOR UPDATE (256): the stale rule for live sessions runs inside the lock; a completed session is never guarded and its end time never moves. Since 260 it carries the editor''s stable client_id, the group fields and rest_seconds; since 306 the exercise_ref the route computed; since 336 the set''s type, PB flag, reps-left rating, suggestion and target reps, and the exercise''s own muscle choice. Service role only; the route validates and heals the payload first.';

-- CREATE OR REPLACE keeps the function's grants (256: service role only); said again so the file stands alone.
REVOKE ALL ON FUNCTION public.replace_workout_entries(uuid, uuid, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_workout_entries(uuid, uuid, timestamptz, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (336, '336_workout_set_fields.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 336 APPLIED | 10 | 8 | true | false | true | false | 336
SELECT '336 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'workout_sets' AND column_name IN ('set_type', 'set_type_manual', 'is_pb', 'rir', 'missed_reps', 'suggested_weight', 'suggestion_reason', 'target_reps'))
       OR (table_name = 'workout_exercises' AND column_name IN ('primary_muscles', 'secondary_muscles')))) AS columns_expect_10,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('workout_sets_set_type_check', 'workout_sets_rir_check', 'workout_sets_missed_reps_check', 'workout_sets_suggested_weight_check', 'workout_sets_suggestion_reason_check', 'workout_sets_target_reps_check', 'workout_exercises_primary_muscles_check', 'workout_exercises_secondary_muscles_check')) AS constraints_expect_8,
  (to_regclass('public.training_settings') IS NOT NULL) AS settings_table_expect_true,
  has_table_privilege('authenticated', 'public.training_settings', 'SELECT') AS browser_reads_settings_expect_false,
  (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'replace_workout_entries') LIKE '%suggestion_reason%' AS rpc_writes_new_fields_expect_true,
  has_function_privilege('authenticated', 'public.replace_workout_entries(uuid, uuid, timestamptz, jsonb)', 'EXECUTE') AS browser_runs_rpc_expect_false,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_336;
