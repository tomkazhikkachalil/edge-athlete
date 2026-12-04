-- ============================================================================
-- 329_family_schedule_live.sql — Family console, Phase 6b: live event
-- controls, who's taking them, emergency info for coaches
-- (docs/specs/family-console.md, "Phase 6b")
-- ============================================================================
--   1. athlete_family_settings: live_watch (nobody | managers | fans; NULL =
--      everyone, today's behaviour), live_location (hidden | after; NULL =
--      shown, today's behaviour), emergency_info (never | during_events).
--   2. group_posts: family_live_watch, family_live_location,
--      family_live_restore. Stamped when a managed athlete starts a round
--      and their guardians restricted who can watch. A stamped round is
--      created participants_only, so every reader that already honours
--      visibility (RLS, realtime, the header count, me_pulse) hides it with
--      no change. The app's round gate then lets the managers / fans in.
--   3. A trigger puts the round's visibility back when it finishes or is
--      cancelled (four writers end a round; the trigger is the one place),
--      and keeps it as the guardians set it while the round is live.
--      It only touches a row that carries family_live_restore.
--   4. event_takers: who is taking a managed athlete to an event. Service
--      role only. One row per (event, athlete).
--
-- REVERSAL: DROP TRIGGER family_live_restore ON group_posts; DROP FUNCTION
-- public.family_live_restore(); UPDATE group_posts SET visibility =
-- family_live_restore WHERE family_live_restore IS NOT NULL; DROP the three
-- group_posts columns, the three settings columns and event_takers.
-- Re-runnable until the ledger row lands; a second run stops in the pre-flight.
-- Run in the Supabase SQL editor as a single execution.
-- ============================================================================

-- ── 0. Pre-flight ───────────────────────────────────────────────────────────
DO $$
DECLARE n int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE number = 329) THEN
    RAISE EXCEPTION '329 has already run here — nothing to do';
  END IF;
  SELECT max(number) INTO n FROM public.schema_migrations;
  IF n < 328 THEN RAISE EXCEPTION '329 pre-flight: ledger head is %, expected 328', n; END IF;
END $$;

-- ── 1. athlete_family_settings ──────────────────────────────────────────────
ALTER TABLE public.athlete_family_settings
  ADD COLUMN IF NOT EXISTS live_watch text,
  ADD COLUMN IF NOT EXISTS live_location text,
  ADD COLUMN IF NOT EXISTS emergency_info text NOT NULL DEFAULT 'never';
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_live_watch_check;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_live_watch_check CHECK (live_watch IS NULL OR live_watch IN ('nobody', 'managers', 'fans'));
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_live_location_check;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_live_location_check CHECK (live_location IS NULL OR live_location IN ('hidden', 'after'));
ALTER TABLE public.athlete_family_settings DROP CONSTRAINT IF EXISTS athlete_family_settings_emergency_info_check;
ALTER TABLE public.athlete_family_settings ADD CONSTRAINT athlete_family_settings_emergency_info_check CHECK (emergency_info IN ('never', 'during_events'));

-- ── 2. group_posts: the stamp ───────────────────────────────────────────────
ALTER TABLE public.group_posts
  ADD COLUMN IF NOT EXISTS family_live_watch text,
  ADD COLUMN IF NOT EXISTS family_live_location text,
  ADD COLUMN IF NOT EXISTS family_live_restore text;
ALTER TABLE public.group_posts DROP CONSTRAINT IF EXISTS group_posts_family_live_watch_check;
ALTER TABLE public.group_posts ADD CONSTRAINT group_posts_family_live_watch_check CHECK (family_live_watch IS NULL OR family_live_watch IN ('nobody', 'managers', 'fans'));
ALTER TABLE public.group_posts DROP CONSTRAINT IF EXISTS group_posts_family_live_location_check;
ALTER TABLE public.group_posts ADD CONSTRAINT group_posts_family_live_location_check CHECK (family_live_location IS NULL OR family_live_location IN ('hidden', 'after'));
ALTER TABLE public.group_posts DROP CONSTRAINT IF EXISTS group_posts_family_live_restore_check;
ALTER TABLE public.group_posts ADD CONSTRAINT group_posts_family_live_restore_check CHECK (family_live_restore IS NULL OR family_live_restore IN ('public', 'private', 'participants_only'));
COMMENT ON COLUMN public.group_posts.family_live_watch IS 'Family console (329): who may watch this managed athlete''s round while it is live (nobody | managers | fans). NULL = no family restriction. Cleared when the round ends.';
COMMENT ON COLUMN public.group_posts.family_live_location IS 'Family console (329): hidden = the course is never shown to others; after = shown once the round ends. NULL = shown.';
COMMENT ON COLUMN public.group_posts.family_live_restore IS 'Family console (329): the visibility to put back when the round ends (the trigger family_live_restore).';

