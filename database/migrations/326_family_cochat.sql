-- ============================================================================
-- 326_family_cochat.sql — Family console, Phase 4: co-chat
-- (docs/specs/family-console.md, "Phase 4")
-- ============================================================================
-- With "Chats with adults" at Together, an adult reaches a managed athlete
-- only in a chat a guardian sits in. This file adds the facts; the rules are
-- in src/lib/family/cochat.ts and the one writer is cochat-server.ts. The
-- chat tables take no browser write (325), so these columns are the
-- server's alone.
--
--   1. conversations.cochat_for   the athlete a one-to-one co-chat is for
--                                 (NULL = an ordinary chat). Such a chat is
--                                 type 'group': adult, athlete, guardian(s).
--      conversations.paused_at    nobody can send until a guardian joins.
--      conversations.closed_at    read-only for good (the handover).
--   2. conversation_participants.seat_for
--                                 set on a GUARDIAN's row: the athlete they
--                                 sit in this chat for (a co-chat, or a group
--                                 chat with an adult in it).
--   3. get_conversation_list returns the four (same signature, same grants).
--   4. notifications_type_check gains cochat_request, cochat_result: the 324
--      list, re-declared whole. Only allows MORE values.
--
-- REVERSAL: re-create get_conversation_list from 131; DROP the four columns;
-- re-ADD the 324 CHECK (after deleting the two notice types).
-- Re-runnable until the ledger row lands; a second run stops in the pre-flight.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 326) THEN
    RAISE EXCEPTION '326 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 325 THEN RAISE EXCEPTION '326 pre-flight: ledger head is %, expected 325', n; END IF;
END $$;

-- NO foreign key on cochat_for or seat_for, on purpose: a second key from
-- these tables to profiles makes every `profile:profiles (...)` embed on them
-- ambiguous to PostgREST, which fails the read (found on staging, Dec 4).
-- A profile id that no longer exists matches nobody and is harmless.

-- ── 1. conversations ────────────────────────────────────────────────────────
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS cochat_for uuid,
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz;
COMMENT ON COLUMN public.conversations.cochat_for IS 'Co-chat (326): the managed athlete this chat with an adult is for. NULL = an ordinary chat. Written only by src/lib/family/cochat-server.ts.';
COMMENT ON COLUMN public.conversations.paused_at IS 'Co-chat (326): no guardian sits in it; nobody can send until one joins.';
COMMENT ON COLUMN public.conversations.closed_at IS 'Co-chat (326): read-only for good (the athlete took over the account).';
CREATE INDEX IF NOT EXISTS idx_conversations_cochat_for ON public.conversations (cochat_for) WHERE cochat_for IS NOT NULL;

-- ── 2. conversation_participants ────────────────────────────────────────────
ALTER TABLE public.conversation_participants
  ADD COLUMN IF NOT EXISTS seat_for uuid;
COMMENT ON COLUMN public.conversation_participants.seat_for IS 'Co-chat (326): on a guardian''s row, the athlete they sit in this chat for. NULL for everyone else.';
CREATE INDEX IF NOT EXISTS idx_conversation_participants_seat_for ON public.conversation_participants (seat_for) WHERE seat_for IS NOT NULL;

