-- ============================================================================
-- 332_family_notice.sql — the notice a managed athlete gets when a guardian
-- does something to their account (docs/specs/family-console.md, "The
-- bullet-proof round", PR 3: the child's side)
-- ============================================================================
--   notifications_type_check gains ONE value, `family_notice`: the 326 list,
--   re-declared whole. Only allows MORE values; no row changes.
--   Sender: recordFamilyActivity (src/lib/family/managers-server.ts), words
--   in src/lib/family/athlete-notice.ts.
--
-- REVERSAL: delete the `family_notice` rows, re-ADD the 326 CHECK.
-- Idempotent. Run on staging (scripts/staging-sql.mjs) and on production
-- (SQL editor), after 331.
-- ============================================================================

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'follow_request','follow_accepted','new_follower','like','comment',
    'comment_reply','mention','tag','achievement','system_announcement',
    'club_update','team_update','new_message','group_invite','group_update',
    'guardian_invite','athlete_added','event_invite','event_update',
    'event_cancelled','event_response','event_reminder',
    'post_pending_approval','post_approval_result','transfer_update',
    'consent_result','comment_pending_approval','comment_approval_result',
    'follow_request_guardian','follow_update','tag_alert','profile_change',
    'calendar_alert','safety_alert','league_join','league_update',
    'league_request_result','club_join','club_request_result',
    'affiliation_invite','affiliation_update','carpool_offer',
    'carpool_update','roster_invite','competition_entry_pending',
    'competition_entry_decided','org_registration_received',
    'org_registration_placed','org_registration_released',
    'contest_dispute_raised','contest_dispute_resolved',
    'golf_league_round_counted','golf_league_round_confirmed',
    'golf_league_window_closing','org_staff_invite','org_staff_accepted',
    'org_staff_revoked','org_listing_request','site_form_submission',
    'sport_event_invite','sport_event_request','sport_event_request_decision',
    'sport_event_live','sport_event_results','sport_event_reminder',
    'sport_event_match','ticket_update','ticket_critical','moderation_notice',
    'authority_notice','team_roster','challenge','challenge_result',
    'session_reminder','post_heads_up','comment_heads_up','control_ask',
    'control_ask_result','copost_request','copost_result','cochat_request',
    'cochat_result','control_agreement_request','control_agreement_result',
    'family_notice'
  ));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (332, '332_family_notice.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 332 APPLIED | true | 85 | 332
SELECT '332 APPLIED' AS result,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_type_check') LIKE '%family_notice%' AS type_expect_true,
  (SELECT array_length(regexp_split_to_array(pg_get_constraintdef(oid), '::text'), 1) - 1 FROM pg_constraint WHERE conname = 'notifications_type_check') AS types_expect_85,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_332;