-- ── 3. The stamp is the database's own ──────────────────────────────────────
-- group_posts is writable from the browser by its creator (the 041 policy),
-- so the app's route cannot be the only thing that stamps a round or keeps
-- the stamp. Two triggers:
--   family_live_stamp   BEFORE INSERT: a managed athlete's live golf round
--     gets the stamp their guardians' settings ask for, whoever inserts it.
--     A browser can never write the three family columns itself.
--   family_live_restore BEFORE UPDATE (every update): a browser cannot change
--     the three family columns; while a round carries family_live_restore its
--     visibility is fixed; when it ends the visibility goes back.
-- "A browser" = a request whose JWT role is authenticated or anon. The
-- service role and the SQL editor are not held.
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
     AND NEW.type = 'golf_round' AND NEW.status IN ('pending', 'active') THEN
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
REVOKE EXECUTE ON FUNCTION public.family_live_stamp() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.family_live_stamp() TO service_role;
DROP TRIGGER IF EXISTS family_live_stamp ON public.group_posts;
CREATE TRIGGER family_live_stamp BEFORE INSERT ON public.group_posts FOR EACH ROW EXECUTE FUNCTION public.family_live_stamp();

CREATE OR REPLACE FUNCTION public.family_live_restore()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
BEGIN
  IF caller IN ('authenticated', 'anon') THEN
    NEW.family_live_watch := OLD.family_live_watch;
    NEW.family_live_location := OLD.family_live_location;
    NEW.family_live_restore := OLD.family_live_restore;
  END IF;
  IF NEW.family_live_restore IS NOT NULL
     AND NEW.status IN ('completed', 'cancelled')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.visibility := NEW.family_live_restore;
    NEW.family_live_restore := NULL;
    NEW.family_live_watch := NULL;
  ELSIF OLD.family_live_restore IS NOT NULL AND NEW.family_live_restore IS NOT NULL THEN
    -- While it is live the round stays as the guardians set it: the athlete
    -- (or anyone) cannot open it up by editing its visibility.
    NEW.visibility := OLD.visibility;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.family_live_restore() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.family_live_restore() TO service_role;
DROP TRIGGER IF EXISTS family_live_restore ON public.group_posts;
CREATE TRIGGER family_live_restore BEFORE UPDATE ON public.group_posts FOR EACH ROW EXECUTE FUNCTION public.family_live_restore();

-- ── 4. event_takers ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.event_takers (
  event_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  taker_id uuid,
  asked_id uuid,
  set_by uuid,
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);
ALTER TABLE public.event_takers DROP CONSTRAINT IF EXISTS event_takers_pkey;
ALTER TABLE public.event_takers ADD CONSTRAINT event_takers_pkey PRIMARY KEY (event_id, profile_id);
ALTER TABLE public.event_takers DROP CONSTRAINT IF EXISTS event_takers_event_id_fkey;
ALTER TABLE public.event_takers ADD CONSTRAINT event_takers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;
ALTER TABLE public.event_takers DROP CONSTRAINT IF EXISTS event_takers_profile_id_fkey;
ALTER TABLE public.event_takers ADD CONSTRAINT event_takers_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS event_takers_profile_idx ON public.event_takers (profile_id);
ALTER TABLE public.event_takers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.event_takers FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.event_takers TO service_role;
COMMENT ON TABLE public.event_takers IS 'Who''s taking them (329): the manager taking a managed athlete to an event (taker_id), or the one asked (asked_id). taker_id / asked_id carry no foreign key on purpose; a removed manager''s rows are cleared by the writer. Service role only; writer: src/lib/family/rides-server.ts.';

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (329, '329_family_schedule_live.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 329 APPLIED | 6 | true | true | false | 0 | 329
SELECT '329 APPLIED' AS result,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
     AND ((table_name = 'group_posts' AND column_name LIKE 'family_live_%')
       OR (table_name = 'athlete_family_settings' AND column_name IN ('live_watch', 'live_location', 'emergency_info')))) AS columns_expect_6,
  (SELECT count(*) = 2 FROM pg_trigger WHERE tgname IN ('family_live_restore', 'family_live_stamp') AND tgrelid = 'public.group_posts'::regclass AND NOT tgisinternal) AS triggers_expect_true,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.event_takers'::regclass) AS takers_rls_expect_true,
  (has_function_privilege('authenticated', 'public.family_live_restore()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.family_live_stamp()', 'EXECUTE')) AS browser_can_call_expect_false,
  (SELECT count(*) FROM public.group_posts WHERE family_live_restore IS NOT NULL) AS stamped_expect_0,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_329;
