-- ============================================================================
-- 333_family_closing.sql — the Family console's closing phase
-- (docs/specs/family-console.md, "The closing phase")
-- ============================================================================
--   1. message_holds: quiet hours for GROUP chats. One row per message per
--      managed member it waits for. The three readers (the messages read
--      policy, the unread count, the conversation list) also skip a message
--      the viewer has a hold on. 328's quiet_for / deliver_after keep working.
--   2. profile_transfers.keep_chats: the chats the athlete keeps at the
--      handover.
--   3. notifications_type_check gains `chat_heads_up` (332's list, whole).
--   4. athlete_family_settings.public_listing: how a managed athlete appears
--      on public team pages (`masked` = today, `hidden`). The website builder
--      reads it through publicListingFor.
--   5. family_live_stamp: any game, not only a golf round.
--
-- REVERSAL: DROP TABLE message_holds and re-run 328's sections 4a-4c; drop the
-- two columns; re-ADD 332's CHECK after deleting `chat_heads_up` rows; re-run
-- 329's family_live_stamp.
-- Idempotent. Run on staging (scripts/staging-sql.mjs) and on production
-- (SQL editor), after 332.
-- ============================================================================

-- ── 1. message_holds ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.message_holds (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL,
  deliver_after timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, profile_id)
);
CREATE INDEX IF NOT EXISTS message_holds_profile_idx ON public.message_holds (profile_id, deliver_after);
COMMENT ON TABLE public.message_holds IS 'Quiet hours in group chats (333): this message waits for this managed athlete until deliver_after. Service role only; readers go through the messages policy and the two list functions. profile_id has no FK on purpose (328: a hold must never block an account deletion).';
ALTER TABLE public.message_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.message_holds FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.message_holds TO service_role;

-- The policy cannot read a zero-policy table as the viewer: one small
-- definer function answers "does this message wait for this viewer now?".
CREATE OR REPLACE FUNCTION private.message_waits_for(p_message_id uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.message_holds h
     WHERE h.message_id = p_message_id AND h.profile_id = p_viewer AND h.deliver_after > now()
  );
