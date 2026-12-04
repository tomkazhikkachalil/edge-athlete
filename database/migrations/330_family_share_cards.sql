-- ============================================================================
-- 330_family_share_cards.sql — Family console, Phase 6c: the recruiting
-- share card (docs/specs/family-console.md, "Phase 6c")
-- ============================================================================
--   athlete_share_cards: a link a guardian makes to a managed athlete's stats
--   card. It expires (7, 30 or 90 days) and can be turned off. Only the
--   sha256 of the token is stored; the link itself is shown once, when it is
--   made. Service role only: the browser never reads this table. Writer:
--   src/lib/family/share-card-server.ts.
--
--   Nothing else in 6c needs the database: the weekly recap, the caption
--   hints and the record export are reads of what is already there.
--
-- Idempotent. Run on staging (scripts/staging-sql.mjs) and on production
-- (SQL editor), after 329.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.athlete_share_cards (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  token_hash text NOT NULL,
  created_by uuid,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);
ALTER TABLE public.athlete_share_cards DROP CONSTRAINT IF EXISTS athlete_share_cards_pkey;
ALTER TABLE public.athlete_share_cards ADD CONSTRAINT athlete_share_cards_pkey PRIMARY KEY (id);
ALTER TABLE public.athlete_share_cards DROP CONSTRAINT IF EXISTS athlete_share_cards_profile_id_fkey;
ALTER TABLE public.athlete_share_cards ADD CONSTRAINT athlete_share_cards_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS athlete_share_cards_token_idx ON public.athlete_share_cards (token_hash);
CREATE INDEX IF NOT EXISTS athlete_share_cards_profile_idx ON public.athlete_share_cards (profile_id);
ALTER TABLE public.athlete_share_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.athlete_share_cards FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.athlete_share_cards TO service_role;
COMMENT ON TABLE public.athlete_share_cards IS 'Recruiting share card (330): an expiring, revocable link to a managed athlete''s stats card. token_hash is sha256 of the link''s token. created_by carries no foreign key on purpose (the record outlives the guardian''s seat). Service role only; writer: src/lib/family/share-card-server.ts.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (330, '330_family_share_cards.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 330 APPLIED | true | false | 0 | 330
SELECT '330 APPLIED' AS result,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.athlete_share_cards'::regclass) AS rls_expect_true,
  has_table_privilege('authenticated', 'public.athlete_share_cards', 'SELECT') AS browser_can_read_expect_false,
  (SELECT count(*) FROM public.athlete_share_cards) AS rows_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_330;