-- ── 3. The list returns them (131's body + the four fields) ────────────────
CREATE OR REPLACE FUNCTION public.get_conversation_list(p_user_id uuid, p_limit integer DEFAULT NULL::integer, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH my_convs AS (
    SELECT cp.conversation_id, cp.last_read_at, cp.joined_at
    FROM public.conversation_participants cp
    WHERE cp.profile_id = p_user_id
      AND cp.left_at IS NULL
      AND cp.held_at IS NULL            -- 131: held children see nothing
  )
  SELECT COALESCE(jsonb_agg(sub.conv_json ORDER BY sub.updated_at DESC), '[]'::jsonb)
  FROM (
    SELECT
      c.updated_at,
      jsonb_build_object(
        'id', c.id,
        'type', c.type,
        'name', c.name,
        'avatar_url', c.avatar_url,
        'created_by', c.created_by,
        'created_at', c.created_at,
        'updated_at', c.updated_at,
        -- Co-chat (326): who it is for, and whether it is paused or closed.
        'cochat_for', c.cochat_for,
        'paused_at', c.paused_at,
        'closed_at', c.closed_at,
        -- All active participants (for avatars/names; the client derives the
        -- "other" participant of a DM from this). held_at exposed (131) so
        -- the SENDER can render the "waiting for approval" chip.
        'participants', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', pp.id,
            'conversation_id', pp.conversation_id,
            'profile_id', pp.profile_id,
            'role', pp.role,
            'last_read_at', pp.last_read_at,
            'is_muted', pp.is_muted,
            'joined_at', pp.joined_at,
            'left_at', pp.left_at,
            'held_at', pp.held_at,
            'seat_for', pp.seat_for,
            'profile', jsonb_build_object(
              'id', pr.id,
              'first_name', pr.first_name,
              'last_name', pr.last_name,
              'full_name', pr.full_name,
              'avatar_url', pr.avatar_url,
              'handle', pr.handle
            )
          ))
          FROM public.conversation_participants pp
          JOIN public.profiles pr ON pr.id = pp.profile_id
          WHERE pp.conversation_id = c.id
            AND pp.left_at IS NULL
        ), '[]'::jsonb),
        -- Latest non-deleted message, with its sender's profile.
        'last_message', (
          SELECT jsonb_build_object(
            'id', m.id,
            'conversation_id', m.conversation_id,
            'sender_id', m.sender_id,
            'type', m.type,
            'content', m.content,
            'media_url', m.media_url,
            'media_type', m.media_type,
            'shared_post_id', m.shared_post_id,
            'shared_profile_id', m.shared_profile_id,
            'deleted_at', m.deleted_at,
            'created_at', m.created_at,
            'updated_at', m.updated_at,
            'sender', jsonb_build_object(
              'id', sp.id,
              'first_name', sp.first_name,
              'last_name', sp.last_name,
              'full_name', sp.full_name,
              'avatar_url', sp.avatar_url,
              'handle', sp.handle
            )
          )
          FROM public.messages m
          JOIN public.profiles sp ON sp.id = m.sender_id
          WHERE m.conversation_id = c.id
            AND m.deleted_at IS NULL
          ORDER BY m.created_at DESC
          LIMIT 1
        ),
        -- Messages from OTHERS after the unread floor (later of last_read_at
        -- and joined_at). GREATEST ignores NULLs → null last_read_at = joined_at.
        'unread_count', (
          SELECT count(*)
          FROM public.messages um
          WHERE um.conversation_id = c.id
            AND um.sender_id <> p_user_id
            AND um.deleted_at IS NULL
            AND (
              GREATEST(mc.last_read_at, mc.joined_at) IS NULL
              OR um.created_at > GREATEST(mc.last_read_at, mc.joined_at)
            )
        ),
        'my_participant', jsonb_build_object(
          'id', myp.id,
          'conversation_id', myp.conversation_id,
          'profile_id', myp.profile_id,
          'role', myp.role,
          'last_read_at', myp.last_read_at,
          'is_muted', myp.is_muted,
          'joined_at', myp.joined_at,
          'left_at', myp.left_at,
          'held_at', myp.held_at,
          'seat_for', myp.seat_for,
          'profile', jsonb_build_object(
            'id', mypr.id,
            'first_name', mypr.first_name,
            'last_name', mypr.last_name,
            'full_name', mypr.full_name,
            'avatar_url', mypr.avatar_url,
            'handle', mypr.handle
          )
        )
      ) AS conv_json
    FROM my_convs mc
    JOIN public.conversations c ON c.id = mc.conversation_id
    JOIN public.conversation_participants myp
      ON myp.conversation_id = c.id
     AND myp.profile_id = p_user_id
     AND myp.left_at IS NULL
     AND myp.held_at IS NULL            -- 131 (mirror of my_convs)
    JOIN public.profiles mypr ON mypr.id = p_user_id
    WHERE (p_before IS NULL OR c.updated_at < p_before)
    ORDER BY c.updated_at DESC
    LIMIT p_limit
  ) sub;
$function$;

-- ── 4. notifications: the 324 list + the two co-chat types ──────────────────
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
    'cochat_request','cochat_result'
  ));

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (326, '326_family_cochat.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 326 APPLIED | 4 | true | true | false | 326
SELECT '326 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'conversations' AND column_name IN ('cochat_for', 'paused_at', 'closed_at'))
       OR (table_name = 'conversation_participants' AND column_name = 'seat_for'))) AS columns_expect_4,
  (SELECT pg_get_functiondef(p.oid) LIKE '%seat_for%' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'get_conversation_list') AS list_expect_true,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_type_check') LIKE '%cochat_result%' AS types_expect_true,
  has_function_privilege('authenticated', 'public.get_conversation_list(uuid, integer, timestamptz)', 'EXECUTE') AS browser_can_call_expect_false,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_326;
