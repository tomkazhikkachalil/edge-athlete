-- ============================================================================
-- 323: Family console Controls (Dec 3 2026) — docs/specs/family-console.md,
--      Phase 2. Runs on BOTH staging and prod BEFORE the code deploys: the
--      new app reads athlete_controls on every supervised post, comment and
--      first message.
-- ============================================================================
-- Tom's Family console design (docs/family-console/SPEC.txt section 2): per
-- athlete, a guardian chooses how involved they are in five things, each at
-- one of three levels:
--   together   the guardian is part of it (today's approval / hold)
--   heads_up   the athlete does it, the guardian is told
--   their_own  private to the athlete
--
-- WHAT
--   1. athlete_controls — ONE row per supervised athlete that has ever had
--      Controls saved. NO ROW = every row 'together' (comments follows
--      profiles.comment_moderation), which is exactly the behaviour before
--      this migration; nothing is backfilled. chats_adults never holds
--      'their_own' (Tom: adults stop at heads up before handover).
--      The one writer is src/lib/family/controls-server.ts.
--   2. control_asks — the athlete's "Ask" for one step more freedom on a
--      row; a guardian answers Allow / Not yet. One PENDING ask per athlete
--      and row.
--   3. safety_settings_audit_field_check gains the five control rows
--      ('control_posts' …): a Controls change is a safety change and lands
--      in the same append-only feed. Only allows MORE values.
--   4. notifications_type_check gains post_heads_up, comment_heads_up,
--      control_ask, control_ask_result — the 259 list, re-declared whole
--      (notification-registry.test.ts parses the highest-numbered one).
--      Only allows MORE values.
--
-- Posture A on both tables: RLS on, no policies, service role only (the
-- routes authorise in app code: requireProfileRole / the athlete's own id).
--
-- REVERSAL: DROP TABLE control_asks, athlete_controls; re-ADD the two CHECKs
-- from 095 and 259 (only after deleting any rows that use the new values).
-- Re-runnable until the ledger row lands; a second run stops in the pre-flight.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 323) THEN
    RAISE EXCEPTION '323 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 322 THEN RAISE EXCEPTION '323 pre-flight: ledger head is %, expected 322', n; END IF;
END $$;

-- ── 1. athlete_controls ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.athlete_controls (
  profile_id uuid NOT NULL,
  posts text NOT NULL DEFAULT 'together',
  comments text NOT NULL DEFAULT 'together',
  chats_kids text NOT NULL DEFAULT 'together',
  chats_adults text NOT NULL DEFAULT 'together',
  notifications text NOT NULL DEFAULT 'together',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT athlete_controls_posts_check CHECK (posts IN ('together', 'heads_up', 'their_own')),
  CONSTRAINT athlete_controls_comments_check CHECK (comments IN ('together', 'heads_up', 'their_own')),
  CONSTRAINT athlete_controls_chats_kids_check CHECK (chats_kids IN ('together', 'heads_up', 'their_own')),
  CONSTRAINT athlete_controls_chats_adults_check CHECK (chats_adults IN ('together', 'heads_up')),
  CONSTRAINT athlete_controls_notifications_check CHECK (notifications IN ('together', 'heads_up', 'their_own'))
);
ALTER TABLE public.athlete_controls DROP CONSTRAINT IF EXISTS athlete_controls_pkey;
ALTER TABLE public.athlete_controls ADD CONSTRAINT athlete_controls_pkey PRIMARY KEY (profile_id);
ALTER TABLE public.athlete_controls DROP CONSTRAINT IF EXISTS athlete_controls_profile_id_fkey;
ALTER TABLE public.athlete_controls ADD CONSTRAINT athlete_controls_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.athlete_controls DROP CONSTRAINT IF EXISTS athlete_controls_updated_by_fkey;
ALTER TABLE public.athlete_controls ADD CONSTRAINT athlete_controls_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS athlete_controls_updated_by_idx ON public.athlete_controls (updated_by);
ALTER TABLE public.athlete_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.athlete_controls FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.athlete_controls TO service_role;
COMMENT ON TABLE public.athlete_controls IS 'Family console Controls (323): how involved the guardians are in a supervised athlete''s posts, comments, chats and notifications. No row = every row together = the behaviour before 323. Service role only; the one writer is src/lib/family/controls-server.ts (docs/specs/family-console.md).';

-- ── 2. control_asks ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.control_asks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  control_row text NOT NULL,
  requested_level text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT control_asks_row_check CHECK (control_row IN ('posts', 'comments', 'chats_kids', 'chats_adults', 'notifications')),
  CONSTRAINT control_asks_level_check CHECK (requested_level IN ('heads_up', 'their_own')),
  CONSTRAINT control_asks_status_check CHECK (status IN ('pending', 'allowed', 'declined', 'withdrawn')),
  CONSTRAINT control_asks_adults_check CHECK (NOT (control_row = 'chats_adults' AND requested_level = 'their_own'))
);
ALTER TABLE public.control_asks DROP CONSTRAINT IF EXISTS control_asks_pkey;
ALTER TABLE public.control_asks ADD CONSTRAINT control_asks_pkey PRIMARY KEY (id);
ALTER TABLE public.control_asks DROP CONSTRAINT IF EXISTS control_asks_profile_id_fkey;
ALTER TABLE public.control_asks ADD CONSTRAINT control_asks_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.control_asks DROP CONSTRAINT IF EXISTS control_asks_decided_by_fkey;
ALTER TABLE public.control_asks ADD CONSTRAINT control_asks_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
-- One open ask per athlete and row.
CREATE UNIQUE INDEX IF NOT EXISTS control_asks_open_uidx ON public.control_asks (profile_id, control_row) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS control_asks_profile_id_idx ON public.control_asks (profile_id, status);
CREATE INDEX IF NOT EXISTS control_asks_decided_by_idx ON public.control_asks (decided_by);
ALTER TABLE public.control_asks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.control_asks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.control_asks TO service_role;
COMMENT ON TABLE public.control_asks IS 'A supervised athlete''s Ask for one step more freedom on a Controls row (323); a guardian answers allowed / declined. One pending ask per athlete and row. Service role only; the one writer is src/lib/family/controls-server.ts.';