$function$;
REVOKE EXECUTE ON FUNCTION private.message_waits_for(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.message_waits_for(uuid, uuid) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "Participants can view messages" ON public.messages;
CREATE POLICY "Participants can view messages" ON public.messages
  AS PERMISSIVE
  FOR SELECT
  TO public
  USING (
    (deleted_at IS NULL)
    AND private.is_conversation_participant(conversation_id, (SELECT auth.uid() AS uid))
    AND (quiet_for IS NULL OR quiet_for <> (SELECT auth.uid() AS uid) OR deliver_after <= now())
    AND NOT private.message_waits_for(id, (SELECT auth.uid() AS uid))
  );

CREATE OR REPLACE FUNCTION public.get_unread_message_count(p_user_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT count(*)
  FROM public.conversation_participants cp
  JOIN public.messages m
    ON m.conversation_id = cp.conversation_id
  WHERE cp.profile_id = p_user_id
    AND cp.left_at IS NULL
    AND cp.held_at IS NULL              -- 131
    AND m.sender_id <> p_user_id
    AND m.deleted_at IS NULL
    AND (m.quiet_for IS NULL OR m.quiet_for <> p_user_id OR m.deliver_after <= now())
    AND NOT EXISTS (SELECT 1 FROM public.message_holds h WHERE h.message_id = m.id AND h.profile_id = p_user_id AND h.deliver_after > now())   -- 333   -- 328
    AND COALESCE((SELECT h.deliver_after FROM public.message_holds h WHERE h.message_id = m.id AND h.profile_id = p_user_id), (CASE WHEN m.quiet_for = p_user_id THEN COALESCE(m.deliver_after, m.created_at) ELSE m.created_at END)) > GREATEST(
      COALESCE(cp.last_read_at, cp.joined_at, '-infinity'::timestamptz),
      COALESCE(cp.joined_at, '-infinity'::timestamptz)
    );
$function$;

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
            -- Quiet hours (328): a message waiting for this viewer is not there yet.
            AND (m.quiet_for IS NULL OR m.quiet_for <> p_user_id OR m.deliver_after <= now())
          AND NOT EXISTS (SELECT 1 FROM public.message_holds h WHERE h.message_id = m.id AND h.profile_id = p_user_id AND h.deliver_after > now())   -- 333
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
            -- Quiet hours (328): not counted while it waits; once delivered it
            -- counts from its delivery time, so reading at night cannot bury it.
            AND (um.quiet_for IS NULL OR um.quiet_for <> p_user_id OR um.deliver_after <= now())
    AND NOT EXISTS (SELECT 1 FROM public.message_holds h WHERE h.message_id = um.id AND h.profile_id = p_user_id AND h.deliver_after > now())   -- 333
            AND (
              GREATEST(mc.last_read_at, mc.joined_at) IS NULL
              OR COALESCE((SELECT h.deliver_after FROM public.message_holds h WHERE h.message_id = um.id AND h.profile_id = p_user_id), (CASE WHEN um.quiet_for = p_user_id THEN COALESCE(um.deliver_after, um.created_at) ELSE um.created_at END))
                 > GREATEST(mc.last_read_at, mc.joined_at)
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

-- ── 2. The chats an athlete keeps at the handover ───────────────────────────
ALTER TABLE public.profile_transfers ADD COLUMN IF NOT EXISTS keep_chats uuid[];
COMMENT ON COLUMN public.profile_transfers.keep_chats IS 'Family console (333): the co-chats the athlete chose to carry on without the guardian. NULL or empty = every co-chat becomes read-only (326).';

-- ── 3. One more notification type ───────────────────────────────────────────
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
    'family_notice','chat_heads_up'
  ));

-- ── 4. How a managed athlete appears on public team pages ───────────────────
ALTER TABLE public.athlete_family_settings ADD COLUMN IF NOT EXISTS public_listing text;
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_public_listing_check;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_public_listing_check CHECK (public_listing IS NULL OR public_listing IN ('masked', 'hidden'));
COMMENT ON COLUMN public.athlete_family_settings.public_listing IS 'Family console (333): `hidden` = not shown on public team pages; NULL / `masked` = initials only (today). Read through publicListingFor.';

-- ── 5. Live limits for any game ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.family_live_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  w text;
  l text;
BEGIN
  IF caller IN ('authenticated', 'anon') THEN
    NEW.family_live_watch := NULL;
    NEW.family_live_location := NULL;
    NEW.family_live_restore := NULL;
  END IF;
  IF NEW.family_live_restore IS NULL AND NEW.family_live_location IS NULL
     AND NEW.status IN ('pending', 'active') THEN   -- 333: any game, not only golf
    SELECT s.live_watch, s.live_location INTO w, l
      FROM public.athlete_family_settings s
      JOIN public.profiles p ON p.id = s.profile_id
     WHERE s.profile_id = NEW.creator_id AND p.supervision_state = 'supervised';
    IF w IS NOT NULL OR l IS NOT NULL THEN
      NEW.family_live_location := l;
      -- A round the athlete made private stays as they made it.
      IF COALESCE(NEW.visibility, 'public') = 'public' THEN
        NEW.family_live_watch := w;
        NEW.family_live_restore := 'public';
        NEW.visibility := 'participants_only';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (333, '333_family_closing.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 333 APPLIED | true | false | 2 | true | false | 333
SELECT '333 APPLIED' AS result,
  (to_regclass('public.message_holds') IS NOT NULL) AS holds_table_expect_true,
  has_table_privilege('authenticated', 'public.message_holds', 'SELECT') AS browser_reads_holds_expect_false,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'profile_transfers' AND column_name = 'keep_chats') OR (table_name = 'athlete_family_settings' AND column_name = 'public_listing'))) AS columns_expect_2,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_type_check') LIKE '%chat_heads_up%' AS type_expect_true,
  (SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'family_live_stamp') LIKE '%golf_round%' AS stamp_is_golf_only_expect_false,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_333;
