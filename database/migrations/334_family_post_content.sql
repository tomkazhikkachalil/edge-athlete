-- ============================================================================
-- 334_family_post_content.sql — a managed athlete's published post, and the
-- moment an event's start was moved (docs/specs/family-console.md, "Leftovers")
-- ============================================================================
-- Two leftovers of the bullet-proof round (Dec 8 2026) that need the database:
--
--   1. 331 made a BROWSER unable to change a managed athlete's post STATUS.
--      The words were still open: with one direct table call (their own
--      session, no app screen) a managed athlete could rewrite the caption,
--      hashtags, tags and location of a post a guardian had approved, or
--      swap its photos, with nobody seeing. The app's own edit goes through
--      the server (PUT /api/posts, the media routes: all service role,
--      checked route by route before this file), which now sends such an
--      edit back through the Posts level. So the rule here is 331's:
--
--        A BROWSER (JWT role `authenticated` or `anon`) cannot change the
--        caption, tags, hashtags or location_label of a managed athlete's
--        PUBLISHED post, nor add, change or remove its media. The value is
--        kept silently; the service role and the SQL editor are not held.
--
--   2. Emergency info opens for an event's coach from one hour before the
--      start. Moving the start to "now" opened it at once. events gets
--      starts_at_changed_at, stamped by a trigger whoever moves the start;
--      the window stays closed for thirty minutes after it (the same wait a
--      new event already has).
--
-- Idempotent. Run on staging (scripts/staging-sql.mjs) and on production
-- (SQL editor), after 333.
-- ============================================================================

-- ── 1. A managed athlete's published post ───────────────────────────────────
-- SECURITY DEFINER: the owner's supervision_state is read whoever writes.
CREATE OR REPLACE FUNCTION public.guard_post_content()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  managed boolean;
BEGIN
  IF caller NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF OLD.status IS DISTINCT FROM 'published' THEN
    RETURN NEW;
  END IF;
  IF NEW.caption IS NOT DISTINCT FROM OLD.caption
     AND NEW.tags IS NOT DISTINCT FROM OLD.tags
     AND NEW.hashtags IS NOT DISTINCT FROM OLD.hashtags
     AND NEW.location_label IS NOT DISTINCT FROM OLD.location_label THEN
    RETURN NEW;
  END IF;
  SELECT (p.supervision_state = 'supervised') INTO managed FROM public.profiles p WHERE p.id = OLD.profile_id;
  IF COALESCE(managed, false) THEN
    NEW.caption := OLD.caption;
    NEW.tags := OLD.tags;
    NEW.hashtags := OLD.hashtags;
    NEW.location_label := OLD.location_label;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.guard_post_content() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_post_content() TO service_role;
-- "b_" sorts after 331's a_guard_post_status: the status is settled first.
DROP TRIGGER IF EXISTS b_guard_post_content ON public.posts;
CREATE TRIGGER b_guard_post_content BEFORE UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.guard_post_content();

-- The media of such a post: a browser's insert, update or delete is skipped
-- (RETURN NULL leaves the row as it is and raises nothing).
CREATE OR REPLACE FUNCTION public.guard_post_media()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  caller text := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  target uuid;
  held boolean;
BEGIN
  IF caller NOT IN ('authenticated', 'anon') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN target := NEW.post_id; ELSE target := OLD.post_id; END IF;
  SELECT (po.status = 'published' AND pr.supervision_state = 'supervised') INTO held
    FROM public.posts po JOIN public.profiles pr ON pr.id = po.profile_id
   WHERE po.id = target;
  IF COALESCE(held, false) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.guard_post_media() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_post_media() TO service_role;
DROP TRIGGER IF EXISTS a_guard_post_media ON public.post_media;
CREATE TRIGGER a_guard_post_media BEFORE INSERT OR UPDATE OR DELETE ON public.post_media FOR EACH ROW EXECUTE FUNCTION public.guard_post_media();

-- ── 2. When an event's start was last moved ─────────────────────────────────
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS starts_at_changed_at timestamptz;
COMMENT ON COLUMN public.events.starts_at_changed_at IS 'Family console (334): when starts_at was last changed, stamped by the trigger events_start_moved. The emergency-info window stays closed for 30 minutes after it. NULL = never moved.';

CREATE OR REPLACE FUNCTION public.events_start_moved()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
    NEW.starts_at_changed_at := now();
  ELSE
    -- Nobody sets the stamp by hand.
    NEW.starts_at_changed_at := OLD.starts_at_changed_at;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.events_start_moved() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.events_start_moved() TO service_role;
DROP TRIGGER IF EXISTS events_start_moved ON public.events;
CREATE TRIGGER events_start_moved BEFORE UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.events_start_moved();

NOTIFY pgrst, 'reload schema';

-- ── The footer: this file records itself in the ledger (226) ────────────────
INSERT INTO public.schema_migrations (number, name) VALUES (334, '334_family_post_content.sql') ON CONFLICT (number) DO NOTHING;

-- ── Result (ONE row) ────────────────────────────────────────────────────────
-- Expected on both: 334 APPLIED | 3 | false | true | 334
SELECT '334 APPLIED' AS result,
  (SELECT count(*) FROM pg_trigger WHERE tgname IN ('b_guard_post_content', 'a_guard_post_media', 'events_start_moved') AND NOT tgisinternal) AS triggers_expect_3,
  (has_function_privilege('authenticated', 'public.guard_post_content()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.guard_post_media()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.events_start_moved()', 'EXECUTE')) AS browser_can_call_expect_false,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'events' AND column_name = 'starts_at_changed_at') AS column_expect_true,
  (SELECT max(number) FROM public.schema_migrations) AS ledger_head_expect_334;
