-- ============================================================================
-- 338: a guardian can allow weight suggestions for a supervised athlete
--      (Dec 10 2026). Runs on BOTH staging and prod BEFORE the code deploys.
--
--   Until now a supervised profile never had reps-left suggestions or the
--   calibration test (336: PRODUCT DECISION). Tom, Dec 10 2026: a guardian
--   gets ONE switch in the family console's Controls, off by default; with it
--   on the athlete is treated as any adult is — they must still pass the
--   calibration, and can then switch suggestions off and on themselves.
--
--   What changes:
--   1. public.training_settings gains guardian_allows (boolean, false). The
--      table stays service role only: the browser cannot write it, so the
--      child cannot set it. One writer: training-settings-server.ts.
--   2. safety_settings_audit_field_check gains 'weight_suggestions', so the
--      change is in the family's safety feed like every other Controls change.
--
--   The app deployed today never reads or writes the column and never writes
--   the new audit field, so this is safe to run before the code arrives.
--   No backfill: every profile starts at false, which is today's behaviour.
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'training_settings' AND column_name = 'guardian_allows';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 1. The switch ───────────────────────────────────────────────────────────
ALTER TABLE public.training_settings
  ADD COLUMN IF NOT EXISTS guardian_allows boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.training_settings.guardian_allows IS '338: a guardian allows reps-left suggestions (and the calibration test) for this SUPERVISED profile. Ignored for any other profile. Off by default. Written only by the guardian Controls route through training-settings-server.ts.';

-- ── 2. The safety audit feed covers it (the 323 list + one) ─────────────────
ALTER TABLE public.safety_settings_audit DROP CONSTRAINT IF EXISTS safety_settings_audit_field_check;
ALTER TABLE public.safety_settings_audit ADD CONSTRAINT safety_settings_audit_field_check
  CHECK (field IN ('visibility', 'messaging_permission', 'comment_moderation',
                   'control_posts', 'control_comments', 'control_chats_kids', 'control_chats_adults', 'control_notifications',
                   'weight_suggestions'));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (338, '338_guardian_weight_suggestions.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 338 APPLIED | boolean | false | true | 338
SELECT '338 APPLIED' AS result,
  (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'training_settings' AND column_name = 'guardian_allows') AS column_type,
  (SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'training_settings' AND column_name = 'guardian_allows') AS column_default,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'safety_settings_audit_field_check') LIKE '%weight_suggestions%' AS audit_field_allowed,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_338;
