-- ============================================================================
-- 328_family_safety.sql — Family console, Phase 6a: Lock now, club-verified
-- adults, quiet hours (docs/specs/family-console.md, "Phase 6a")
-- ============================================================================
--   1. athlete_locks: one row while an athlete's account is locked by a
--      guardian, with the settings to put back on unlock. Service role only.
--   2. athlete_family_settings: club_verified (ask | pre_approved) and the
--      quiet hours window (quiet_start, quiet_end, quiet_tz; NULL = none).
--   3. messages.quiet_for / deliver_after: a message sent to a managed
--      athlete during their quiet hours waits. The athlete named in
--      quiet_for does not see it (list, unread count, thread, realtime)
--      until deliver_after. Everyone else sees it at once. NO foreign key on
--      quiet_for, on purpose (a second key from messages to profiles makes
--      the sender embed ambiguous to PostgREST; see 326).
--   4. The messages read policy, get_unread_message_count and
--      get_conversation_list follow the two columns. Same signatures, same
--      grants. A message with quiet_for NULL (every message today) reads
--      exactly as before.
--
-- REVERSAL: re-create the policy and get_unread_message_count from the
-- baseline and get_conversation_list from 326; DROP the two messages columns,
-- the four settings columns and athlete_locks.
-- NULL care: every filter is written `quiet_for IS NULL OR ...`. `NOT (quiet_for = x AND ...)`
-- is NULL for an ordinary message and would drop it (caught on staging, Dec 4).
-- Re-runnable until the ledger row lands; a second run stops in the pre-flight.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 328) THEN
    RAISE EXCEPTION '328 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 327 THEN RAISE EXCEPTION '328 pre-flight: ledger head is %, expected 327', n; END IF;
END $$;

-- ── 1. athlete_locks ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.athlete_locks (
  profile_id uuid NOT NULL,
  locked_by uuid,
  locked_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE public.athlete_locks DROP CONSTRAINT IF EXISTS athlete_locks_pkey;
ALTER TABLE public.athlete_locks ADD CONSTRAINT athlete_locks_pkey PRIMARY KEY (profile_id);
ALTER TABLE public.athlete_locks DROP CONSTRAINT IF EXISTS athlete_locks_profile_id_fkey;
ALTER TABLE public.athlete_locks ADD CONSTRAINT athlete_locks_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.athlete_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.athlete_locks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.athlete_locks TO service_role;
COMMENT ON TABLE public.athlete_locks IS 'Lock now (328): a row = this managed athlete''s account is locked by a guardian. `snapshot` holds the visibility and messaging setting to put back on unlock. Service role only; writer: src/lib/family/safety-server.ts.';

-- ── 2. athlete_family_settings: club-verified adults, quiet hours ───────────
ALTER TABLE public.athlete_family_settings
  ADD COLUMN IF NOT EXISTS club_verified text NOT NULL DEFAULT 'ask',
  ADD COLUMN IF NOT EXISTS quiet_start time,
  ADD COLUMN IF NOT EXISTS quiet_end time,
  ADD COLUMN IF NOT EXISTS quiet_tz text;
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_club_verified_check;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_club_verified_check CHECK (club_verified IN ('ask', 'pre_approved'));
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_quiet_check;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_quiet_check CHECK ((quiet_start IS NULL) = (quiet_end IS NULL));

-- ── 3. messages: waiting through quiet hours ────────────────────────────────
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS quiet_for uuid,
  ADD COLUMN IF NOT EXISTS deliver_after timestamptz;
COMMENT ON COLUMN public.messages.quiet_for IS 'Quiet hours (328): the managed athlete this message waits for. NULL = an ordinary message. No FK on purpose (see the file header).';
COMMENT ON COLUMN public.messages.deliver_after IS 'Quiet hours (328): when the athlete in quiet_for starts seeing this message.';

-- ── 4a. The read policy (realtime rides it) ─────────────────────────────────
DROP POLICY IF EXISTS "Participants can view messages" ON public.messages;
CREATE POLICY "Participants can view messages" ON public.messages
  AS PERMISSIVE
  FOR SELECT
  TO public
  USING (
    (deleted_at IS NULL)
    AND private.is_conversation_participant(conversation_id, (SELECT auth.uid() AS uid))
    AND (quiet_for IS NULL OR quiet_for <> (SELECT auth.uid() AS uid) OR deliver_after <= now())
  );

-- ── 4b. The unread count ────────────────────────────────────────────────────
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
    AND (m.quiet_for IS NULL OR m.quiet_for <> p_user_id OR m.deliver_after <= now())   -- 328
    AND (CASE WHEN m.quiet_for = p_user_id THEN COALESCE(m.deliver_after, m.created_at) ELSE m.created_at END) > GREATEST(
      COALESCE(cp.last_read_at, cp.joined_at, '-infinity'::timestamptz),
      COALESCE(cp.joined_at, '-infinity'::timestamptz)
    );
$function$;

-- ── 4c. The conversation list (326's body + the quiet filter) ───────────────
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
            AND (
              GREATEST(mc.last_read_at, mc.joined_at) IS NULL
              OR (CASE WHEN um.quiet_for = p_user_id THEN COALESCE(um.deliver_after, um.created_at) ELSE um.created_at END)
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

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (328, '328_family_safety.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 328 APPLIED | 6 | true | true | true | false | 0 | 328
SELECT '328 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'messages' AND column_name IN ('quiet_for', 'deliver_after'))
       OR (table_name = 'athlete_family_settings' AND column_name IN ('club_verified', 'quiet_start', 'quiet_end', 'quiet_tz')))) AS columns_expect_6,
  (SELECT qual LIKE '%quiet_for%' FROM pg_policies WHERE schemaname = 'public' AND tablename = 'messages' AND policyname = 'Participants can view messages') AS policy_expect_true,
  (SELECT bool_and(pg_get_functiondef(p.oid) LIKE '%quiet_for%') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('get_conversation_list', 'get_unread_message_count')) AS functions_expect_true,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.athlete_locks'::regclass) AS locks_rls_expect_true,
  has_function_privilege('authenticated', 'public.get_unread_message_count(uuid)', 'EXECUTE') AS browser_can_call_expect_false,
  (SELECT count(*) FROM public.messages WHERE quiet_for IS NOT NULL) AS waiting_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_328;
