-- ============================================================================
-- 343: training goals (Training tab redesign, Task F, Dec 15 2026). Runs on
--      BOTH staging and prod BEFORE the code deploys: the new app reads and
--      writes `training_goals`.
--
--   Tom's spec (docs/specs/training-tab-redesign.md, "New goal" and the Data
--   section): a goal is for a lift, a fitness test, body weight or workouts a
--   week; it has a start value (the value on the day it was made), a target,
--   an optional date and a state (active, reached, removed). One ACTIVE goal
--   per item. Goals are the athlete's alone: never sent to a visitor.
--
--   The model (one table):
--     training_goals
--       kind            lift | test | body_weight | workouts_per_week
--       item_ref        the lift's ref (catalog key or the name's slug) or the
--                       test's metric key; NULL for the last two kinds
--       item_name       the item's name as shown when the goal was made
--       record_kind     what is measured for a lift: weight | reps | duration
--                       (NULL for the other kinds)
--       unit            the unit the values are in (lbs, kg, reps, s, a test's
--                       unit, "workouts")
--       start_value     the value on the day the goal was made
--       target_value    the value to reach
--       lower_is_better a time to beat, or a weight to come down to
--       target_date     optional
--       state           active | reached | removed
--       reached_at      when the server first saw the target met
--
--   SERVER ONLY: row security on with no policy, nothing granted to anon or
--   authenticated. ONE writer and ONE reader: src/lib/training/goals-server.ts
--   behind /api/training/goals. A removed goal is kept (state = removed), so
--   "delete" loses nothing.
--
--   The app deployed today never touches the table, so this is safe to run
--   before the code arrives.
--
-- REVERSAL: DROP TABLE public.training_goals;
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'training_goals';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.training_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  kind text NOT NULL,
  item_ref text,
  item_name text NOT NULL,
  record_kind text,
  unit text NOT NULL,
  start_value numeric NOT NULL,
  target_value numeric NOT NULL,
  lower_is_better boolean NOT NULL DEFAULT false,
  target_date date,
  state text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  reached_at timestamptz,
  removed_at timestamptz
);

-- The key onto profiles is declared by name, so the departed-account classification reads it
-- (profile-fk-classification.test.ts sees only this form; the name is the one Postgres gives an inline key).
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_profile_id_fkey;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_kind_check;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_kind_check CHECK (kind IN ('lift', 'test', 'body_weight', 'workouts_per_week'));
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_state_check;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_state_check CHECK (state IN ('active', 'reached', 'removed'));
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_record_kind_check;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_record_kind_check CHECK (record_kind IS NULL OR record_kind IN ('weight', 'reps', 'duration'));
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_item_check;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_item_check CHECK ((kind IN ('lift', 'test')) = (item_ref IS NOT NULL));
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_values_check;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_values_check CHECK (start_value >= 0 AND target_value > 0 AND target_value <> start_value);
ALTER TABLE public.training_goals DROP CONSTRAINT IF EXISTS training_goals_text_check;
ALTER TABLE public.training_goals ADD CONSTRAINT training_goals_text_check CHECK (char_length(item_name) BETWEEN 1 AND 80 AND char_length(unit) BETWEEN 1 AND 20 AND (item_ref IS NULL OR char_length(item_ref) BETWEEN 1 AND 80));

-- One ACTIVE goal per item (body weight and workouts a week have no item: one each).
CREATE UNIQUE INDEX IF NOT EXISTS uq_training_goals_active_item ON public.training_goals (profile_id, kind, COALESCE(item_ref, '')) WHERE state = 'active';
CREATE INDEX IF NOT EXISTS idx_training_goals_profile_created ON public.training_goals (profile_id, created_at DESC);

COMMENT ON TABLE public.training_goals IS '343: an athlete''s training goals (a lift, a fitness test, body weight, workouts a week). The athlete''s alone: service role only, written and read through src/lib/training/goals-server.ts. A removed goal keeps its row (state = removed).';

ALTER TABLE public.training_goals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.training_goals FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.training_goals TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (343, '343_training_goals.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 343 APPLIED | 15 | true | 0 | 0 | 343
SELECT '343 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'training_goals') AS cols_expect_15,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.training_goals'::regclass) AS rls_expect_true,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'training_goals') AS policies_expect_0,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'training_goals' AND grantee IN ('anon', 'authenticated')) AS browser_grants_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_343;
