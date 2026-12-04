-- ============================================================================
-- 324_family_copost.sql — Family console, Phase 3: co-posting
-- (docs/specs/family-console.md, "Phase 3")
-- ============================================================================
-- A guardian no longer posts AS the athlete; they post WITH them, and the
-- athlete can OK the post first. This file adds the one new state and the two
-- notices. No table, no column, no policy.
--
--   1. posts_status_check gains 'pending_athlete_ok': a guardian wrote the
--      post for the athlete's profile and it waits for the ATHLETE's OK.
--      Every reader that shows only 'published' already skips it; the athlete
--      (the row's owner) sees it as a request. Only allows MORE values.
--   2. notifications_type_check gains copost_request, copost_result: the 323
--      list, re-declared whole (notification-registry.test.ts parses the
--      highest-numbered one). Only allows MORE values.
--
-- REVERSAL: re-ADD the two CHECKs from 253 and 323 (only after moving any
-- 'pending_athlete_ok' post to 'rejected' and deleting the two notice types).
-- Re-runnable until the ledger row lands; a second run stops in the pre-flight.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 324) THEN
    RAISE EXCEPTION '324 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 323 THEN RAISE EXCEPTION '324 pre-flight: ledger head is %, expected 323', n; END IF;
END $$;

-- ── 1. posts: waiting for the athlete's OK is a status ──────────────────────
ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_status_check;
ALTER TABLE public.posts ADD CONSTRAINT posts_status_check
  CHECK (status IN ('published', 'pending_approval', 'rejected', 'changes_requested', 'hidden', 'profile_hidden', 'draft', 'pending_athlete_ok'));
COMMENT ON COLUMN public.posts.status IS 'published (the feed) · pending_approval / rejected / changes_requested (a supervised author''s approval queue, 051/129) · hidden (moderation, 223) · profile_hidden (the owner''s hide, 241) · draft (253: recorded, not yet posted) · pending_athlete_ok (324: a guardian''s co-post waiting for the athlete''s OK; the athlete publishes or declines it, PATCH /api/posts athlete_ok / athlete_decline).';

-- ── 2. notifications: the 323 list + the two co-post types ──────────────────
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
    'copost_request','copost_result'
  ));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (324, '324_family_copost.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 324 APPLIED | true | true | 324
SELECT '324 APPLIED' AS result,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'posts_status_check') LIKE '%pending_athlete_ok%' AS status_expect_true,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_type_check') LIKE '%copost_result%' AS types_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_324;
