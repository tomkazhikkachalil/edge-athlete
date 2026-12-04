-- ============================================================================
-- 327_family_managers.sql — Family console, Phase 5: co-managers
-- (docs/specs/family-console.md, "Phase 5")
-- ============================================================================
-- An athlete has up to two guardians and up to four helpers. A helper is a
-- profile_access row with role 'viewer' (today's view-only family member)
-- that a guardian may give abilities. The rules are in
-- src/lib/family/managers.ts; the one writer is managers-server.ts.
--
--   1. profile_access: can_schedule, can_approvals, can_chats (all false),
--      label (a word such as "Grandparent"), alerts (all | safety | digest).
--      Existing rows read exactly as before: no ability, alerts 'all'.
--   2. guardian_invites: grant_label, grant_abilities, carried to the row
--      when the invite is claimed.
--   3. athlete_family_settings: one row per athlete, "both guardians must
--      agree before a control is loosened" (no row = off = today).
--   4. control_agreements: a loosening that waits for the other guardian.
--   5. family_activity: the shared record of who did what ("Recent").
--   6. notifications_type_check gains control_agreement_request,
--      control_agreement_result: the 326 list, re-declared whole.
--
-- The three tables are service-role only (RLS on, no policy, no browser
-- grant), like athlete_controls (323).
--
-- REVERSAL: DROP the three tables; DROP the seven columns; re-ADD the 326
-- CHECK (after deleting the two notice types).
-- Re-runnable until the ledger row lands; a second run stops in the pre-flight.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 327) THEN
    RAISE EXCEPTION '327 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 326 THEN RAISE EXCEPTION '327 pre-flight: ledger head is %, expected 326', n; END IF;
END $$;

-- ── 1. profile_access: abilities, label, alerts ─────────────────────────────
ALTER TABLE public.profile_access
  ADD COLUMN IF NOT EXISTS can_schedule boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_approvals boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_chats boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS label text,
  ADD COLUMN IF NOT EXISTS alerts text NOT NULL DEFAULT 'all';
ALTER TABLE public.profile_access DROP CONSTRAINT IF EXISTS profile_access_alerts_check;
ALTER TABLE public.profile_access ADD CONSTRAINT profile_access_alerts_check CHECK (alerts IN ('all', 'safety', 'digest'));
ALTER TABLE public.profile_access DROP CONSTRAINT IF EXISTS profile_access_label_check;
ALTER TABLE public.profile_access ADD CONSTRAINT profile_access_label_check CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 30);
COMMENT ON COLUMN public.profile_access.can_schedule IS 'Co-managers (327): on a viewer row, may answer invites for the athlete. A guardian has every ability whatever these say.';
COMMENT ON COLUMN public.profile_access.can_approvals IS 'Co-managers (327): on a viewer row, may review posts, comments, fan requests and Ask requests.';
COMMENT ON COLUMN public.profile_access.can_chats IS 'Co-managers (327): on a viewer row, may join the athlete''s co-chats.';
COMMENT ON COLUMN public.profile_access.alerts IS 'Co-managers (327): which notices about this athlete this person gets: all | safety (safety and requests) | digest (the weekly summary only). Safety alerts always reach a guardian.';

-- ── 2. guardian_invites: what the invite will grant ─────────────────────────
ALTER TABLE public.guardian_invites
  ADD COLUMN IF NOT EXISTS grant_label text,
  ADD COLUMN IF NOT EXISTS grant_abilities text[];

-- ── 3. athlete_family_settings ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.athlete_family_settings (
  profile_id uuid NOT NULL,
  loosen_needs_both boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_pkey;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_pkey PRIMARY KEY (profile_id);
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_profile_id_fkey;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.athlete_family_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.athlete_family_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.athlete_family_settings TO service_role;
COMMENT ON TABLE public.athlete_family_settings IS 'Co-managers (327): how an athlete''s guardians decide. No row = either guardian changes Controls alone. Service role only; writer: src/lib/family/managers-server.ts.';

-- ── 4. control_agreements ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.control_agreements (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  change jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT control_agreements_status_check CHECK (status IN ('pending', 'agreed', 'declined', 'withdrawn'))
);
ALTER TABLE public.control_agreements DROP CONSTRAINT IF EXISTS control_agreements_pkey;
ALTER TABLE public.control_agreements ADD CONSTRAINT control_agreements_pkey PRIMARY KEY (id);
ALTER TABLE public.control_agreements DROP CONSTRAINT IF EXISTS control_agreements_profile_id_fkey;
ALTER TABLE public.control_agreements ADD CONSTRAINT control_agreements_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
-- One open request per athlete: a newer one replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS control_agreements_open_uidx ON public.control_agreements (profile_id) WHERE status = 'pending';
ALTER TABLE public.control_agreements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.control_agreements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.control_agreements TO service_role;
COMMENT ON TABLE public.control_agreements IS 'Co-managers (327): one guardian''s change that loosens Controls, waiting for the other guardian to agree. `change` is the applyControls input ({rows, preset}). Service role only.';

-- ── 5. family_activity ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.family_activity (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  actor_id uuid,
  kind text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);
ALTER TABLE public.family_activity DROP CONSTRAINT IF EXISTS family_activity_pkey;
ALTER TABLE public.family_activity ADD CONSTRAINT family_activity_pkey PRIMARY KEY (id);
ALTER TABLE public.family_activity DROP CONSTRAINT IF EXISTS family_activity_profile_id_fkey;
ALTER TABLE public.family_activity ADD CONSTRAINT family_activity_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS family_activity_profile_idx ON public.family_activity (profile_id, created_at DESC);
ALTER TABLE public.family_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.family_activity FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.family_activity TO service_role;
COMMENT ON TABLE public.family_activity IS 'Co-managers (327): the shared record of what an athlete''s managers did (approvals, control changes, chat joins, manager changes). Never message or post content. Service role only; writer: recordFamilyActivity.';

-- ── 6. notifications: the 326 list + the two agreement types ────────────────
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
    'post_heads_up','comment_heads_up','control_ask','control_ask_result',
    'copost_request','copost_result',
    'cochat_request','cochat_result',
    'control_agreement_request','control_agreement_result'
  ));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (327, '327_family_managers.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 327 APPLIED | 7 | 3 | 0 | false | true | 327
SELECT '327 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'profile_access' AND column_name IN ('can_schedule', 'can_approvals', 'can_chats', 'label', 'alerts'))
       OR (table_name = 'guardian_invites' AND column_name IN ('grant_label', 'grant_abilities')))) AS columns_expect_7,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
     AND c.relname IN ('athlete_family_settings', 'control_agreements', 'family_activity') AND c.relrowsecurity) AS tables_with_rls_expect_3,
  (SELECT count(*) FROM public.profile_access WHERE can_schedule OR can_approvals OR can_chats) AS abilities_granted_expect_0,
  has_table_privilege('authenticated', 'public.family_activity', 'SELECT') AS browser_can_read_expect_false,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_type_check') LIKE '%control_agreement_result%' AS types_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_327;
