-- ============================================================================
-- 350: a site's old web addresses (Tom's website design, Dec 2026, spec v2
--      section 5.3: "Keep a table of old addresses. An old address forwards
--      permanently to the new one and stays reserved for that club for 12
--      months."). docs/specs/site-setup.md, "Step 3".
--
--   The model — one row per address a site has LEFT:
--     org_site_old_addresses (subdomain, site_id, retired_at, reserved_until,
--                             retired_by)
--       subdomain       the address the site used to have (lowercase, the
--                       same shape as org_sites.subdomain); the key, so one
--                       old address points at one site
--       site_id         the site it forwards to (its CURRENT address is read
--                       from org_sites, so a second change needs no rewrite)
--       reserved_until  nobody else can take the address before this time
--       retired_by      who changed it (NULL once that account is gone)
--     ONE writer and ONE reader: src/lib/org-sites/address-server.ts (the
--     service role). No browser reads or writes it: RLS on, no policies.
--
--   Runs on BOTH staging and prod. The code is safe BEFORE this runs: a read
--   of the missing table is treated as "no old address", and the change
--   endpoint answers "not available yet". No backfill: no site has changed
--   its address before today.
--
-- REVERSAL:
--   DROP TABLE public.org_site_old_addresses;
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

DO $$
DECLARE n integer;
BEGIN
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 349 THEN RAISE EXCEPTION '350 pre-flight: ledger head is %, expected 349 or later', n; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.org_site_old_addresses (
  subdomain text PRIMARY KEY,
  site_id uuid NOT NULL REFERENCES public.org_sites(id) ON DELETE CASCADE,
  retired_at timestamptz NOT NULL DEFAULT now(),
  reserved_until timestamptz NOT NULL,
  retired_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT org_site_old_addresses_shape_check CHECK (subdomain = lower(subdomain) AND char_length(subdomain) BETWEEN 3 AND 63)
);
-- Followed when a site is deleted (ON DELETE CASCADE) and when a site's old addresses are counted.
CREATE INDEX IF NOT EXISTS org_site_old_addresses_site_idx ON public.org_site_old_addresses (site_id);
-- Followed when an account is deleted (ON DELETE SET NULL scans by it).
CREATE INDEX IF NOT EXISTS org_site_old_addresses_retired_by_idx ON public.org_site_old_addresses (retired_by) WHERE retired_by IS NOT NULL;
COMMENT ON TABLE public.org_site_old_addresses IS '350: the web addresses a site has left. An old address forwards to the site''s current one and is reserved for it until reserved_until. Service role only.';

ALTER TABLE public.org_site_old_addresses ENABLE ROW LEVEL SECURITY;

-- The grants (every migration since 270 ships its own): the server only.
REVOKE ALL ON TABLE public.org_site_old_addresses FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.org_site_old_addresses TO service_role;

-- The ledger (226): this file records itself.
INSERT INTO public.schema_migrations (number, name) VALUES (350, '350_org_site_old_addresses.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 350 APPLIED | 5 | 0 | 2 | true | false | false | 0 | 350
SELECT '350 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'org_site_old_addresses') AS cols_expect_5,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'org_site_old_addresses') AS policies_expect_0,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'org_site_old_addresses' AND indexname <> 'org_site_old_addresses_pkey') AS indexes_expect_2,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.org_site_old_addresses'::regclass) AS rls_expect_true,
  has_table_privilege('authenticated', 'public.org_site_old_addresses', 'SELECT') AS member_reads_expect_false,
  has_table_privilege('anon', 'public.org_site_old_addresses', 'SELECT') AS anon_reads_expect_false,
  (SELECT count(*) FROM public.org_site_old_addresses) AS rows_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_350;