-- ── 3. The safety audit feed covers the five rows ───────────────────────────
ALTER TABLE public.safety_settings_audit DROP CONSTRAINT IF EXISTS safety_settings_audit_field_check;
ALTER TABLE public.safety_settings_audit ADD CONSTRAINT safety_settings_audit_field_check
  CHECK (field IN ('visibility', 'messaging_permission', 'comment_moderation',
                   'control_posts', 'control_comments', 'control_chats_kids', 'control_chats_adults', 'control_notifications'));

-- ── 4. notifications: the 259 list + the four Controls types ────────────────
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'follow_request','follow_accepted','new_follower','like','comment',
    'comment_reply','mention','tag','achievement','system_announcement',
    'club_update','team_update','new_message','group_invite','group_update',
    'guardian_invite','athlete_added',
    'event_invite','event_update','event_cancelled','event_response',
    'event_reminder',
    'post_pending_approval','post_approval_result','transfer_update',
    'consent_result',
    'comment_pending_approval','comment_approval_result',
    'follow_request_guardian','follow_update','tag_alert','profile_change',
    'calendar_alert','safety_alert',
    'league_join','league_update','league_request_result',
    'club_join','club_request_result','affiliation_invite','affiliation_update',
    'carpool_offer','carpool_update',
    'roster_invite',
    'competition_entry_pending','competition_entry_decided',
    'org_registration_received','org_registration_placed','org_registration_released',
    'contest_dispute_raised','contest_dispute_resolved',
    'golf_league_round_counted','golf_league_round_confirmed','golf_league_window_closing',
    'org_staff_invite','org_staff_accepted','org_staff_revoked',
    'org_listing_request',
    'site_form_submission',
    'sport_event_invite','sport_event_request','sport_event_request_decision',
    'sport_event_live','sport_event_results',
    'sport_event_reminder',
    'sport_event_match',
    'ticket_update','ticket_critical',
    'moderation_notice',
    'authority_notice',
    'team_roster',
    'challenge','challenge_result',
    'session_reminder',
    'post_heads_up','comment_heads_up','control_ask','control_ask_result'
  ));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (323, '323_family_controls.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 323 APPLIED | 2 | true | true | 323
SELECT '323 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('athlete_controls', 'control_asks')) AS tables_expect_2,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'safety_settings_audit_field_check') LIKE '%control_notifications%' AS audit_fields_expect_true,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_type_check') LIKE '%control_ask_result%' AS types_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_323;
