-- ============================================================================
-- 344: progress photos (Training tab redesign, Task F, Dec 15 2026). Runs on
--      BOTH staging and prod BEFORE the code deploys: the new app reads and
--      writes `progress_photos`.
--
--   Tom's spec (docs/specs/training-tab-redesign.md, "Body" and Privacy):
--   progress photos are the athlete's alone, "never shown to anyone else",
--   "stored privately, never public", and off for a supervised child profile.
--
--   The model (one table):
--     progress_photos
--       storage_path  the file in the PRIVATE `uploads` bucket, under
--                     progress/<profile id>/ (one row a file)
--       taken_on      the day the photo is of (the athlete's own date)
--
--   SERVER ONLY: row security on with no policy, nothing granted to anon or
--   authenticated. ONE writer and ONE reader: src/lib/training/photos-server.ts
--   behind /api/training/photos. No feed, search, profile grid or public route
--   reads this table; the file is served only to the athlete.
--
--   The app deployed today never touches the table, so this is safe to run
--   before the code arrives.
--
-- REVERSAL: DROP TABLE public.progress_photos;  (the files stay in storage
--           until the weekly sweep, which then no longer finds them in use)
--
-- PRE-FLIGHT (expect: 0 rows):
--   SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'progress_photos';
--
-- Idempotent. Run in the Supabase SQL editor as a single execution.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.progress_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  storage_path text NOT NULL,
  taken_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The key onto profiles is declared by name, so the departed-account classification reads it
-- (profile-fk-classification.test.ts sees only this form; the name is the one Postgres gives an inline key).
ALTER TABLE public.progress_photos DROP CONSTRAINT IF EXISTS progress_photos_profile_id_fkey;
ALTER TABLE public.progress_photos ADD CONSTRAINT progress_photos_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
ALTER TABLE public.progress_photos DROP CONSTRAINT IF EXISTS progress_photos_path_check;
ALTER TABLE public.progress_photos ADD CONSTRAINT progress_photos_path_check CHECK (char_length(storage_path) BETWEEN 1 AND 400);
CREATE UNIQUE INDEX IF NOT EXISTS uq_progress_photos_path ON public.progress_photos (storage_path);
CREATE INDEX IF NOT EXISTS idx_progress_photos_profile_taken ON public.progress_photos (profile_id, taken_on DESC, created_at DESC);

COMMENT ON TABLE public.progress_photos IS '344: an athlete''s progress photos (body images). The athlete''s alone: service role only, files in the private uploads bucket, written and read through src/lib/training/photos-server.ts. Never joined by a feed, search or public route.';

ALTER TABLE public.progress_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.progress_photos FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.progress_photos TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (344, '344_progress_photos.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 344 APPLIED | 5 | true | 0 | 0 | 344
SELECT '344 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'progress_photos') AS cols_expect_5,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.progress_photos'::regclass) AS rls_expect_true,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'progress_photos') AS policies_expect_0,
  (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'progress_photos' AND grantee IN ('anon', 'authenticated')) AS browser_grants_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_344;
