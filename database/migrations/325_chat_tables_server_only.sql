-- ============================================================================
-- 325_chat_tables_server_only.sql — the chat tables are written by the server
-- only (docs/specs/messaging.md; found Dec 3 2026 while planning co-chat)
-- ============================================================================
-- Every chat write the app makes goes through an API route with the service
-- role: the route is where blocks, who-can-message, a guardian's hold, a
-- frozen thread and rate limits are checked. Four baseline policies also let
-- a signed-in member write the same tables straight from the browser, past
-- every one of those checks:
--
--   conversation_participants  "Users can update own participant row"
--       no WITH CHECK: a member could change ANY column of their own row
--       (role → 'admin', and the hold a guardian's approval clears).
--   conversations              "Participants can update group settings"
--       any member could change any column (frozen_at included).
--   messages                   "Participants can insert messages"
--       a member could post without the send route (a frozen thread, a
--       refused contact).
--   messages                   "Sender can soft-delete own message"
--       no WITH CHECK: a sender could rewrite a sent message's content.
--
-- The app uses none of them (no browser code writes these tables), so they
-- are dropped, and INSERT / UPDATE / DELETE / TRUNCATE are revoked from anon
-- and authenticated. Reading is unchanged: the SELECT policies and grants
-- stay, and realtime delivery (which reads through them) with it.
--
-- REVERSAL: re-create the four policies and re-GRANT from the baseline
-- (000_rebuild.sql). Re-runnable until the ledger row lands.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 325) THEN
    RAISE EXCEPTION '325 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 324 THEN RAISE EXCEPTION '325 pre-flight: ledger head is %, expected 324', n; END IF;
END $$;

-- ── 1. The write policies go ────────────────────────────────────────────────
DROP POLICY IF EXISTS "Users can update own participant row" ON public.conversation_participants;
DROP POLICY IF EXISTS "Participants can update group settings" ON public.conversations;
DROP POLICY IF EXISTS "Participants can insert messages" ON public.messages;
DROP POLICY IF EXISTS "Sender can soft-delete own message" ON public.messages;

-- ── 2. And the write grants (RLS stays on; this is the second lock) ─────────
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.conversation_participants FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.conversations FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.messages FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (325, '325_chat_tables_server_only.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 325 APPLIED | 0 | 3 | false | true | true | 325
SELECT '325 APPLIED' AS result,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
     AND tablename IN ('conversations', 'conversation_participants', 'messages') AND cmd <> 'SELECT') AS write_policies_expect_0,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
     AND tablename IN ('conversations', 'conversation_participants', 'messages') AND cmd = 'SELECT') AS read_policies_expect_3,
  (has_table_privilege('authenticated', 'public.messages', 'INSERT')
     OR has_table_privilege('authenticated', 'public.conversation_participants', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.conversations', 'UPDATE')
     OR has_table_privilege('anon', 'public.messages', 'INSERT')) AS browser_can_write_expect_false,
  (has_table_privilege('authenticated', 'public.messages', 'SELECT')
     AND has_table_privilege('authenticated', 'public.conversations', 'SELECT')
     AND has_table_privilege('authenticated', 'public.conversation_participants', 'SELECT')) AS browser_can_read_expect_true,
  (has_table_privilege('service_role', 'public.messages', 'INSERT')
     AND has_table_privilege('service_role', 'public.conversation_participants', 'UPDATE')) AS server_can_write_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_325;
