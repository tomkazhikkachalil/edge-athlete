-- ============================================================================
-- 340: the lifting unit on the ACCOUNT (Dec 10 2026). Runs on BOTH staging and
--      prod BEFORE the code deploys.
--
--   Tom, Dec 10 2026: ONE unit for every lifted weight in Training. A set
--   already stores the number and the unit it was typed in, and every total
--   is worked out in pounds; a kg lifter still saw lbs in the Exercises list,
--   the chart, the weekly volume and the feed card. Now every weight on
--   screen is shown in the reader's lifting unit.
--
--   Why not profiles.unit_system (293): that one switch also turns kilometres
--   into miles and °C into °F, and many athletes run in km and lift in lb.
--
--   The model (one nullable column, the shape of 293):
--     profiles.lift_unit  text  'lb' | 'kg'; NULL = not chosen.
--       Not chosen is exactly today's behaviour: each screen shows the unit
--       the lifts were logged in. NOTHING stored is converted: workout_sets
--       keep their weight and weight_unit.
--       Owner-only: GET /api/profile strips it for every viewer
--       (OWNER_ONLY_FIELDS); the departure strip NULLs it. Read only through
--       sanitizeLiftUnit (weight-unit.ts). ONE writer: unit-prefs-server.ts
--       writeLiftUnit, behind PATCH /api/settings/units.
--
--   The app deployed today never reads or writes the column, so this is safe
--   to run before the code arrives. No backfill.
--
-- REVERSAL: ALTER TABLE public.profiles DROP COLUMN lift_unit;
-- No new table: profiles' Data API grants already cover a new column.
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'lift_unit';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- One ALTER per column (account-departure.test.ts reads one column per ALTER).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS lift_unit text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_lift_unit_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_lift_unit_check
  CHECK (lift_unit IS NULL OR lift_unit IN ('lb', 'kg'));
COMMENT ON COLUMN public.profiles.lift_unit IS 'The account''s lifting unit (340): lb or kg for every lifted weight shown in Training; NULL = not chosen (each screen shows the unit the lifts were logged in). Stored sets are never converted. Owner-only. Read through sanitizeLiftUnit; ONE writer: unit-prefs-server.ts writeLiftUnit behind PATCH /api/settings/units.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (340, '340_profiles_lift_unit.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 340 APPLIED | 1 | true | 340
SELECT '340 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'lift_unit') AS col_expect_1,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'profiles_lift_unit_check') LIKE '%kg%' AS check_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_340;
