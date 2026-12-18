-- ============================================================================
-- 348: quiet hours for social phone notifications (Tom, Dec 18 2026: "add
--      quiet hours for likes, messages and follows too"). Runs on BOTH
--      staging and prod BEFORE the code deploys: the new sweep selects these
--      columns with `push_enabled`, and a select of a missing column fails.
--
--   Tom's answers (docs/specs/install-and-push.md, "Quiet hours"):
--     held:    the social types (likes, comments, mentions, tags, follows,
--              messages, achievements); reminders, event changes, live
--              rounds, carpool, safety and guardian asks still buzz;
--     after:   each held one is sent when the hours end;
--     control: on by default, 22:00 to 08:00, the person can turn it off and
--              set their own hours.
--
--   The model:
--     notification_preferences.quiet_hours_enabled  boolean  NOT NULL DEFAULT true
--     notification_preferences.quiet_start_min      smallint NOT NULL DEFAULT 1320  (22:00)
--     notification_preferences.quiet_end_min        smallint NOT NULL DEFAULT 480   (08:00)
--         minutes of the day on the person's own clock; start <> end.
--         ONE writer: PATCH /api/notifications/preferences.
--     push_subscriptions.time_zone                  text, NULL = unknown (no hold)
--         the device's IANA zone; written by POST /api/push/subscriptions
--         (turning on, and every app open). The app validates the name.
--     notifications.push_held_until                 timestamptz, NULL = not held
--         set by the sweep on a row it claimed inside the quiet window (its
--         pushed_at is already stamped); cleared by the sweep's release.
--         ONE writer besides: the preferences PATCH makes held rows due now.
--
--   The app deployed today never reads or writes these. No backfill: a
--   person with no preferences row gets the same defaults from the code.
--
-- REVERSAL:
--   ALTER TABLE public.notifications DROP COLUMN push_held_until;
--   ALTER TABLE public.push_subscriptions DROP COLUMN time_zone;
--   ALTER TABLE public.notification_preferences DROP COLUMN quiet_hours_enabled, DROP COLUMN quiet_start_min, DROP COLUMN quiet_end_min;
-- No new grant: these are columns on existing tables, written only by the
-- service role (the routes use the admin client).
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

DO $$
DECLARE n integer;
BEGIN
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 347 THEN RAISE EXCEPTION '348 pre-flight: ledger head is %, expected 347 or later', n; END IF;
END $$;

ALTER TABLE public.notification_preferences ADD COLUMN IF NOT EXISTS quiet_hours_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.notification_preferences ADD COLUMN IF NOT EXISTS quiet_start_min smallint NOT NULL DEFAULT 1320;
ALTER TABLE public.notification_preferences ADD COLUMN IF NOT EXISTS quiet_end_min smallint NOT NULL DEFAULT 480;
ALTER TABLE public.notification_preferences DROP CONSTRAINT IF EXISTS notification_preferences_quiet_hours_check;
ALTER TABLE public.notification_preferences ADD CONSTRAINT notification_preferences_quiet_hours_check
  CHECK (quiet_start_min BETWEEN 0 AND 1439 AND quiet_end_min BETWEEN 0 AND 1439 AND quiet_start_min <> quiet_end_min);
COMMENT ON COLUMN public.notification_preferences.quiet_hours_enabled IS '348: social phone notifications wait during the person''s quiet hours. Default true.';
COMMENT ON COLUMN public.notification_preferences.quiet_start_min IS '348: quiet hours begin, minutes of the day on the person''s clock. Default 1320 (22:00).';
COMMENT ON COLUMN public.notification_preferences.quiet_end_min IS '348: quiet hours end, minutes of the day on the person''s clock. Default 480 (08:00).';

ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS time_zone text;
ALTER TABLE public.push_subscriptions DROP CONSTRAINT IF EXISTS push_subscriptions_time_zone_check;
ALTER TABLE public.push_subscriptions ADD CONSTRAINT push_subscriptions_time_zone_check CHECK (time_zone IS NULL OR char_length(time_zone) BETWEEN 1 AND 64);
COMMENT ON COLUMN public.push_subscriptions.time_zone IS '348: the device''s IANA zone, for quiet hours. NULL = unknown (nothing is held).';

ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS push_held_until timestamptz;
CREATE INDEX IF NOT EXISTS idx_notifications_push_held ON public.notifications (push_held_until) WHERE push_held_until IS NOT NULL;
COMMENT ON COLUMN public.notifications.push_held_until IS '348: the phone notification for this row waits until then (quiet hours). NULL = not held. Written by src/lib/push/sweep-server.ts.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (348, '348_push_quiet_hours.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 348 APPLIED | 5 | 2 | 1 | 0 | 0 | 348
SELECT '348 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'notification_preferences' AND column_name IN ('quiet_hours_enabled', 'quiet_start_min', 'quiet_end_min'))
       OR (table_name = 'push_subscriptions' AND column_name = 'time_zone')
       OR (table_name = 'notifications' AND column_name = 'push_held_until'))) AS cols_expect_5,
  (SELECT count(*) FROM pg_constraint WHERE conname IN ('notification_preferences_quiet_hours_check', 'push_subscriptions_time_zone_check')) AS checks_expect_2,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_notifications_push_held') AS index_expect_1,
  (SELECT count(*) FROM public.notification_preferences WHERE NOT quiet_hours_enabled OR quiet_start_min <> 1320 OR quiet_end_min <> 480) AS changed_expect_0,
  (SELECT count(*) FROM public.notifications WHERE push_held_until IS NOT NULL) AS held_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_348;
