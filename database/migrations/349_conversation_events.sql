-- ============================================================================
-- 349: notices in a group chat (Tom, Dec 18 2026: "notices in chat when the
--      name changes, the picture changes, a user is added, removed, or
--      leaves"). Runs on BOTH staging and prod BEFORE the code deploys: the
--      thread route selects this table, and a select of a missing table fails.
--
--   Tom's answers (docs/specs/messaging.md, "The group's picture and its
--   notices"):
--     quiet:   a notice is never unread and rings no bell — with ONE
--              exception, a person who is ADDED gets a normal notification
--              (the app writes it; nothing here does);
--     picture: the group's admins set and remove it (the name's rule).
--
--   The model — a table of its own, NOT rows in `messages`:
--     conversation_events (id, conversation_id, actor_id, kind, target_id,
--                          detail, created_at)
--       kind    renamed | picture_changed | picture_removed | added |
--               removed | left
--       actor   who did it (NULL once that account is gone)
--       target  the person added or removed (NULL for the other kinds)
--       detail  the new name, for `renamed`
--     Because a notice is not a message, nothing that counts or lists
--     messages changes: `get_conversation_list`, `get_unread_message_count`,
--     the messages read policy, the type CHECK and `sender_id NOT NULL` are
--     all left exactly as they are.
--     ONE writer: src/lib/messages/events-server.ts (the service role).
--     Readers: the thread route (service role), and a member's browser
--     through the live channel — hence the SELECT policy and the publication.
--
--   The app deployed today never reads or writes this table. No backfill:
--   a chat's history before today has no notices.
--
-- Pre-flight:
--   SELECT tablename FROM pg_publication_tables
--   WHERE pubname = 'supabase_realtime' AND schemaname = 'public' ORDER BY 1;
--   -- conversation_events is NOT in the list before; it is after.
--
-- REVERSAL:
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.conversation_events;
--   DROP TABLE public.conversation_events;
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

DO $$
DECLARE n integer;
BEGIN
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 348 THEN RAISE EXCEPTION '349 pre-flight: ledger head is %, expected 348 or later', n; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.conversation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  kind text NOT NULL,
  target_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conversation_events_kind_check CHECK (kind IN ('renamed', 'picture_changed', 'picture_removed', 'added', 'removed', 'left')),
  CONSTRAINT conversation_events_detail_check CHECK (detail IS NULL OR char_length(detail) <= 200)
);
CREATE INDEX IF NOT EXISTS conversation_events_conversation_idx ON public.conversation_events (conversation_id, created_at DESC);
-- The two profile references are followed when an account is deleted (ON DELETE SET NULL scans by them).
CREATE INDEX IF NOT EXISTS conversation_events_actor_idx ON public.conversation_events (actor_id) WHERE actor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversation_events_target_idx ON public.conversation_events (target_id) WHERE target_id IS NOT NULL;
COMMENT ON TABLE public.conversation_events IS '349: the notices of a group chat (renamed, picture changed or removed, a person added, removed, or left). Not messages: never unread, never a bell. Written by the service role only (src/lib/messages/events-server.ts); a member reads them.';

ALTER TABLE public.conversation_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Participants can view conversation events" ON public.conversation_events;
CREATE POLICY "Participants can view conversation events" ON public.conversation_events
  FOR SELECT TO authenticated
  USING (private.is_conversation_participant(conversation_id, (SELECT auth.uid() AS uid)));

-- The grants (every migration since 270 ships its own): a member reads, the
-- server writes. No browser write exists (325's rule for the chat tables).
REVOKE ALL ON TABLE public.conversation_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversation_events TO authenticated;
GRANT ALL ON TABLE public.conversation_events TO service_role;

-- The live channel: an open chat draws a notice as it happens.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication_tables
              WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversation_events') THEN
    RAISE NOTICE '349: conversation_events already in supabase_realtime — nothing to do';
  ELSE
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_events;
    RAISE NOTICE '349: conversation_events added to supabase_realtime';
  END IF;
END $$;

-- The ledger (226): this file records itself.
INSERT INTO public.schema_migrations (number, name) VALUES (349, '349_conversation_events.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 349 APPLIED | 7 | 1 | 3 | 1 | true | false | 0 | 349
SELECT '349 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'conversation_events') AS cols_expect_7,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'conversation_events') AS policies_expect_1,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'conversation_events' AND indexname <> 'conversation_events_pkey') AS indexes_expect_3,
  (SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conversation_events') AS published_expect_1,
  has_table_privilege('authenticated', 'public.conversation_events', 'SELECT') AS member_reads_expect_true,
  has_table_privilege('authenticated', 'public.conversation_events', 'INSERT') AS member_writes_expect_false,
  (SELECT count(*) FROM public.conversation_events) AS rows_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_349;
