-- ============================================================================
-- 345: "Show weight on lift charts" (Training tab redesign, Task F, Dec 15
--      2026). Runs on BOTH staging and prod BEFORE the code deploys: the new
--      app reads `weight_on_charts` with the rest of the training settings,
--      and a select of a missing column fails (the settings would then read
--      as their defaults: weight suggestions off).
--
--   Tom's spec (docs/specs/training-tab-redesign.md, "Body": "Show weight on
--   lift charts switch. When on, lift charts on Progress draw weight as a
--   dashed second line"; Data: "Weight on charts: one true or false per
--   athlete").
--
--   The model (one column, on the existing server-only table of 336):
--     training_settings.weight_on_charts  boolean NOT NULL DEFAULT false
--       ONE writer: PATCH /api/settings/training ({ weightOnCharts }).
--       Not on `profiles`: no browser grant is involved.
--
--   The app deployed today never reads or writes the column. No backfill.
--
-- REVERSAL: ALTER TABLE public.training_settings DROP COLUMN weight_on_charts;
-- No new table: training_settings' grants (336) already cover a new column.
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'training_settings' AND column_name = 'weight_on_charts';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

ALTER TABLE public.training_settings ADD COLUMN IF NOT EXISTS weight_on_charts boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.training_settings.weight_on_charts IS '345: the athlete''s lift charts on Progress also draw body weight as a dashed line. Default false. One writer: PATCH /api/settings/training.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (345, '345_weight_on_charts.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 345 APPLIED | 1 | false | 0 | 345
SELECT '345 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'training_settings' AND column_name = 'weight_on_charts') AS col_expect_1,
  (SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'training_settings' AND column_name = 'weight_on_charts') AS default_expect_false,
  (SELECT count(*) FROM public.training_settings WHERE weight_on_charts) AS on_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_345;
